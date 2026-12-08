import { APP_CONFIG } from '../config.js';

async function getAesKey() {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(APP_CONFIG.CRYPTO_PASSPHRASE),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode('jagarimba-salt-2026'),
      iterations: 100000,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function encryptPayload(plainString) {
  if (!plainString) return null;
  const key = await getAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plainString);
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return {
    iv: bufferToBase64(iv),
    cipher: bufferToBase64(cipherBuffer)
  };
}

export async function decryptPayload(encryptedObj) {
  if (!encryptedObj || !encryptedObj.iv || !encryptedObj.cipher) return '';
  const key = await getAesKey();
  const iv = new Uint8Array(base64ToBuffer(encryptedObj.iv));
  const cipherBuffer = base64ToBuffer(encryptedObj.cipher);
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBuffer);
  return new TextDecoder().decode(decrypted);
}

async function compressImageIfNeeded(file, maxWidth = 800, quality = 0.78) {
  if (!file.type.startsWith('image/')) return file.arrayBuffer();
  const dataUrl = await fileToDataUrl(file);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = img.width > maxWidth ? maxWidth / img.width : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        async (blob) => resolve(blob ? await blob.arrayBuffer() : await file.arrayBuffer()),
        'image/jpeg',
        quality
      );
    };
    img.src = dataUrl;
  });
}

async function embedEncryptedStegoMedia(file) {
  const rawBuffer = await compressImageIfNeeded(file);
  if (rawBuffer.byteLength > 850 * 1024) {
    throw new Error('Ukuran file bukti terlalu besar untuk kapasitas steganografi browser.');
  }

  // 1. Enkripsi biner media dengan AES-GCM 256-bit
  const key = await getAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, rawBuffer);
  const cipherBytes = new Uint8Array(cipherBuffer);

  // 2. Susun paket biner: [4-byte panjang payload][12-byte IV][ciphertext]
  const payloadLen = iv.length + cipherBytes.length;
  const packet = new Uint8Array(4 + payloadLen);
  new DataView(packet.buffer).setUint32(0, payloadLen, false);
  packet.set(iv, 4);
  packet.set(cipherBytes, 16);

  // 3. Siapkan kanvas cover PNG sesuai kapasitas bit (3 bit per piksel RGB)
  const totalBits = packet.length * 8;
  const neededPixels = Math.ceil(totalBits / 3);
  const width = Math.max(128, Math.ceil(Math.sqrt(neededPixels)));
  const height = Math.ceil(neededPixels / width);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Gambar latar tekstur peta/vegetasi sintetis sebagai cover image
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#2d4a22');
  grad.addColorStop(0.5, '#4b6b32');
  grad.addColorStop(1, '#1e3518');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const imgData = ctx.getImageData(0, 0, width, height);
  const pixels = imgData.data;

  // 4. Sisipkan bit ke LSB kanal R, G, B (Alpha tetap 255 agar lossless)
  let bitIdx = 0;
  for (let p = 0; p < width * height; p++) {
    const base = p * 4;
    for (let c = 0; c < 3; c++) {
      if (bitIdx < totalBits) {
        const bytePos = Math.floor(bitIdx / 8);
        const bitShift = 7 - (bitIdx % 8);
        const bit = (packet[bytePos] >> bitShift) & 1;
        pixels[base + c] = (pixels[base + c] & 0xfe) | bit;
        bitIdx++;
      }
    }
    pixels[base + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function decryptStegoMedia(stegoDataUrl, mimeType) {
  if (!stegoDataUrl) return null;

  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = stegoDataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, img.width, img.height).data;

  const readBit = (bitIndex) => {
    const pixelIndex = Math.floor(bitIndex / 3);
    const channelOffset = bitIndex % 3;
    return pixels[pixelIndex * 4 + channelOffset] & 1;
  };

  // Baca 32-bit header panjang payload
  const headerBytes = new Uint8Array(4);
  for (let i = 0; i < 32; i++) {
    const bytePos = Math.floor(i / 8);
    headerBytes[bytePos] = (headerBytes[bytePos] << 1) | readBit(i);
  }
  const payloadLen = new DataView(headerBytes.buffer).getUint32(0, false);

  // Ekstrak IV + ciphertext dari LSB piksel berikutnya
  const payloadBytes = new Uint8Array(payloadLen);
  for (let i = 0; i < payloadLen * 8; i++) {
    const bytePos = Math.floor(i / 8);
    payloadBytes[bytePos] = (payloadBytes[bytePos] << 1) | readBit(32 + i);
  }

  const iv = payloadBytes.slice(0, 12);
  const cipherBytes = payloadBytes.slice(12);
  const key = await getAesKey();
  const decryptedBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);

  const blob = new Blob([decryptedBuffer], { type: mimeType || 'application/octet-stream' });
  return URL.createObjectURL(blob);
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function getAllRawReports() {
  try {
    return JSON.parse(localStorage.getItem(APP_CONFIG.STORAGE_REPORTS_KEY)) || [];
  } catch {
    return [];
  }
}

let connectedDatasetHandle = null;

async function persistAndSyncReports(reportList) {
  const jsonString = JSON.stringify(reportList, null, 2);
  localStorage.setItem(APP_CONFIG.STORAGE_REPORTS_KEY, jsonString);

  // 1. Tulis langsung ke file data/riwayat_laporan_encrypted.json jika sudah ditautkan
  if (connectedDatasetHandle) {
    try {
      const writable = await connectedDatasetHandle.createWritable();
      await writable.write(jsonString);
      await writable.close();
    } catch (err) {
      console.warn('Gagal menulis ke file tertaut:', err);
    }
  }

  // 2. Tulis otomatis ke disk jika proyek dijalankan lewat server lokal (server.py)
  try {
    await fetch('/api/sync-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: jsonString
    });
  } catch (_) {
    // Abaikan jika memakai Live Server statis biasa
  }
}

export async function bindDatasetFileInProject() {
  if (!('showSaveFilePicker' in window)) {
    throw new Error('Browser tidak mendukung File System Access API. Gunakan Chrome/Edge.');
  }
  connectedDatasetHandle = await window.showSaveFilePicker({
    suggestedName: 'riwayat_laporan_encrypted.json',
    types: [
      {
        description: 'Dataset Laporan Terenkripsi (JSON)',
        accept: { 'application/json': ['.json'] }
      }
    ]
  });
  await persistAndSyncReports(getAllRawReports());
  return connectedDatasetHandle.name;
}

export async function saveEncryptedReport({
  reporterName,
  phone,
  lat,
  lng,
  notes,
  suspectedCause,
  mediaFile,
  sourceRole = 'Masyarakat'
}) {
  let stegoMedia = null;
  let mediaType = null;
  let mediaName = null;

  if (mediaFile) {
    mediaType = mediaFile.type;
    mediaName = mediaFile.name;
    stegoMedia = await embedEncryptedStegoMedia(mediaFile);
  }

  const [encryptedName, encryptedPhone, encryptedCause, encryptedNotes] = await Promise.all([
    encryptPayload(reporterName || ''),
    encryptPayload(phone || ''),
    encryptPayload(suspectedCause || ''),
    encryptPayload(notes || '')
  ]);

  const newReport = {
    id: `RPT-${Date.now()}`,
    createdAt: new Date().toISOString(),
    sourceRole,
    isEncrypted: true,
    lat: Number(lat),
    lng: Number(lng),
    status: sourceRole !== 'Petugas' ? 'BARU' : 'TERVERIFIKASI',
    encryptedName,
    encryptedPhone,
    encryptedCause,
    encryptedNotes,
    stegoMedia,
    mediaType,
    mediaName
  };

  const current = getAllRawReports();
  current.unshift(newReport);
  localStorage.setItem(APP_CONFIG.STORAGE_REPORTS_KEY, JSON.stringify(current));
  await persistAndSyncReports(current);
  return newReport;
}

export async function initEncryptedReportDataset() {
  try {
    const res = await fetch('data/riwayat_laporan_encrypted.json');
    if (!res.ok) return;
    const seedReports = await res.json();
    if (!Array.isArray(seedReports)) return;

    const existing = getAllRawReports();
    const existingIds = new Set(existing.map((r) => r.id));
    const missingSeeds = seedReports.filter((s) => !existingIds.has(s.id));

    if (missingSeeds.length > 0) {
      const merged = [...existing, ...missingSeeds];
      localStorage.setItem(APP_CONFIG.STORAGE_REPORTS_KEY, JSON.stringify(merged));
    }
  } catch (err) {
    console.warn('Dataset riwayat laporan awal tidak dimuat:', err);
  }
}

export function exportEncryptedDatasetJson() {
  return JSON.stringify(getAllRawReports(), null, 2);
}

export async function verifyReport(reportId) {
  const list = getAllRawReports().map((r) =>
    r.id === reportId ? { ...r, status: 'TERVERIFIKASI', verifiedAt: new Date().toISOString() } : r
  );
  await persistAndSyncReports(list);
}

export async function markReportResolved(reportId) {
  const list = getAllRawReports().map((r) =>
    r.id === reportId ? { ...r, status: 'TERATASI', resolvedAt: new Date().toISOString() } : r
  );
  await persistAndSyncReports(list);
}

export function getVerifiedActiveReports() {
  return getAllRawReports().filter((r) => r.status === 'TERVERIFIKASI');
}