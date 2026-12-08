export function createLayerRegistry(map) {
  const groups = {
    hotspot: L.markerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 45,
    }),
    sungai: L.layerGroup(),
    kanal: L.layerGroup(),
    embung: L.layerGroup(),
    danau: L.layerGroup(),
    sumur_bor: L.layerGroup(),
    pos_damkar: L.layerGroup(),
    laporan_baru: L.layerGroup(),
    route_line: L.layerGroup().addTo(map),
  };

  const visibilityState = {
    hotspot: false,
    sungai: false,
    kanal: false,
    embung: false,
    danau: false,
    sumur_bor: false,
    pos_damkar: false,
    laporan_baru: false,
  };

  function setLayerVisible(key, isVisible) {
    if (!(key in groups)) return;
    visibilityState[key] = isVisible;
    if (isVisible) {
      if (!map.hasLayer(groups[key])) map.addLayer(groups[key]);
    } else {
      if (map.hasLayer(groups[key])) map.removeLayer(groups[key]);
    }
  }

  function createEmojiPin(emoji, bgColor, size = 30) {
    return L.divIcon({
      className: "",
      html: `<div class="map-emoji-pin" style="
        width:${size}px;
        height:${size}px;
        background:${bgColor};
        font-size:${Math.round(size * 0.54)}px;
      ">${emoji}</div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -size / 2],
    });
  }

  function renderHotspots(hotspots, onSelectTarget) {
    groups.hotspot.clearLayers();
    hotspots.forEach((pt) => {
      const isReport = Boolean(pt.isVerifiedReport);
      const isHigh = isReport || pt.frp > 50;
      const marker = L.marker([pt.lat, pt.lng], {
        icon: createEmojiPin("🔥", isReport ? "#dc2626" : isHigh ? "#b91c1c" : "#ea580c", isHigh ? 32 : 28),
      });

      if (isReport) {
        marker.bindPopup(`
          <b>🔥 Titik Kebakaran Terverifikasi (${pt.id})</b><br>
          Sumber Laporan: <b>${pt.sourceRole}</b> (${pt.reporterName})<br>
          Koordinat: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}<br>
          Status: <b style="color:#dc2626;">Aktif / Terverifikasi Petugas</b>
        `);
      } else {
        marker.bindPopup(`
          <b>🔥 Titik Panas Satelit (${pt.id})</b><br>
          Koordinat: ${pt.lat}, ${pt.lng}<br>
          Intensitas FRP: <b>${pt.frp} MW</b><br>
          Waktu: ${pt.date} (${pt.time} UTC)
        `);
      }

      marker.on("click", () => {
        if (onSelectTarget) {
          onSelectTarget({
            name: isReport
              ? `Titik Kebakaran ${pt.id} (${pt.reporterName})`
              : `Titik Api ${pt.id} (${pt.frp} MW)`,
            lat: pt.lat,
            lng: pt.lng,
          });
        }
      });
      groups.hotspot.addLayer(marker);
    });
  }

  function renderInfrastructure(items, onSelectTarget) {
    ["sungai", "kanal", "embung", "danau", "sumur_bor", "pos_damkar"].forEach(
      (k) => {
        groups[k].clearLayers();
      },
    );

    const styleMap = {
      sungai: { color: "#0284c7", emoji: "🌊" },
      danau: { color: "#1d4ed8", emoji: "🏞️" },
      kanal: { color: "#0ea5e9", emoji: "🛶" },
      embung: { color: "#2563eb", emoji: "💧" },
      sumur_bor: { color: "#0891b2", emoji: "⛲" },
      pos_damkar: { color: "#dc2626", emoji: "🚒" },
    };

    items.forEach((item) => {
      const targetGroup = groups[item.category];
      if (!targetGroup) return;

      const visual = styleMap[item.category] || { color: "#0284c7", emoji: "💧" };
      const marker = L.marker([item.lat, item.lng], {
        icon: createEmojiPin(
          visual.emoji,
          visual.color,
          item.category === "pos_damkar" ? 32 : 28,
        ),
      });

      marker.bindPopup(`
        <b>${visual.emoji} ${item.name}</b><br>
        Kategori: ${item.typeLabel}<br>
        Jarak dari Pusat Analisis: <b>${item.distanceKm} km</b>
      `);
      marker.on("click", () => {
        if (onSelectTarget) {
          onSelectTarget({
            name: `${item.typeLabel}: ${item.name}`,
            lat: item.lat,
            lng: item.lng,
          });
        }
      });
      targetGroup.addLayer(marker);
    });
  }

  function renderNewReports(reports, onSelectReport) {
    groups.laporan_baru.clearLayers();
    reports
      .filter((r) => r.status === "BARU" || r.status === "TERVERIFIKASI")
      .forEach((rpt) => {
        const pulseIcon = L.divIcon({
          className: "",
          html: '<div class="pulse-marker"></div>',
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        });

        const statusLabel =
          rpt.status === "BARU"
            ? "Menunggu Verifikasi Petugas"
            : "Terverifikasi (Aktif di Peta Publik)";

        const marker = L.marker([rpt.lat, rpt.lng], { icon: pulseIcon });
        marker.bindPopup(`
          <b style="color:#dc2626;">LAPORAN AKTIF (${rpt.id})</b><br>
          Pelapor: ${rpt.reporterName} (${rpt.sourceRole})<br>
          Koordinat: ${rpt.lat.toFixed(5)}, ${rpt.lng.toFixed(5)}<br>
          Status: <b>${statusLabel}</b>
        `);
        marker.on("click", () => {
          if (onSelectReport) onSelectReport(rpt);
        });
        groups.laporan_baru.addLayer(marker);
      });
  }

  let lastRenderedRoutes = [];

  function drawRoute(routesList, selectedIndex = null, onSelectRoute = null) {
    if (Array.isArray(routesList)) {
      lastRenderedRoutes = routesList;
    }

    groups.route_line.clearLayers();
    if (!Array.isArray(lastRenderedRoutes) || lastRenderedRoutes.length === 0)
      return;

    const palette = ["#16a34a", "#2563eb", "#9333ea"]; // Hijau (1), Biru (2), Ungu (3)

    // Jika user memilih 1 rute spesifik, saring hanya rute tersebut; jika null, tampilkan semua
    const routesToDraw = selectedIndex
      ? lastRenderedRoutes.filter((r) => r.index === selectedIndex)
      : lastRenderedRoutes;

    [...routesToDraw].reverse().forEach((r) => {
      if (!r.coordinates || r.coordinates.length < 2) return;
      const idx = r.index;
      const strokeColor = palette[idx - 1] || "#2563eb";
      const isSingleFocus = selectedIndex !== null;

      const styleByRank = {
        1: { weight: 5, opacity: 0.98, dashArray: null, dashOffset: "0" },
        2: {
          weight: isSingleFocus ? 6 : 7,
          opacity: 0.9,
          dashArray: isSingleFocus ? null : "10, 10",
          dashOffset: "0",
        },
        3: {
          weight: isSingleFocus ? 6 : 10,
          opacity: 0.85,
          dashArray: isSingleFocus ? null : "10, 10",
          dashOffset: "10",
        },
      };

      const style = styleByRank[idx] || styleByRank[1];

      const poly = L.polyline(r.coordinates, {
        color: strokeColor,
        weight: style.weight,
        opacity: style.opacity,
        dashArray: style.dashArray,
        dashOffset: style.dashOffset,
      }).addTo(groups.route_line);

      poly.bindPopup(
        `<b>${r.label}</b><br>Jarak: <b>${r.distanceKm} km</b> (~${r.durationMin} menit)<br>` +
          `<small>${isSingleFocus ? "Sedang fokus pada jalur ini" : "Klik jalur ini untuk fokus 1 rute saja"}</small>`,
      );

      // Klik garis di peta untuk langsung fokus ke 1 jalur ini saja
      poly.on("click", () => {
        if (!isSingleFocus) {
          drawRoute(lastRenderedRoutes, idx, onSelectRoute);
          if (onSelectRoute) onSelectRoute(idx);
        }
      });

      const midPoint = r.coordinates[Math.floor(r.coordinates.length / 2)];
      if (midPoint) {
        const midMarker = L.circleMarker(midPoint, {
          radius: 7,
          fillColor: strokeColor,
          color: "#ffffff",
          weight: 2,
          fillOpacity: 1,
        })
          .addTo(groups.route_line)
          .bindTooltip(`Rute ${idx} (${r.distanceKm} km)`, {
            permanent: true,
            direction: "top",
            offset: [0, -6],
          });

        // Klik bulatan/label tengah di peta juga langsung memfokuskan 1 jalur ini
        midMarker.on("click", () => {
          if (!isSingleFocus) {
            drawRoute(lastRenderedRoutes, idx, onSelectRoute);
            if (onSelectRoute) onSelectRoute(idx);
          }
        });
      }

      if (isSingleFocus || idx === 1) {
        poly.openPopup();
      }
    });
  }

  return {
    groups,
    visibilityState,
    setLayerVisible,
    renderHotspots,
    renderInfrastructure,
    renderNewReports,
    drawRoute,
  };
}
