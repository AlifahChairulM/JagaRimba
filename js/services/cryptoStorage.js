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
  const encryptedNotes = await encryptPayload(notes || '');
  const encryptedCause = await encryptPayload(suspectedCause || '');
  let encryptedMedia = null;
  let mediaType = null;
  let mediaName = null;

  if (mediaFile) {
    const dataUrl = await fileToDataUrl(mediaFile);
    encryptedMedia = await encryptPayload(dataUrl);
    mediaType = mediaFile.type;
    mediaName = mediaFile.name;
  }

  const newReport = {
    id: `RPT-${Date.now()}`,
    createdAt: new Date().toISOString(),
    sourceRole,
    reporterName,
    phone,
    lat: Number(lat),
    lng: Number(lng),
    status: 'BARU', // 'BARU' | 'TERATASI'
    encryptedNotes,
    encryptedCause,
    encryptedMedia,
    mediaType,
    mediaName
  };

  const current = getAllRawReports();
  current.unshift(newReport);
  localStorage.setItem(APP_CONFIG.STORAGE_REPORTS_KEY, JSON.stringify(current));
  return newReport;
}

export function markReportResolved(reportId) {
  const list = getAllRawReports().map((r) =>
    r.id === reportId ? { ...r, status: 'TERATASI', resolvedAt: new Date().toISOString() } : r
  );
  localStorage.setItem(APP_CONFIG.STORAGE_REPORTS_KEY, JSON.stringify(list));
}