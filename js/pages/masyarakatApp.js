import { APP_CONFIG } from "../config.js";
import { initBaseMap, startRealtimeGps } from "../map/mapCore.js";
import { createLayerRegistry } from "../map/layerToggle.js";
import {
  loadAllDatasets,
  getProvinces,
  getRegenciesByProvince,
} from "../services/hotspotService.js";
import { fetchEmergencyInfrastructure } from "../services/overpassService.js";
import { computeRoute } from "../services/routingService.js";
import { saveEncryptedReport } from "../services/cryptoStorage.js";

document.addEventListener("DOMContentLoaded", async () => {
  const { map, setBasemap } = initBaseMap("map");
  const registry = createLayerRegistry(map);

  let currentUserGps = null;
  let selectedRouteTarget = null;
  let reportPinMarker = null;

  // 1. GPS Real-Time Bagian Atas
  const gpsLatEl = document.getElementById("gps-lat");
  const gpsLngEl = document.getElementById("gps-lng");
  const gpsAccEl = document.getElementById("gps-accuracy");
  const gpsStatusEl = document.getElementById("gps-status");
  const gpsLiveDotEl = document.getElementById("gps-live-dot");
  let isSimulationMode = false;

  const gpsController = startRealtimeGps(map, {
    label: "Posisi Anda (Masyarakat)",
    color: "#4b5320",
    onUpdate: (coords, errMsg) => {
      if (!coords) {
        gpsLatEl.textContent = "-";
        gpsLngEl.textContent = "-";
        gpsAccEl.textContent = "Tidak Tersedia";
        return;
      }
      currentUserGps = coords;
      gpsLatEl.textContent = coords.lat.toFixed(6);
      gpsLngEl.textContent = coords.lng.toFixed(6);
      gpsAccEl.textContent = isSimulationMode
        ? "Mode Simulasi"
        : `±${Math.round(coords.accuracy)} meter`;
      gpsStatusEl.textContent = errMsg
        ? errMsg
        : "Sinyal GPS Real-Time Aktif";
    },
  });

  document.querySelectorAll("[data-accordion-toggle]").forEach((trigger) => {
    trigger.addEventListener("click", () => {
      const targetId = trigger.getAttribute("data-accordion-toggle");
      const targetBody = document.getElementById(targetId);
      if (!targetBody) return;

      const isExpanded = trigger.getAttribute("aria-expanded") === "true";
      trigger.setAttribute("aria-expanded", String(!isExpanded));
      targetBody.classList.toggle("hidden", isExpanded);
    });
  });

  document.getElementById("btn-center-gps").addEventListener("click", () => {
    if (currentUserGps) {
      map.flyTo([currentUserGps.lat, currentUserGps.lng], 13);
    }
  });

  const btnToggleSim = document.getElementById("btn-toggle-sim");
  const simBanner = document.getElementById("sim-banner");

  btnToggleSim?.addEventListener("click", () => {
    isSimulationMode = !isSimulationMode;
    btnToggleSim.textContent = isSimulationMode
      ? "Simulasi Peta: ON"
      : "Simulasi Peta: OFF";
    btnToggleSim.classList.toggle("btn-sim-active", isSimulationMode);
    simBanner?.classList.toggle("hidden", !isSimulationMode);

    if (gpsLiveDotEl) {
      gpsLiveDotEl.style.background = isSimulationMode ? "#d97706" : "#16a34a";
    }

    if (isSimulationMode) {
      const center = map.getCenter();
      gpsController.setUserLocation(
        center.lat,
        center.lng,
        10,
        false,
        "Lokasi Simulasi Aktif (Klik peta untuk pindah posisi)",
      );
      if (safetyRadiusCircle) evaluateSafetyRadius();
    } else if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition((pos) => {
        gpsController.setUserLocation(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy,
          false,
          "Kembali ke GPS Perangkat Asli",
        );
        if (safetyRadiusCircle) evaluateSafetyRadius();
      });
    }
  });

  document
    .getElementById("btn-sim-near-fire")
    ?.addEventListener("click", () => {
      if (!hotspots || hotspots.length === 0) return;
      const sample = hotspots[0];
      const simLat = sample.lat + 0.005; // ~550 m dari titik api (memicu status Waspada/Bahaya)
      const simLng = sample.lng + 0.005;
      gpsController.setUserLocation(
        simLat,
        simLng,
        10,
        false,
        "Simulasi Skenario Dekat Titik Api",
      );
      map.flyTo([simLat, simLng], 13);
      evaluateSafetyRadius();
    });

  // 2. Switcher Basemap (Jalan & Satelit)
  document.querySelectorAll(".basemap-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll(".basemap-btn")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      setBasemap(btn.dataset.mode);
    });
  });

  // 3. Muat Dataset Hotspot NASA & Rekap SiPongi
  const { hotspots, sipongi } = await loadAllDatasets();
  const handleSelectTarget = (target) => {
    selectedRouteTarget = target;
    document.getElementById("route-target-label").textContent =
      `${target.name} (${target.lat.toFixed(4)}, ${target.lng.toFixed(4)})`;
    pullInfraAt(target.lat, target.lng, false);
  };
  registry.renderHotspots(hotspots, handleSelectTarget);

  // Peta referensi koordinat & level zoom khusus untuk provinsi berwilayah kecil (seperti DIY)
  const PROVINCE_CENTERS = {
    ACEH: [4.3685, 97.0253],
    "SUMATERA UTARA": [2.1154, 99.5451],
    "SUMATERA BARAT": [-0.7399, 100.8],
    RIAU: [0.2933, 101.7068],
    JAMBI: [-1.6101, 103.6131],
    "SUMATERA SELATAN": [-3.3194, 103.9144],
    BENGKULU: [-3.5778, 102.3464],
    LAMPUNG: [-4.5586, 105.4068],
    "KEPULAUAN BANGKA BELITUNG": [-2.7411, 106.4406],
    "KEPULAUAN RIAU": [3.9457, 108.1429],
    "DKI JAKARTA": [-6.2088, 106.8456],
    "JAWA BARAT": [-6.9175, 107.6191],
    "JAWA TENGAH": [-7.151, 110.1403],
    "DI YOGYAKARTA": [-7.7956, 110.3695],
    "DAERAH ISTIMEWA YOGYAKARTA": [-7.7956, 110.3695],
    "JAWA TIMUR": [-7.5361, 112.2384],
    BANTEN: [-6.4058, 106.064],
    BALI: [-8.4095, 115.1889],
    "NUSA TENGGARA BARAT": [-8.6529, 117.3616],
    "NUSA TENGGARA TIMUR": [-8.6574, 121.0794],
    "KALIMANTAN BARAT": [-0.2787, 111.4753],
    "KALIMANTAN TENGAH": [-1.6815, 113.3824],
    "KALIMANTAN SELATAN": [-3.0926, 115.2838],
    "KALIMANTAN TIMUR": [0.5387, 116.4194],
    "KALIMANTAN UTARA": [3.0731, 116.0414],
    "SULAWESI UTARA": [0.6247, 123.975],
    "SULAWESI TENGAH": [-1.43, 121.4456],
    "SULAWESI SELATAN": [-3.6688, 119.9741],
    "SULAWESI TENGGARA": [-4.1449, 122.1746],
    GORONTALO: [0.6999, 122.4467],
    "SULAWESI BARAT": [-2.8441, 119.2321],
    MALUKU: [-3.2385, 130.1453],
    "MALUKU UTARA": [1.5709, 127.8088],
    PAPUA: [-4.2699, 138.0804],
    "PAPUA BARAT": [-1.3361, 133.1747],
    "PAPUA SELATAN": [-6.5333, 139.5],
    "PAPUA TENGAH": [-3.7667, 136.2667],
    "PAPUA PEGUNUNGAN": [-4.0833, 139.0833],
    "PAPUA BARAT DAYA": [-0.9167, 131.25],
  };

  const COMPACT_PROVINCE_ZOOM = {
    "DKI JAKARTA": 12,
    "DI YOGYAKARTA": 11,
    "DAERAH ISTIMEWA YOGYAKARTA": 11,
    BALI: 10,
    BANTEN: 10,
    "KEPULAUAN BANGKA BELITUNG": 9,
  };

  function focusMapToProvince(provinceName) {
    if (!provinceName) return;
    const normalized = provinceName.trim().toUpperCase();
    const targetZoom = COMPACT_PROVINCE_ZOOM[normalized] || 8;

    const hotspotCheckbox = document.querySelector(
      '.layer-toggle[data-layer="hotspot"]',
    );
    if (hotspotCheckbox && !hotspotCheckbox.checked) {
      hotspotCheckbox.checked = true;
      hotspotCheckbox.closest(".toggle-chip")?.classList.add("active");
      registry.setLayerVisible("hotspot", true);
    }

    const matchingHotspots = hotspots.filter((h) => {
      const p = (h.province || h.provinsi || "")
        .toString()
        .trim()
        .toUpperCase();
      return p === normalized;
    });

    if (matchingHotspots.length > 0) {
      const bounds = L.latLngBounds(
        matchingHotspots.map((h) => [h.lat, h.lng]),
      );
      map.flyToBounds(bounds, {
        padding: [45, 45],
        maxZoom: Math.max(targetZoom, 10),
        duration: 1.2,
      });
      return;
    }

    const center = PROVINCE_CENTERS[normalized];
    if (center) {
      map.flyTo(center, targetZoom, { duration: 1.2 });
    }
  }

  // Isi dropdown Provinsi & Kabupaten SiPongi+
  const provSelect = document.getElementById("filter-province");
  const regSelect = document.getElementById("filter-regency");
  getProvinces(sipongi).forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p;
    provSelect.appendChild(opt);
  });

  provSelect.addEventListener("change", () => {
    regSelect.innerHTML =
      '<option value="">-- Pilih Kabupaten/Kota --</option>';
    if (!provSelect.value) return;
    focusMapToProvince(provSelect.value);
    getRegenciesByProvince(sipongi, provSelect.value).forEach((r) => {
      const opt = document.createElement("option");
      opt.value = r.regency;
      opt.textContent = `${r.regency} (${r.counter} titik)`;
      regSelect.appendChild(opt);
    });
  });

  async function focusMapToRegency(provinceName, regencyName) {
    if (!regencyName) return;

    const hotspotCheckbox = document.querySelector(
      '.layer-toggle[data-layer="hotspot"]',
    );
    if (hotspotCheckbox && !hotspotCheckbox.checked) {
      hotspotCheckbox.checked = true;
      hotspotCheckbox.closest(".toggle-chip")?.classList.add("active");
      registry.setLayerVisible("hotspot", true);
    }

    const cleanReg = regencyName
      .replace(/^(KABUPATEN|KAB\.|KOTA)\s+/i, "")
      .trim()
      .toUpperCase();

    const matchingHotspots = hotspots.filter((h) => {
      const regField = (
        h.regency ||
        h.kabupaten ||
        h.district ||
        h.kota ||
        ""
      )
        .toString()
        .replace(/^(KABUPATEN|KAB\.|KOTA)\s+/i, "")
        .trim()
        .toUpperCase();
      return regField === cleanReg;
    });

    if (matchingHotspots.length > 0) {
      const bounds = L.latLngBounds(
        matchingHotspots.map((h) => [h.lat, h.lng]),
      );
      map.flyToBounds(bounds, { padding: [50, 50], maxZoom: 12, duration: 1.2 });
      return;
    }

    // Fallback geocoding wilayah Kabupaten/Kota jika belum ada titik api aktif di area tersebut
    try {
      const query = encodeURIComponent(
        `${regencyName}, ${provinceName}, Indonesia`,
      );
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=id&q=${query}`,
      );
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        const item = data[0];
        if (item.boundingbox && item.boundingbox.length === 4) {
          const [south, north, west, east] = item.boundingbox.map(Number);
          map.flyToBounds(
            [
              [south, west],
              [north, east],
            ],
            { padding: [35, 35], maxZoom: 12, duration: 1.2 },
          );
        } else {
          map.flyTo([Number(item.lat), Number(item.lon)], 11, {
            duration: 1.2,
          });
        }
      }
    } catch (_) {
      // Abaikan jika offline
    }
  }

  regSelect.addEventListener("change", () => {
    if (!regSelect.value) return;
    focusMapToRegency(provSelect.value, regSelect.value);
  });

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
    const startPt = currentUserGps ? currentUserGps : map.getCenter();
    pullInfraAt(startPt.lat, startPt.lng, false);
  }, 1500);

  map.on("moveend", () => {
    clearTimeout(moveDebounceTimer);
    moveDebounceTimer = setTimeout(() => {
      const c = map.getCenter();
      pullInfraAt(c.lat, c.lng, false);
    }, 800);
  });

  const layerLabels = {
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
      const chip = e.target.closest(".toggle-chip");
      chip.classList.toggle("active", e.target.checked);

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

      if (e.target.checked) {
        const c = map.getCenter();
        if (!isAlreadyFetchedNear(c.lat, c.lng)) {
          await pullInfraAt(c.lat, c.lng, false);
        } else if (infraStatus) {
          const count = Array.from(infraCacheMap.values()).filter(
            (i) => i.category === key,
          ).length;
          infraStatus.textContent = `Menampilkan ${count} titik ${layerLabels[key] || key} yang sudah tersinkron di area ini.`;
        }
      } else if (infraStatus) {
        infraStatus.textContent = `Layer ${layerLabels[key] || key} disembunyikan.`;
      }
    });
  });

  // 5. Hitung Rute dari Lokasi Terkini (3 Rekomendasi Jalur + Fokus 1 Jalur Pilihan)
  const routePalette = ["#16a34a", "#2563eb", "#9333ea"];

  function renderInteractiveRoutePanel(
    targetTitle,
    routes,
    selectedIndex = null,
  ) {
    const routeResultEl = document.getElementById("route-result");

    const headerHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
        <span>Tujuan: <b>${targetTitle}</b></span>
        ${selectedIndex !== null
        ? `<button type="button" id="btn-show-all-routes" class="btn btn-outline" style="padding:3px 9px;font-size:0.78rem;">Tampilkan Semua (${routes.length} Jalur)</button>`
        : `<span style="font-size:0.76rem;color:#64748b;">Klik salah satu jalur untuk fokus 1 rute saja</span>`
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
            background: ${isSelected ? "#f8fafc" : "#ffffff"};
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
      if (!currentUserGps) {
        alert("Koordinat GPS Anda belum terbaca.");
        return;
      }
      if (!selectedRouteTarget) {
        alert(
          "Klik salah satu Titik Api, Sumber Air, atau Pos Pemadam di peta terlebih dahulu sebagai tujuan rute.",
        );
        return;
      }
      const routeResultEl = document.getElementById("route-result");
      routeResultEl.textContent = "Mencari rute terdekat & jalur alternatif...";
      const routes = await computeRoute(
        currentUserGps.lat,
        currentUserGps.lng,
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
      if (!currentUserGps) {
        alert("Koordinat GPS Anda belum terbaca.");
        return;
      }

      const routeResultEl = document.getElementById("route-result");
      routeResultEl.textContent =
        "Mencari sumber air terdekat & jalur alternatif...";

      await pullInfraAt(currentUserGps.lat, currentUserGps.lng, false);

      const waterSources = Array.from(infraCacheMap.values()).filter(
        (item) => item.category !== "pos_damkar",
      );

      if (waterSources.length === 0) {
        routeResultEl.textContent = "";
        alert(
          "Belum ada data sumber air terdeteksi dalam radius 25 km dari lokasi ini.",
        );
        return;
      }

      const nearest = waterSources
        .map((w) => {
          const dLat = ((w.lat - currentUserGps.lat) * Math.PI) / 180;
          const dLon = ((w.lng - currentUserGps.lng) * Math.PI) / 180;
          const a =
            Math.sin(dLat / 2) ** 2 +
            Math.cos((currentUserGps.lat * Math.PI) / 180) *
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
        currentUserGps.lat,
        currentUserGps.lng,
        nearest.lat,
        nearest.lng,
      );

      registry.drawRoute(routes, null, (clickedFromMapIdx) => {
        renderInteractiveRoutePanel(targetLabel, routes, clickedFromMapIdx);
      });
      renderInteractiveRoutePanel(targetLabel, routes, null);

      map.fitBounds(
        [
          [currentUserGps.lat, currentUserGps.lng],
          [nearest.lat, nearest.lng],
        ],
        { padding: [50, 50] },
      );
    });

  // 6. Klik Peta untuk Menentukan Koordinat Laporan Kebakaran
  const latInput = document.getElementById("rpt-lat");
  const lngInput = document.getElementById("rpt-lng");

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

    if (isSimulationMode) {
      gpsController.setUserLocation(
        lat,
        lng,
        10,
        false,
        "Lokasi Simulasi Peta (Klik peta / geser pin)",
      );
      if (safetyRadiusCircle) {
        evaluateSafetyRadius();
      }
      return;
    }

    latInput.value = lat.toFixed(6);
    lngInput.value = lng.toFixed(6);

    if (!reportPinMarker) {
      reportPinMarker = L.marker([lat, lng], { draggable: true })
        .addTo(map)
        .bindPopup("Titik Lokasi Laporan Kebakaran")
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

  // 7. Kirim Laporan Terenkripsi AES-GCM
  const nameInput = document.getElementById("rpt-name");
  const phoneInput = document.getElementById("rpt-phone");
  const nameErrorEl = document.getElementById("err-rpt-name");
  const phoneErrorEl = document.getElementById("err-rpt-phone");

  function validateReporterName() {
    const val = nameInput.value.trim();
    if (!val) {
      nameErrorEl.textContent = "Nama pelapor wajib diisi.";
      nameInput.classList.add("input-error");
      return false;
    }
    if (!/^[a-zA-ZÀ-ÿ\s'.-]+$/.test(val)) {
      nameErrorEl.textContent =
        "Nama hanya boleh berisi huruf dan spasi (tidak boleh angka atau simbol).";
      nameInput.classList.add("input-error");
      return false;
    }
    nameErrorEl.textContent = "";
    nameInput.classList.remove("input-error");
    return true;
  }

  function validateReporterPhone() {
    const val = phoneInput.value.trim();
    if (!val) {
      phoneErrorEl.textContent = "Nomor HP/WhatsApp wajib diisi.";
      phoneInput.classList.add("input-error");
      return false;
    }
    if (!/^\d+$/.test(val)) {
      phoneErrorEl.textContent =
        "Nomor HP hanya boleh berisi angka (tanpa huruf, spasi, atau simbol).";
      phoneInput.classList.add("input-error");
      return false;
    }
    if (val.length < 9 || val.length > 15) {
      phoneErrorEl.textContent = "Nomor HP harus terdiri dari 9 hingga 15 digit angka.";
      phoneInput.classList.add("input-error");
      return false;
    }
    phoneErrorEl.textContent = "";
    phoneInput.classList.remove("input-error");
    return true;
  }

  nameInput?.addEventListener("input", validateReporterName);
  phoneInput?.addEventListener("input", validateReporterPhone);

  document
    .getElementById("form-laporan")
    .addEventListener("submit", async (e) => {
      e.preventDefault();
      const isNameValid = validateReporterName();
      const isPhoneValid = validateReporterPhone();

      if (!isNameValid) {
        nameInput.focus();
        return;
      }
      if (!isPhoneValid) {
        phoneInput.focus();
        return;
      }

      const reporterName = document.getElementById("rpt-name").value.trim();
      const phone = document.getElementById("rpt-phone").value.trim();
      const lat = latInput.value;
      const lng = lngInput.value;
      const suspectedCause = document.getElementById("rpt-cause").value.trim();
      const notes = document.getElementById("rpt-notes").value.trim();
      const mediaFile = document.getElementById("rpt-media").files[0] || null;

      if (!lat || !lng) {
        alert("Silakan klik lokasi kebakaran pada peta terlebih dahulu.");
        return;
      }

      const submitBtn = document.getElementById("btn-submit-report");
      submitBtn.disabled = true;
      submitBtn.textContent = "Mengirim Laporan...";

      try {
        const saved = await saveEncryptedReport({
          reporterName,
          phone,
          lat,
          lng,
          notes,
          suspectedCause,
          mediaFile,
          sourceRole: "Masyarakat",
        });
        alert(
          `Laporan ${saved.id} berhasil dikirim dan diterima oleh Posko Petugas!`,
        );
        e.target.reset();
        clearReportCoordinates();
      } catch (err) {
        alert(
          "Gagal memproses file bukti (pastikan ukuran video/foto tidak melebihi batas penyimpanan browser).",
        );
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Kirim Laporan Kejadian";
      }
    });

  // 8. Analisis Keamanan Berbasis Radius (Slider Bebas + Aturan 1,5 km / 30 m / 5 Titik)
  let safetyRadiusCircle = null;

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

  function formatRadiusText(meters) {
    if (meters >= 1000) {
      const km = (meters / 1000).toFixed(meters % 1000 === 0 ? 0 : 2);
      return `${meters.toLocaleString("id-ID")} m (${km} km)`;
    }
    return `${meters} m`;
  }

  async function evaluateSafetyRadius() {
    if (!currentUserGps) {
      alert("Koordinat GPS Anda belum terbaca.");
      return;
    }

    const sliderEl = document.getElementById("radius-slider");
    const radiusMeters = Number(sliderEl ? sliderEl.value : 2000);
    const radiusLabel = formatRadiusText(radiusMeters);
    const resultEl = document.getElementById("radius-check-result");

    await pullInfraAt(currentUserGps.lat, currentUserGps.lng, false);

    // Hitung titik api di dalam radius slider user maupun batas aman minimum 1.500 m (1,5 km)
    const effectiveCheckRadius = Math.max(radiusMeters, 1500);
    const hotspotsInZone = hotspots
      .map((h) => ({
        ...h,
        distM: calcDistanceMeters(
          currentUserGps.lat,
          currentUserGps.lng,
          h.lat,
          h.lng,
        ),
      }))
      .filter((h) => h.distM <= effectiveCheckRadius)
      .sort((a, b) => a.distM - b.distM);

    const hotspotsWithin1500m = hotspotsInZone.filter((h) => h.distM <= 1500);
    const hotspotsWithinSlider = hotspotsInZone.filter(
      (h) => h.distM <= radiusMeters,
    );

    const waterInsideSlider = Array.from(infraCacheMap.values())
      .filter((item) => item.category !== "pos_damkar")
      .map((w) => ({
        ...w,
        distM: calcDistanceMeters(
          currentUserGps.lat,
          currentUserGps.lng,
          w.lat,
          w.lng,
        ),
      }))
      .filter((w) => w.distM <= radiusMeters);

    // Penentuan Status Keamanan:
    // - AMAN (Hijau): Tidak ada titik api dalam jarak < 1.500 m (1,5 km)
    // - BAHAYA (Merah): Jarak terdekat <= 30 m ATAU > 5 titik api dalam jarak <= 1.500 m
    // - WASPADA (Oranye): 1 - 5 titik api pada jarak > 30 m s.d. 1.500 m
    let statusLevel = "AMAN";
    let circleColor = "#16a34a";

    if (hotspotsWithin1500m.length > 0) {
      const nearestDistM = hotspotsWithin1500m[0].distM;
      if (nearestDistM <= 30 || hotspotsWithin1500m.length > 5) {
        statusLevel = "BAHAYA";
        circleColor = "#dc2626";
      } else {
        statusLevel = "WASPADA";
        circleColor = "#ea580c";
      }
    }

    if (safetyRadiusCircle) {
      map.removeLayer(safetyRadiusCircle);
    }

    safetyRadiusCircle = L.circle([currentUserGps.lat, currentUserGps.lng], {
      radius: radiusMeters,
      color: circleColor,
      weight: 2,
      fillColor: circleColor,
      fillOpacity: 0.14,
    }).addTo(map);

    map.fitBounds(safetyRadiusCircle.getBounds(), { padding: [35, 35] });

    if (statusLevel === "AMAN") {
      const farHotspotNote =
        hotspotsWithinSlider.length > 0
          ? `<br>Catatan: Terdeteksi <b>${hotspotsWithinSlider.length} titik api</b> pada jarak > 1,5 km di tepi luar slider.`
          : "";

      resultEl.innerHTML = `
        <div style="padding:10px;border-radius:8px;background:#f0fdf4;border:1px solid #86efac;color:#166534;">
          <b>STATUS: AMAN (Radius Pantau ${radiusLabel})</b><br>
          Tidak ada titik api dalam jarak aman 1,5 km dari posisi Anda.${farHotspotNote}<br>
          Sumber air tersedia di dalam lingkaran slider: <b>${waterInsideSlider.length} titik</b>.
        </div>
      `;
      return;
    }

    const hotspotCheckbox = document.querySelector(
      '.layer-toggle[data-layer="hotspot"]',
    );
    if (hotspotCheckbox && !hotspotCheckbox.checked) {
      hotspotCheckbox.checked = true;
      hotspotCheckbox.closest(".toggle-chip")?.classList.add("active");
      registry.setLayerVisible("hotspot", true);
    }

    const nearestFire = hotspotsWithin1500m[0];
    const nearestFireDist =
      nearestFire.distM >= 1000
        ? `${(nearestFire.distM / 1000).toFixed(2)} km`
        : `${Math.round(nearestFire.distM)} m`;

    if (statusLevel === "WASPADA") {
      resultEl.innerHTML = `
        <div style="padding:10px;border-radius:8px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;">
          <b>STATUS: WASPADA (Radius Pantau ${radiusLabel})</b><br>
          Terdeteksi <b>${hotspotsWithin1500m.length} titik api</b> (≤ 5 titik) pada jarak > 30 m s.d. 1,5 km.<br>
          Jarak titik api terdekat: <b>${nearestFireDist}</b> • Sumber air di lingkaran slider: <b>${waterInsideSlider.length} titik</b>.
        </div>
      `;
    } else {
      resultEl.innerHTML = `
        <div style="padding:10px;border-radius:8px;background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;">
          <b>STATUS: BAHAYA / SIAGA EVAKUASI (Radius Pantau ${radiusLabel})</b><br>
          Ditemukan <b>${hotspotsWithin1500m.length} titik api</b> dalam zona < 1,5 km (terdekat <b>${nearestFireDist}</b>)!<br>
          Sumber air di lingkaran slider: <b>${waterInsideSlider.length} titik</b>.
        </div>
      `;
    }
  }

  const radiusSliderEl = document.getElementById("radius-slider");
  const radiusValueLabelEl = document.getElementById("radius-value-label");

  radiusSliderEl?.addEventListener("input", () => {
    const val = Number(radiusSliderEl.value);
    if (radiusValueLabelEl) {
      radiusValueLabelEl.textContent = formatRadiusText(val);
    }
    if (safetyRadiusCircle) {
      safetyRadiusCircle.setRadius(val);
    }
  });

  radiusSliderEl?.addEventListener("change", () => {
    if (safetyRadiusCircle) {
      evaluateSafetyRadius();
    }
  });

  document
    .getElementById("btn-check-radius")
    ?.addEventListener("click", evaluateSafetyRadius);

  document.getElementById("btn-clear-radius")?.addEventListener("click", () => {
    if (safetyRadiusCircle) {
      map.removeLayer(safetyRadiusCircle);
      safetyRadiusCircle = null;
    }
    document.getElementById("radius-check-result").innerHTML = "";
  });
});

