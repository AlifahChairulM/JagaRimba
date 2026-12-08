import { APP_CONFIG } from "../config.js";
import { initBaseMap, startRealtimeGps } from "../map/mapCore.js";
import { createLayerRegistry } from "../map/layerToggle.js";
import { loadAllDatasets } from "../services/hotspotService.js";
import { fetchEmergencyInfrastructure } from "../services/overpassService.js";
import { computeRoute } from "../services/routingService.js";
import {
  getAllRawReports,
  decryptPayload,
  saveEncryptedReport,
  markReportResolved,
} from "../services/cryptoStorage.js";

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
          "Nama pengguna atau password petugas salah.";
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

  // 3. GPS Real-Time Petugas di Bagian Bawah Peta
  const gpsCoordsEl = document.getElementById("officer-gps-coords");
  const gpsStatusEl = document.getElementById("officer-gps-status");

  startRealtimeGps(map, {
    label: "Unit Komando Petugas",
    color: "#ea580c",
    onUpdate: (coords, errMsg) => {
      if (!coords) return;
      officerGps = coords;
      gpsCoordsEl.textContent = `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
      gpsStatusEl.textContent = errMsg
        ? errMsg
        : `GPS Unit Aktif • Akurasi ±${Math.round(coords.accuracy)} m`;
    },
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
    .addEventListener("click", async () => {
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

  document.querySelectorAll(".layer-toggle").forEach((checkbox) => {
    checkbox.addEventListener("change", async (e) => {
      const key = e.target.dataset.layer;
      e.target
        .closest(".toggle-chip")
        .classList.toggle("active", e.target.checked);
      registry.setLayerVisible(key, e.target.checked);

      if (e.target.checked && key !== "hotspot" && key !== "laporan_baru") {
        const c = map.getCenter();
        await pullInfraAt(c.lat, c.lng, false);
      }
    });
  });

  // 5. Render & Dekripsi Daftar Laporan Masuk (Real-Time antar Tab via storage event)
  const reportListContainer = document.getElementById("incoming-reports-list");

  async function refreshIncomingReports() {
    const reports = getAllRawReports();
    registry.renderNewReports(reports, (rpt) => {
      handleSelectTarget({
        name: `Laporan ${rpt.id} (${rpt.reporterName})`,
        lat: rpt.lat,
        lng: rpt.lng,
      });
      map.flyTo([rpt.lat, rpt.lng], 14);
    });

    const unresolvedCount = reports.filter((r) => r.status === "BARU").length;
    document.getElementById("unresolved-count").textContent = unresolvedCount;

    if (reports.length === 0) {
      reportListContainer.innerHTML =
        '<p style="color:#64748b;font-size:0.88rem;">Belum ada laporan kebakaran masuk.</p>';
      return;
    }

    reportListContainer.innerHTML = "";
    for (const rpt of reports) {
      const notesPlain = await decryptPayload(rpt.encryptedNotes);
      const causePlain = await decryptPayload(rpt.encryptedCause);
      const mediaPlain = rpt.encryptedMedia
        ? await decryptPayload(rpt.encryptedMedia)
        : null;

      const card = document.createElement("div");
      card.style.cssText = `
        border: 1px solid ${rpt.status === "BARU" ? "#f97316" : "#cbd5e1"};
        background: ${rpt.status === "BARU" ? "#fff7ed" : "#f8fafc"};
        border-radius: 10px;
        padding: 12px;
        margin-bottom: 10px;
      `;

      let mediaHtml = "";
      if (mediaPlain) {
        if (rpt.mediaType && rpt.mediaType.startsWith("video/")) {
          mediaHtml = `<video src="${mediaPlain}" controls style="width:100%;max-height:180px;border-radius:8px;margin-top:8px;"></video>`;
        } else {
          mediaHtml = `<img src="${mediaPlain}" alt="Bukti Laporan" style="width:100%;max-height:180px;object-fit:cover;border-radius:8px;margin-top:8px;" />`;
        }
      }

      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <strong>${rpt.id} • ${rpt.reporterName}</strong>
          <span class="badge" style="background:${rpt.status === "BARU" ? "#dc2626" : "#16a34a"};color:#fff;">
            ${rpt.status === "BARU" ? "BELUM TERATASI" : "TERATASI"}
          </span>
        </div>
        <div style="font-size:0.82rem;color:#57534e;margin-top:4px;">
          Sumber: <b>${rpt.sourceRole}</b> | Kontak: <b>${rpt.phone}</b><br>
          Koordinat: <code>${rpt.lat.toFixed(5)}, ${rpt.lng.toFixed(5)}</code>
        </div>
        ${causePlain ? `<div style="font-size:0.84rem;margin-top:6px;"><b>Dugaan Penyebab:</b> ${causePlain}</div>` : ""}
        ${notesPlain ? `<div style="font-size:0.84rem;margin-top:4px;"><b>Catatan (Terdekripsi):</b> ${notesPlain}</div>` : ""}
        ${mediaHtml}
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
          <button type="button" class="btn btn-outline btn-zoom-rpt" style="padding:5px 10px;font-size:0.8rem;">Fokus Peta & Set Rute</button>
          ${
            rpt.status === "BARU"
              ? `<button type="button" class="btn btn-primary btn-resolve-rpt" style="padding:5px 10px;font-size:0.8rem;">Tandai Teratasi</button>`
              : ""
          }
        </div>
      `;

      card.querySelector(".btn-zoom-rpt").addEventListener("click", () => {
        map.flyTo([rpt.lat, rpt.lng], 14);
        handleSelectTarget({
          name: `Laporan ${rpt.id} (${rpt.reporterName})`,
          lat: rpt.lat,
          lng: rpt.lng,
        });
      });

      const resolveBtn = card.querySelector(".btn-resolve-rpt");
      if (resolveBtn) {
        resolveBtn.addEventListener("click", () => {
          markReportResolved(rpt.id);
          refreshIncomingReports();
        });
      }

      reportListContainer.appendChild(card);
    }
  }

  await refreshIncomingReports();

  window.addEventListener("storage", (e) => {
    if (e.key === APP_CONFIG.STORAGE_REPORTS_KEY) {
      refreshIncomingReports();
    }
  });

  // 6. Navigasi Rute Taktis Petugas (3 Rekomendasi Jalur)
  const routePalette = ["#16a34a", "#2563eb", "#9333ea"]; // Hijau (Terdekat), Biru (Alt 2), Ungu (Alt 3)

  function renderRouteSummaryHtml(targetTitle, routes) {
    const listHtml = routes
      .map((r) => {
        const dotColor = routePalette[r.index - 1] || "#2563eb";
        return (
          `<div style="margin-top:5px;">` +
          `<span style="display:inline-block;width:11px;height:11px;border-radius:50%;background:${dotColor};margin-right:6px;vertical-align:middle;"></span>` +
          `<b>${r.label}:</b> ${r.distanceKm} km (~${r.durationMin} menit)` +
          `</div>`
        );
      })
      .join("");
    return `<div>Target: <b>${targetTitle}</b></div>` + listHtml;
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

      registry.drawRoute(routes);
      routeResultEl.innerHTML = renderRouteSummaryHtml(
        selectedRouteTarget.name,
        routes,
      );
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

      registry.drawRoute(routes);
      routeResultEl.innerHTML = renderRouteSummaryHtml(targetLabel, routes);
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

  map.on("click", (e) => {
    latInput.value = e.latlng.lat.toFixed(6);
    lngInput.value = e.latlng.lng.toFixed(6);
    if (!reportPinMarker) {
      reportPinMarker = L.marker([e.latlng.lat, e.latlng.lng]).addTo(map);
    } else {
      reportPinMarker.setLatLng(e.latlng);
    }
  });

  document
    .getElementById("form-laporan-petugas")
    .addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!latInput.value || !lngInput.value) {
        alert("Klik titik kejadian di peta terlebih dahulu.");
        return;
      }
      await saveEncryptedReport({
        reporterName: document.getElementById("rpt-name").value.trim(),
        phone: document.getElementById("rpt-phone").value.trim(),
        lat: latInput.value,
        lng: lngInput.value,
        suspectedCause: document.getElementById("rpt-cause").value.trim(),
        notes: document.getElementById("rpt-notes").value.trim(),
        mediaFile: document.getElementById("rpt-media").files[0] || null,
        sourceRole: "Petugas",
      });
      e.target.reset();
      await refreshIncomingReports();
      alert("Laporan lapangan petugas berhasil dicatat dan dienkripsi.");
    });
});
