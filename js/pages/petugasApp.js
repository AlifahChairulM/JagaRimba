import { APP_CONFIG } from "../config.js";
import { initBaseMap, startRealtimeGps } from "../map/mapCore.js";
import { createLayerRegistry } from "../map/layerToggle.js";
import { loadAllDatasets } from "../services/hotspotService.js";
import { fetchEmergencyInfrastructure } from "../services/overpassService.js";
import { computeRoute } from "../services/routingService.js";
import {
  getAllRawReports,
  decryptPayload,
  decryptStegoMedia,
  saveEncryptedReport,
  initEncryptedReportDataset,
  exportEncryptedDatasetJson,
  bindDatasetFileInProject,
  verifyReport,
  markReportResolved,
} from "../services/cryptoStorage.js";
import { initLiveCameraCapture } from "../services/cameraCaptureService.js";

document.addEventListener("DOMContentLoaded", async () => {
  // 1. Cek Sesi Login Petugas
  const loginOverlay = document.getElementById("login-overlay");
  const officerBadge = document.getElementById("officer-name-badge");

  function applySession() {
    const raw = sessionStorage.getItem(APP_CONFIG.SESSION_OFFICER_KEY);
    if (raw) {
      const officer = JSON.parse(raw);
      officerBadge.textContent = `${officer.fullName} (@${officer.username})`;
      loginOverlay.style.display = "none";
      return true;
    }
    loginOverlay.style.display = "flex";
    return false;
  }

  applySession();

  document
    .getElementById("form-login-petugas")
    .addEventListener("submit", (e) => {
      e.preventDefault();
      const u = document.getElementById("login-username").value.trim();
      const p = document.getElementById("login-password").value.trim();
      const found = APP_CONFIG.OFFICER_ACCOUNTS.find(
        (acc) => acc.username === u && acc.password === p,
      );
      if (!found) {
        document.getElementById("login-error").textContent =
          "Nama pengguna atau kata sandi petugas salah.";
        return;
      }
      sessionStorage.setItem(
        APP_CONFIG.SESSION_OFFICER_KEY,
        JSON.stringify(found),
      );
      applySession();
    });

  document.getElementById("btn-logout").addEventListener("click", () => {
    sessionStorage.removeItem(APP_CONFIG.SESSION_OFFICER_KEY);
    window.location.href = "index.html";
  });

  // 2. Inisialisasi Peta & Layer Petugas
  const { map, setBasemap } = initBaseMap("map");
  const registry = createLayerRegistry(map);

  // Aktifkan otomatis layer khusus Laporan Masuk (Belum Teratasi)
  registry.setLayerVisible("laporan_baru", true);

  let officerGps = null;
  let selectedRouteTarget = null;
  let reportPinMarker = null;

  // 3. Telemetri GPS Real-Time Unit Petugas
  const gpsCoordsEl = document.getElementById("officer-gps-coords");
  const gpsStatusEl = document.getElementById("officer-gps-status");
  const gpsLiveDotEl = document.getElementById("gps-live-dot");

  startRealtimeGps(map, {
    label: "Unit Komando Petugas",
    color: "#ea580c",
    onUpdate: (coords, errMsg) => {
      if (!coords) return;
      officerGps = coords;
      gpsCoordsEl.textContent = `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`;
      gpsStatusEl.textContent = errMsg
        ? errMsg
        : `GPS Unit Aktif • Akurasi ±${Math.round(coords.accuracy)} m`;
    },
  });

  document.getElementById("btn-center-gps")?.addEventListener("click", () => {
    if (officerGps) {
      map.flyTo([officerGps.lat, officerGps.lng], 14);
    }
  });

  // Switcher Basemap (Jalan & Satelit)
  document.querySelectorAll(".basemap-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll(".basemap-btn")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      setBasemap(btn.dataset.mode);
    });
  });

  // Muat Dataset Hotspot
  const { hotspots } = await loadAllDatasets();
  const handleSelectTarget = (target) => {
    selectedRouteTarget = target;
    document.getElementById("route-target-label").textContent =
      `${target.name} (${target.lat.toFixed(4)}, ${target.lng.toFixed(4)})`;
    pullInfraAt(target.lat, target.lng, false);
  };
  registry.renderHotspots(hotspots, handleSelectTarget);

  // 4. Sistem Sumber Air & Pos Pemadam Otomatis (Prefetch + Akumulatif Cache)
  const infraCacheMap = new Map();
  const fetchedZones = [];
  let isFetchingInfra = false;
  let moveDebounceTimer = null;

  function isAlreadyFetchedNear(lat, lng) {
    return fetchedZones.some(
      (z) => Math.hypot(lat - z.lat, lng - z.lng) * 111 < 8,
    );
  }

  async function pullInfraAt(lat, lng, force = false) {
    if (isFetchingInfra) return;
    if (!force && isAlreadyFetchedNear(lat, lng)) return;

    isFetchingInfra = true;
    const infraStatus = document.getElementById("infra-status");
    if (infraStatus) {
      infraStatus.textContent = `Menyinkronkan sumber air & pos pemadam di (${lat.toFixed(3)}, ${lng.toFixed(3)})...`;
    }

    const items = await fetchEmergencyInfrastructure(
      lat,
      lng,
      APP_CONFIG.LOGISTIC_RADIUS_METERS,
    );
    if (items.length > 0) {
      fetchedZones.push({ lat, lng });
      items.forEach((item) => infraCacheMap.set(item.id, item));
      registry.renderInfrastructure(
        Array.from(infraCacheMap.values()),
        handleSelectTarget,
      );
    }

    isFetchingInfra = false;

    if (infraStatus) {
      const allCached = Array.from(infraCacheMap.values());
      const countByCat = (cat) =>
        allCached.filter((i) => i.category === cat).length;
      infraStatus.textContent =
        `Tersedia di peta: ${countByCat("sungai")} Sungai, ${countByCat("danau")} Danau, ` +
        `${countByCat("kanal")} Kanal, ${countByCat("embung")} Embung, ` +
        `${countByCat("sumur_bor")} Sumur Bor, ${countByCat("pos_damkar")} Pos Damkar.`;
    }
  }

  setTimeout(() => {
    const startPt = officerGps ? officerGps : map.getCenter();
    pullInfraAt(startPt.lat, startPt.lng, false);
  }, 1500);

  document
    .getElementById("btn-refresh-infra")
    ?.addEventListener("click", async () => {
      const c = map.getCenter();
      await pullInfraAt(c.lat, c.lng, true);
    });

  map.on("moveend", () => {
    clearTimeout(moveDebounceTimer);
    moveDebounceTimer = setTimeout(() => {
      const c = map.getCenter();
      pullInfraAt(c.lat, c.lng, false);
    }, 800);
  });

  const layerLabels = {
    laporan_baru: "Laporan Belum Teratasi",
    hotspot: "Titik Api (NASA)",
    sungai: "Sungai",
    danau: "Danau",
    kanal: "Kanal",
    embung: "Embung",
    sumur_bor: "Sumur Bor",
    pos_damkar: "Pos Pemadam",
  };

  document.querySelectorAll(".layer-toggle").forEach((checkbox) => {
    checkbox.addEventListener("change", async (e) => {
      const key = e.target.dataset.layer;
      e.target
        .closest(".toggle-chip")
        .classList.toggle("active", e.target.checked);
      registry.setLayerVisible(key, e.target.checked);

      const infraStatus = document.getElementById("infra-status");
      if (key === "hotspot") {
        if (infraStatus) {
          infraStatus.textContent = e.target.checked
            ? `Menampilkan ${hotspots.length} titik api satelit (NASA) di peta.`
            : "Layer Titik Api disembunyikan.";
        }
        return;
      }

      if (key === "laporan_baru") {
        if (infraStatus) {
          infraStatus.textContent = e.target.checked
            ? "Menampilkan penanda laporan kebakaran belum teratasi."
            : "Penanda laporan baru disembunyikan.";
        }
        return;
      }

      if (e.target.checked) {
        const c = map.getCenter();
        if (!isAlreadyFetchedNear(c.lat, c.lng)) {
          await pullInfraAt(c.lat, c.lng, false);
        } else if (infraStatus) {
          const count = Array.from(infraCacheMap.values()).filter(
            (i) => i.category === key,
          ).length;
          infraStatus.textContent = `Menampilkan ${count} titik ${layerLabels[key] || key} yang tersinkron di area ini.`;
        }
      } else if (infraStatus) {
        infraStatus.textContent = `Layer ${layerLabels[key] || key} disembunyikan.`;
      }
    });
  });

  // 5. Render & Dekripsi Daftar Laporan Masuk (Real-Time antar Tab via storage event)
  const reportListContainer = document.getElementById("incoming-reports-list");
  const filterStatusSelect = document.getElementById("filter-report-status");

  async function refreshIncomingReports() {
    const allReports = getAllRawReports();
    const rawPreviewEl = document.getElementById("raw-encrypted-preview");
    if (rawPreviewEl) {
      const compactPreview = allReports.map((r) => ({
        ...r,
        stegoMedia: r.stegoMedia
          ? `${r.stegoMedia.slice(0, 52)}... [PNG Stego ${r.stegoMedia.length} chars]`
          : null,
      }));
      rawPreviewEl.textContent = JSON.stringify(compactPreview, null, 2);
    }

    // Dekripsi seluruh laporan lebih dulu untuk kebutuhan marker peta & kartu daftar
    const decryptedReports = await Promise.all(
      allReports.map(async (rpt) => {
        const isEncrypted = rpt.isEncrypted !== false;
        const namePlain = rpt.encryptedName
          ? await decryptPayload(rpt.encryptedName)
          : rpt.reporterName || "Anonim";
        const phonePlain = rpt.encryptedPhone
          ? await decryptPayload(rpt.encryptedPhone)
          : rpt.phone || "-";
        const causePlain = isEncrypted
          ? await decryptPayload(rpt.encryptedCause)
          : rpt.plainCause || "";
        const notesPlain = isEncrypted
          ? await decryptPayload(rpt.encryptedNotes)
          : rpt.plainNotes || "";
        const mediaPlain = isEncrypted
          ? rpt.stegoMedia
            ? await decryptStegoMedia(rpt.stegoMedia, rpt.mediaType)
            : rpt.encryptedMedia
              ? await decryptPayload(rpt.encryptedMedia)
              : null
          : rpt.plainMedia || null;

        return {
          ...rpt,
          namePlain,
          phonePlain,
          causePlain,
          notesPlain,
          mediaPlain,
        };
      }),
    );

    registry.renderNewReports(
      decryptedReports.map((r) => ({ ...r, reporterName: r.namePlain })),
      (rpt) => {
        handleSelectTarget({
          name: `Laporan ${rpt.id} (${rpt.reporterName})`,
          lat: rpt.lat,
          lng: rpt.lng,
        });
        map.flyTo([rpt.lat, rpt.lng], 14);
      },
    );

    const unresolvedCount = decryptedReports.filter((r) => r.status !== "TERATASI").length;
    document.getElementById("unresolved-count").textContent = unresolvedCount;

    const filterValue = filterStatusSelect ? filterStatusSelect.value : "ALL";
    const reports =
      filterValue === "ALL"
        ? decryptedReports
        : decryptedReports.filter((r) => r.status === filterValue);

    if (reports.length === 0) {
      reportListContainer.innerHTML =
        '<p style="color:#64748b;font-size:0.88rem;">Tidak ada laporan kebakaran pada filter ini.</p>';
      return;
    }

    reportListContainer.innerHTML = "";
    for (const rpt of reports) {
      const isResolved = rpt.status === "TERATASI";
      const isVerified = rpt.status === "TERVERIFIKASI";
      const badgeColor = isResolved ? "#16a34a" : isVerified ? "#d97706" : "#dc2626";
      const badgeText = isResolved
        ? "TERATASI"
        : isVerified
          ? "TERVERIFIKASI (PUBLIK)"
          : "MENUNGGU VERIFIKASI";

      const card = document.createElement("div");
      card.className = `report-card ${!isResolved ? "is-urgent" : ""}`;

      let mediaHtml = "";
      if (rpt.mediaPlain) {
        mediaHtml =
          rpt.mediaType && rpt.mediaType.startsWith("video/")
            ? `<video src="${rpt.mediaPlain}" controls class="report-media" style="width:100%; height:auto; max-height:300px; object-fit:contain; background:#090d16; border-radius:8px; display:block;"></video>`
            : `<img src="${rpt.mediaPlain}" alt="Bukti Laporan" class="report-media" style="width:100%; height:auto; max-height:300px; object-fit:contain; background:#090d16; border-radius:8px; display:block;" />`;
      }

      card.innerHTML = `
        <div class="report-card-top">
          <strong>${rpt.id} • ${rpt.namePlain}</strong>
          <span class="badge" style="background:${badgeColor};color:#fff;">
            ${badgeText}
          </span>
        </div>
        <div class="report-meta">
          Sumber: <b>${rpt.sourceRole}</b> (AES-256 + Stego-PNG) • Kontak: <b>${rpt.phonePlain}</b><br>
          Koordinat: <code>${rpt.lat.toFixed(5)}, ${rpt.lng.toFixed(5)}</code>
        </div>
        ${rpt.causePlain ? `<div class="report-detail"><b>Dugaan Penyebab:</b> ${rpt.causePlain}</div>` : ""}
        ${rpt.notesPlain ? `<div class="report-detail"><b>Catatan:</b> ${rpt.notesPlain}</div>` : ""}
        ${mediaHtml}
        <div class="report-actions">
          <button type="button" class="btn btn-outline btn-zoom-rpt" style="padding:5px 10px;font-size:0.8rem;">Fokus Peta &amp; Set Rute</button>
          ${rpt.status === "BARU"
          ? `<button type="button" class="btn btn-outline btn-verify-rpt" style="padding:5px 10px;font-size:0.8rem;border-color:#d97706;color:#b45309;">Verifikasi Laporan</button>`
          : ""
        }
          ${!isResolved
          ? `<button type="button" class="btn btn-primary btn-resolve-rpt" style="padding:5px 10px;font-size:0.8rem;">Tandai Teratasi</button>`
          : ""
        }
        </div>
      `;

      card.querySelector(".btn-zoom-rpt").addEventListener("click", () => {
        map.flyTo([rpt.lat, rpt.lng], 14);
        handleSelectTarget({
          name: `Laporan ${rpt.id} (${rpt.namePlain})`,
          lat: rpt.lat,
          lng: rpt.lng,
        });
      });

      const verifyBtn = card.querySelector(".btn-verify-rpt");
      if (verifyBtn) {
        verifyBtn.addEventListener("click", async () => {
          await verifyReport(rpt.id);
          await refreshIncomingReports();
        });
      }

      const resolveBtn = card.querySelector(".btn-resolve-rpt");
      if (resolveBtn) {
        resolveBtn.addEventListener("click", async () => {
          await markReportResolved(rpt.id);
          await refreshIncomingReports();
        });
      }

      reportListContainer.appendChild(card);
    }
  }

  filterStatusSelect?.addEventListener("change", refreshIncomingReports);
  await initEncryptedReportDataset();
  await refreshIncomingReports();

  // Tombol unduh database/dataset riwayat laporan dalam bentuk terenkripsi (.json)
  document.getElementById("btn-export-dataset")?.addEventListener("click", () => {
    const blob = new Blob([exportEncryptedDatasetJson()], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "riwayat_laporan_encrypted.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  window.addEventListener("storage", (e) => {
    if (e.key === APP_CONFIG.STORAGE_REPORTS_KEY) {
      refreshIncomingReports();
    }
  });

  // Tautkan langsung ke file data/riwayat_laporan_encrypted.json di folder proyek
  const btnBindDataset = document.getElementById("btn-bind-dataset");
  btnBindDataset?.addEventListener("click", async () => {
    try {
      const fileName = await bindDatasetFileInProject();
      btnBindDataset.textContent = `✅ Tertaut: ${fileName}`;
      alert(`File ${fileName} berhasil ditautkan! Setiap laporan baru akan langsung tersimpan ke file tersebut.`);
    } catch (err) {
      if (err.name !== "AbortError") alert(err.message);
    }
  });

  // 6. Navigasi Rute Taktis Petugas (3 Rekomendasi Jalur + Fokus 1 Jalur)
  const routePalette = ["#16a34a", "#2563eb", "#9333ea"];

  function renderInteractiveRoutePanel(
    targetTitle,
    routes,
    selectedIndex = null,
  ) {
    const routeResultEl = document.getElementById("route-result");

    const headerHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border);">
        <span>Target Operasi: <b>${targetTitle}</b></span>
        ${selectedIndex !== null
        ? `<button type="button" id="btn-show-all-routes" class="btn btn-outline" style="padding:3px 9px;font-size:0.78rem;">Tampilkan Semua (${routes.length} Jalur)</button>`
        : `<span style="font-size:0.76rem;color:var(--text-muted);">Klik salah satu jalur untuk fokus 1 rute saja</span>`
      }
      </div>
    `;

    const listHtml = routes
      .map((r) => {
        const dotColor = routePalette[r.index - 1] || "#2563eb";
        const isSelected = selectedIndex === r.index;
        const isDimmed = selectedIndex !== null && !isSelected;

        return `
          <div class="route-option-item" data-route-index="${r.index}" style="
            margin-top:6px;
            padding:7px 10px;
            border-radius:8px;
            border: 1.5px solid ${isSelected ? dotColor : "#e2e8f0"};
            background: ${isSelected ? "#fff7ed" : "#ffffff"};
            opacity: ${isDimmed ? "0.45" : "1"};
            cursor: pointer;
            display: flex;
            justify-content: space-between;
            align-items: center;
          ">
            <div>
              <span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:${dotColor};margin-right:6px;vertical-align:middle;"></span>
              <b>${r.label}:</b> ${r.distanceKm} km (~${r.durationMin} menit)
            </div>
            <span style="font-size:0.75rem;font-weight:600;color:${dotColor};">
              ${isSelected ? "Aktif di Peta" : "Pilih Jalur"}
            </span>
          </div>
        `;
      })
      .join("");

    routeResultEl.innerHTML = headerHtml + listHtml;

    routeResultEl.querySelectorAll(".route-option-item").forEach((card) => {
      card.addEventListener("click", () => {
        const chosenIdx = Number(card.dataset.routeIndex);
        registry.drawRoute(routes, chosenIdx, (clickedFromMapIdx) => {
          renderInteractiveRoutePanel(targetTitle, routes, clickedFromMapIdx);
        });
        renderInteractiveRoutePanel(targetTitle, routes, chosenIdx);
      });
    });

    document
      .getElementById("btn-show-all-routes")
      ?.addEventListener("click", () => {
        registry.drawRoute(routes, null, (clickedFromMapIdx) => {
          renderInteractiveRoutePanel(targetTitle, routes, clickedFromMapIdx);
        });
        renderInteractiveRoutePanel(targetTitle, routes, null);
      });
  }

  document
    .getElementById("btn-calc-route")
    .addEventListener("click", async () => {
      if (!officerGps || !selectedRouteTarget) {
        alert(
          "Pastikan GPS petugas aktif dan pilih tujuan (Titik Api / Laporan / Sumber Air) di peta.",
        );
        return;
      }

      const routeResultEl = document.getElementById("route-result");
      routeResultEl.textContent =
        "Mencari rute respons cepat & jalur alternatif...";

      const routes = await computeRoute(
        officerGps.lat,
        officerGps.lng,
        selectedRouteTarget.lat,
        selectedRouteTarget.lng,
      );

      registry.drawRoute(routes, null, (clickedFromMapIdx) => {
        renderInteractiveRoutePanel(
          selectedRouteTarget.name,
          routes,
          clickedFromMapIdx,
        );
      });
      renderInteractiveRoutePanel(selectedRouteTarget.name, routes, null);
    });

  document
    .getElementById("btn-nearest-water")
    ?.addEventListener("click", async () => {
      if (!officerGps) {
        alert("Koordinat GPS unit petugas belum terbaca.");
        return;
      }

      const routeResultEl = document.getElementById("route-result");
      routeResultEl.textContent =
        "Mencari sumber air terdekat & jalur alternatif...";

      await pullInfraAt(officerGps.lat, officerGps.lng, false);

      const waterSources = Array.from(infraCacheMap.values()).filter(
        (item) => item.category !== "pos_damkar",
      );

      if (waterSources.length === 0) {
        routeResultEl.textContent = "";
        alert(
          "Belum ada data sumber air terdeteksi dalam radius 25 km dari lokasi unit.",
        );
        return;
      }

      const nearest = waterSources
        .map((w) => {
          const dLat = ((w.lat - officerGps.lat) * Math.PI) / 180;
          const dLon = ((w.lng - officerGps.lng) * Math.PI) / 180;
          const a =
            Math.sin(dLat / 2) ** 2 +
            Math.cos((officerGps.lat * Math.PI) / 180) *
            Math.cos((w.lat * Math.PI) / 180) *
            Math.sin(dLon / 2) ** 2;
          const distKm =
            6371 * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
          return { ...w, currentDistKm: distKm };
        })
        .sort((a, b) => a.currentDistKm - b.currentDistKm)[0];

      const targetCheckbox = document.querySelector(
        `.layer-toggle[data-layer="${nearest.category}"]`,
      );
      if (targetCheckbox && !targetCheckbox.checked) {
        targetCheckbox.checked = true;
        targetCheckbox.closest(".toggle-chip")?.classList.add("active");
        registry.setLayerVisible(nearest.category, true);
      }

      const targetLabel = `${nearest.typeLabel}: ${nearest.name}`;
      handleSelectTarget({
        name: targetLabel,
        lat: nearest.lat,
        lng: nearest.lng,
      });

      const routes = await computeRoute(
        officerGps.lat,
        officerGps.lng,
        nearest.lat,
        nearest.lng,
      );

      registry.drawRoute(routes, null, (clickedFromMapIdx) => {
        renderInteractiveRoutePanel(targetLabel, routes, clickedFromMapIdx);
      });
      renderInteractiveRoutePanel(targetLabel, routes, null);

      map.fitBounds(
        [
          [officerGps.lat, officerGps.lng],
          [nearest.lat, nearest.lng],
        ],
        { padding: [50, 50] },
      );
    });

  // 7. Form Input Laporan oleh Petugas Lapangan
  const latInput = document.getElementById("rpt-lat");
  const lngInput = document.getElementById("rpt-lng");

  const liveCamera = initLiveCameraCapture({
  getGpsCoords: () => officerGps,
  onCaptureComplete: (_file, meta) => {
    if (meta?.coords && (!latInput.value || !lngInput.value)) {
      const { lat, lng } = meta.coords;
      latInput.value = lat.toFixed(6);
      lngInput.value = lng.toFixed(6);
      if (!reportPinMarker) {
        reportPinMarker = L.marker([lat, lng], { draggable: true })
          .addTo(map)
          .bindPopup("Titik Lokasi Laporan Lapangan")
          .openPopup();
        reportPinMarker.on("dragend", () => {
          const pos = reportPinMarker.getLatLng();
          latInput.value = pos.lat.toFixed(6);
          lngInput.value = pos.lng.toFixed(6);
        });
      } else {
        reportPinMarker.setLatLng([lat, lng]).openPopup();
      }
    }
  },
});

  function clearReportCoordinates() {
    latInput.value = "";
    lngInput.value = "";
    if (reportPinMarker) {
      map.removeLayer(reportPinMarker);
      reportPinMarker = null;
    }
  }

  document
    .getElementById("btn-clear-report-coords")
    ?.addEventListener("click", clearReportCoordinates);

  map.on("click", (e) => {
    const { lat, lng } = e.latlng;

    latInput.value = lat.toFixed(6);
    lngInput.value = lng.toFixed(6);
    if (!reportPinMarker) {
      reportPinMarker = L.marker([lat, lng], { draggable: true })
        .addTo(map)
        .bindPopup("Titik Lokasi Laporan Lapangan")
        .openPopup();
      reportPinMarker.on("dragend", () => {
        const pos = reportPinMarker.getLatLng();
        latInput.value = pos.lat.toFixed(6);
        lngInput.value = pos.lng.toFixed(6);
      });
    } else {
      reportPinMarker.setLatLng([lat, lng]).openPopup();
    }
  });

  document
  .getElementById("form-laporan-petugas")
  .addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!liveCamera || !liveCamera.validateRequired()) {
      return;
    }

    if (!latInput.value || !lngInput.value) {
      alert("Klik titik kejadian di peta terlebih dahulu.");
      return;
    }

    const mediaFile = liveCamera.getCapturedFile();
    const submitBtn = document.getElementById("btn-submit-petugas");
    submitBtn.disabled = true;
    submitBtn.textContent = "Menyimpan...";

    try {
      await saveEncryptedReport({
        reporterName: document.getElementById("rpt-name").value.trim(),
        phone: document.getElementById("rpt-phone").value.trim(),
        lat: latInput.value,
        lng: lngInput.value,
        suspectedCause: document.getElementById("rpt-cause").value.trim(),
        notes: document.getElementById("rpt-notes").value.trim(),
        mediaFile,
        sourceRole: "Petugas",
      });
      e.target.reset();
      liveCamera.reset();
      clearReportCoordinates();
      await refreshIncomingReports();
      alert(
        "Laporan lapangan petugas berhasil disimpan dan langsung ditayangkan ke peta masyarakat.",
      );
    } catch (err) {
      alert(
        "Gagal menyimpan file bukti (pastikan ukuran file tidak melebihi batas penyimpanan browser).",
      );
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Simpan Laporan Lapangan";
    }
  });
});