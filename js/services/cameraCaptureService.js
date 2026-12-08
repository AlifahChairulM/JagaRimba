const MAX_VIDEO_SECONDS = 10;
const ADDRESS_CACHE_DISTANCE_M = 35;

function calcDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function getIndonesianTimezoneLabel(date) {
  const offsetHours = -date.getTimezoneOffset() / 60;
  if (offsetHours === 7) return "WIB";
  if (offsetHours === 8) return "WITA";
  if (offsetHours === 9) return "WIT";
  return `UTC${offsetHours >= 0 ? "+" : ""}${offsetHours}`;
}

function formatDateTimeStamp(date = new Date()) {
  const tanggal = date.toLocaleDateString("id-ID", {
    weekday: "long",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const waktu = date.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  return `${tanggal} • ${waktu} ${getIndonesianTimezoneLabel(date)}`;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const words = text.split(/\s+/);
  const lines = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(testLine).width <= maxWidth) {
      currentLine = testLine;
    } else {
      if (currentLine) lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
}

export function initLiveCameraCapture({
  getGpsCoords,
  onCaptureComplete,
  onClearCapture,
}) {
  const boxEl = document.getElementById("live-camera-box");
  if (!boxEl) return null;

  const modeBtns = boxEl.querySelectorAll("[data-cam-mode]");
  const btnOpenCamera = document.getElementById("btn-open-camera");
  const btnCapturePhoto = document.getElementById("btn-capture-photo");
  const btnToggleRecord = document.getElementById("btn-toggle-record");
  const btnCloseCamera = document.getElementById("btn-close-camera");
  const btnRetakeMedia = document.getElementById("btn-retake-media");

  const streamWrap = document.getElementById("camera-stream-wrap");
  const videoEl = document.getElementById("camera-video-preview");
  const canvasEl = document.getElementById("camera-live-canvas");
  const recBadgeEl = document.getElementById("camera-rec-badge");
  const camStatusTextEl = document.getElementById("camera-status-text");

  const capturedWrap = document.getElementById("captured-preview-wrap");
  const capturedImgEl = document.getElementById("captured-photo-preview");
  const capturedVidEl = document.getElementById("captured-video-preview");
  const capturedMetaEl = document.getElementById("captured-meta-caption");
  const errorEl = document.getElementById("err-rpt-media");

  let activeMode = "photo"; // "photo" | "video"
  let mediaStream = null;
  let animFrameId = null;
  let capturedFile = null;
  let capturedObjectUrl = null;
  let fallbackCoords = null;

  // State perekaman video
  let mediaRecorder = null;
  let recordedChunks = [];
  let isRecording = false;
  let recordTimerInterval = null;
  let recordSecondsElapsed = 0;

  // Cache reverse geocoding alamat
  let cachedAddress = {
    lat: null,
    lng: null,
    text: "Mendeteksi alamat lokasi...",
    fetching: false,
  };

  function clearError() {
    if (errorEl) errorEl.textContent = "";
    boxEl.classList.remove("camera-box-error");
  }

  function showError(msg) {
    if (errorEl) errorEl.textContent = msg;
    boxEl.classList.add("camera-box-error");
  }

  function getActiveCoords() {
    const live = typeof getGpsCoords === "function" ? getGpsCoords() : null;
    return live || fallbackCoords;
  }

  async function resolveAddress(coords) {
    if (!coords) {
      cachedAddress.text = "Alamat menunggu sinyal GPS aktif";
      return cachedAddress.text;
    }

    if (
      cachedAddress.lat !== null &&
      calcDistanceMeters(
        cachedAddress.lat,
        cachedAddress.lng,
        coords.lat,
        coords.lng,
      ) < ADDRESS_CACHE_DISTANCE_M
    ) {
      return cachedAddress.text;
    }

    if (cachedAddress.fetching) return cachedAddress.text;
    cachedAddress.fetching = true;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${coords.lat}&lon=${coords.lng}&accept-language=id`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        const addr = data.address || {};
        const parts = [
          addr.road || addr.pedestrian || addr.hamlet,
          addr.village || addr.suburb || addr.neighbourhood,
          addr.city_district || addr.municipality,
          addr.county || addr.city || addr.regency,
          addr.state,
        ].filter(Boolean);

        cachedAddress = {
          lat: coords.lat,
          lng: coords.lng,
          text:
            parts.length > 0
              ? parts.join(", ")
              : data.display_name || "Lokasi terdeteksi via GPS",
          fetching: false,
        };
        return cachedAddress.text;
      }
    } catch (_) {
      // Fallback offline jika sinyal terputus di lapangan
    }

    cachedAddress = {
      lat: coords.lat,
      lng: coords.lng,
      text: "Alamat offline (Koordinat GPS terverifikasi)",
      fetching: false,
    };
    return cachedAddress.text;
  }

  function drawWatermarkOnCanvas(ctx, width, height) {
    const now = new Date();
    const coords = getActiveCoords();
    if (coords) resolveAddress(coords);

    const dateTimeLine = `WAKTU   : ${formatDateTimeStamp(now)}`;
    const coordLine = coords
      ? `KOORD   : ${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)} (±${Math.round(coords.accuracy || 0)} m)`
      : "KOORD   : Mencari sinyal GPS perangkat...";
    const addrPrefix = "ALAMAT  : ";

    const fontSize = Math.max(12, Math.round(width * 0.0185));
    const lineHeight = Math.round(fontSize * 1.42);
    const padX = Math.round(fontSize * 0.95);
    const padY = Math.round(fontSize * 0.75);
    const margin = Math.round(width * 0.022);
    const boxMaxWidth = Math.min(width - margin * 2, Math.round(width * 0.86));

    ctx.save();
    ctx.font = `600 ${fontSize}px "JetBrains Mono", "Consolas", monospace`;

    const wrappedAddr = wrapCanvasText(
      ctx,
      `${addrPrefix}${cachedAddress.text}`,
      boxMaxWidth - padX * 2,
    ).slice(0, 3);

    const allLines = [dateTimeLine, coordLine, ...wrappedAddr];
    const boxHeight = allLines.length * lineHeight + padY * 2;
    const boxX = margin;
    const boxY = height - boxHeight - margin;

    // Latar belakang gelap semi-transparan di pojok kiri bawah
    ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(boxX, boxY, boxMaxWidth, boxHeight, 8);
    } else {
      ctx.rect(boxX, boxY, boxMaxWidth, boxHeight);
    }
    ctx.fill();

    // Garis aksen oranye di sisi kiri cap bukti
    ctx.fillStyle = "#f97316";
    ctx.fillRect(boxX, boxY, 4, boxHeight);

    // Teks watermark
    ctx.fillStyle = "#f8fafc";
    ctx.textBaseline = "top";
    allLines.forEach((line, idx) => {
      ctx.fillStyle = idx === 0 ? "#fde047" : "#f8fafc";
      ctx.fillText(line, boxX + padX, boxY + padY + idx * lineHeight);
    });

    ctx.restore();
  }

  function renderLiveFrame() {
    if (!mediaStream || videoEl.readyState < 2) {
      animFrameId = requestAnimationFrame(renderLiveFrame);
      return;
    }

    const ctx = canvasEl.getContext("2d");
    ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
    drawWatermarkOnCanvas(ctx, canvasEl.width, canvasEl.height);

    animFrameId = requestAnimationFrame(renderLiveFrame);
  }

  function stopStream() {
    if (isRecording && mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    }
    clearInterval(recordTimerInterval);
    isRecording = false;
    recBadgeEl?.classList.add("hidden");

    if (animFrameId) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }
    videoEl.srcObject = null;
    streamWrap?.classList.add("hidden");
  }

  function updateModeButtons() {
    modeBtns.forEach((btn) => {
      const isActive = btn.dataset.camMode === activeMode;
      btn.classList.toggle("active", isActive);
    });

    if (mediaStream) {
      btnCapturePhoto?.classList.toggle("hidden", activeMode !== "photo");
      btnToggleRecord?.classList.toggle("hidden", activeMode !== "video");
    }
  }

  modeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (isRecording) return;
      activeMode = btn.dataset.camMode;
      updateModeButtons();
    });
  });

  async function openCamera() {
    clearError();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showError(
        "Browser tidak mendukung akses kamera langsung. Pastikan halaman dibuka via HTTPS atau localhost.",
      );
      return;
    }

    // Minta fallback GPS satu kali jika GPS utama belum sempat mengunci
    if (!getActiveCoords() && "geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          fallbackCoords = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          };
          resolveAddress(fallbackCoords);
        },
        () => {},
        { enableHighAccuracy: true, timeout: 5000 },
      );
    } else {
      resolveAddress(getActiveCoords());
    }

    try {
      stopStream();
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      videoEl.srcObject = mediaStream;
      await videoEl.play();

      const rawW = videoEl.videoWidth || 800;
      const rawH = videoEl.videoHeight || 600;
      canvasEl.width = Math.min(rawW, 960);
      canvasEl.height = Math.round(canvasEl.width * (rawH / rawW));

      capturedWrap?.classList.add("hidden");
      streamWrap?.classList.remove("hidden");
      btnOpenCamera?.classList.add("hidden");
      btnCloseCamera?.classList.remove("hidden");
      updateModeButtons();

      if (camStatusTextEl) {
        camStatusTextEl.textContent =
          "Kamera aktif • Watermark waktu, koordinat & alamat otomatis tercetak di pojok bawah.";
      }

      renderLiveFrame();
    } catch (err) {
      showError(
        "Izin kamera ditolak atau perangkat kamera tidak ditemukan. Aktifkan izin kamera pada browser Anda.",
      );
    }
  }

  function finalizeCapturedMedia(blob, mimeType, extension) {
    if (capturedObjectUrl) {
      URL.revokeObjectURL(capturedObjectUrl);
    }

    const timestampStr = formatDateTimeStamp(new Date());
    const coords = getActiveCoords();
    const fileName = `bukti_karhutla_${Date.now()}.${extension}`;

    capturedFile = new File([blob], fileName, { type: mimeType });
    capturedObjectUrl = URL.createObjectURL(blob);

    stopStream();
    btnOpenCamera?.classList.add("hidden");
    btnCloseCamera?.classList.add("hidden");
    btnCapturePhoto?.classList.add("hidden");
    btnToggleRecord?.classList.add("hidden");
    capturedWrap?.classList.remove("hidden");

    if (mimeType.startsWith("video/")) {
      capturedImgEl?.classList.add("hidden");
      if (capturedVidEl) {
        capturedVidEl.src = capturedObjectUrl;
        capturedVidEl.classList.remove("hidden");
      }
    } else {
      capturedVidEl?.classList.add("hidden");
      if (capturedImgEl) {
        capturedImgEl.src = capturedObjectUrl;
        capturedImgEl.classList.remove("hidden");
      }
    }

    if (capturedMetaEl) {
      const coordText = coords
        ? `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`
        : "GPS tidak tersedia";
      capturedMetaEl.textContent = `Terekam: ${timestampStr} | Koordinat: ${coordText} | ${cachedAddress.text}`;
    }

    clearError();

    if (typeof onCaptureComplete === "function") {
      onCaptureComplete(capturedFile, {
        coords,
        address: cachedAddress.text,
        timestamp: timestampStr,
      });
    }
  }

  function capturePhoto() {
    if (!mediaStream) return;
    canvasEl.toBlob(
      (blob) => {
        if (!blob) {
          showError("Gagal mengambil gambar dari kamera. Silakan coba lagi.");
          return;
        }
        finalizeCapturedMedia(blob, "image/jpeg", "jpg");
      },
      "image/jpeg",
      0.84,
    );
  }

  function toggleVideoRecording() {
    if (!mediaStream) return;

    if (isRecording) {
      if (mediaRecorder && mediaRecorder.state !== "inactive") {
        mediaRecorder.stop();
      }
      return;
    }

    if (typeof MediaRecorder === "undefined" || !canvasEl.captureStream) {
      showError(
        "Browser ini belum mendukung perekaman video langsung. Gunakan mode Foto Langsung.",
      );
      return;
    }

    const mimeCandidates = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
      "video/mp4",
    ];
    const supportedMime =
      mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

    recordedChunks = [];
    const canvasStream = canvasEl.captureStream(24);
    mediaRecorder = supportedMime
      ? new MediaRecorder(canvasStream, {
          mimeType: supportedMime,
          videoBitsPerSecond: 450000,
        })
      : new MediaRecorder(canvasStream);

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      clearInterval(recordTimerInterval);
      isRecording = false;
      recBadgeEl?.classList.add("hidden");
      if (btnToggleRecord) btnToggleRecord.textContent = "⏺ Mulai Rekam Video";

      const finalMime = mediaRecorder.mimeType || supportedMime || "video/webm";
      const ext = finalMime.includes("mp4") ? "mp4" : "webm";
      const blob = new Blob(recordedChunks, { type: finalMime });
      finalizeCapturedMedia(blob, finalMime, ext);
    };

    isRecording = true;
    recordSecondsElapsed = 0;
    mediaRecorder.start(250);

    if (btnToggleRecord) btnToggleRecord.textContent = "⏹ Hentikan Rekaman";
    recBadgeEl?.classList.remove("hidden");
    if (recBadgeEl) {
      recBadgeEl.textContent = `● REC 00:00 / 00:${String(MAX_VIDEO_SECONDS).padStart(2, "0")}`;
    }

    recordTimerInterval = setInterval(() => {
      recordSecondsElapsed += 1;
      if (recBadgeEl) {
        recBadgeEl.textContent = `● REC 00:${String(recordSecondsElapsed).padStart(2, "0")} / 00:${String(MAX_VIDEO_SECONDS).padStart(2, "0")}`;
      }
      if (recordSecondsElapsed >= MAX_VIDEO_SECONDS) {
        if (mediaRecorder && mediaRecorder.state !== "inactive") {
          mediaRecorder.stop();
        }
      }
    }, 1000);
  }

  function resetCapture() {
    stopStream();
    if (capturedObjectUrl) {
      URL.revokeObjectURL(capturedObjectUrl);
      capturedObjectUrl = null;
    }
    capturedFile = null;
    capturedWrap?.classList.add("hidden");
    btnOpenCamera?.classList.remove("hidden");
    btnCloseCamera?.classList.add("hidden");
    btnCapturePhoto?.classList.add("hidden");
    btnToggleRecord?.classList.add("hidden");
    clearError();

    if (typeof onClearCapture === "function") {
      onClearCapture();
    }
  }

  btnOpenCamera?.addEventListener("click", openCamera);
  btnCapturePhoto?.addEventListener("click", capturePhoto);
  btnToggleRecord?.addEventListener("click", toggleVideoRecording);
  btnCloseCamera?.addEventListener("click", () => {
    stopStream();
    btnOpenCamera?.classList.remove("hidden");
    btnCloseCamera?.classList.add("hidden");
    btnCapturePhoto?.classList.add("hidden");
    btnToggleRecord?.classList.add("hidden");
  });
  btnRetakeMedia?.addEventListener("click", () => {
    resetCapture();
    openCamera();
  });

  return {
    getCapturedFile: () => capturedFile,
    validateRequired: () => {
      if (!capturedFile) {
        showError(
          "Bukti foto atau video langsung dari kamera wajib diambil sebelum mengirim laporan.",
        );
        boxEl.scrollIntoView({ behavior: "smooth", block: "center" });
        return false;
      }
      clearError();
      return true;
    },
    reset: resetCapture,
  };
}