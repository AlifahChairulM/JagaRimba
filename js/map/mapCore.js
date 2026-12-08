import { APP_CONFIG } from '../config.js';

export function initBaseMap(containerId = 'map') {
  const streetLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors'
  });

  const satelliteLayer = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      maxZoom: 19,
      attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics'
    }
  );

  const map = L.map(containerId, {
    center: APP_CONFIG.DEFAULT_CENTER,
    zoom: APP_CONFIG.DEFAULT_ZOOM,
    layers: [streetLayer],
    doubleClickZoom: false // Dipakai untuk kalibrasi cepat posisi pengguna jika GPS laptop meleset
  });

  let activeBase = 'street';
  function setBasemap(mode) {
    if (mode === activeBase) return;
    if (mode === 'satellite') {
      map.removeLayer(streetLayer);
      map.addLayer(satelliteLayer);
    } else {
      map.removeLayer(satelliteLayer);
      map.addLayer(streetLayer);
    }
    activeBase = mode;
  }

  return { map, setBasemap };
}

export function startRealtimeGps(map, { label = 'Lokasi Anda', color = '#16a34a', onUpdate }) {
  let userMarker = null;
  let accuracyCircle = null;
  let bestAccuracy = Infinity;
  let isManuallyPinned = false;

  const setUserLocation = (lat, lng, accuracy = 50, isFallback = false, customMsg = null) => {
    const popupHtml =
      `<b>${label}</b><br>` +
      `Lat: ${lat.toFixed(6)}<br>` +
      `Lng: ${lng.toFixed(6)}<br>` +
      `<small>${customMsg || `Akurasi ±${Math.round(accuracy)} m`} (Geser pin / klik ganda peta untuk kalibrasi)</small>`;

    if (!userMarker) {
      const customPinIcon = L.divIcon({
        className: '',
        html: `<div style="
          width: 18px;
          height: 18px;
          background: ${color};
          border: 3px solid #ffffff;
          border-radius: 50%;
          box-shadow: 0 0 8px rgba(0,0,0,0.45);
          cursor: grab;
        "></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9]
      });

      userMarker = L.marker([lat, lng], {
        icon: customPinIcon,
        draggable: true,
        zIndexOffset: 1000
      })
        .addTo(map)
        .bindPopup(popupHtml);

      userMarker.on('dragend', () => {
        const pos = userMarker.getLatLng();
        isManuallyPinned = true;
        setUserLocation(pos.lat, pos.lng, 10, false, 'Posisi dikalibrasi manual');
      });

      accuracyCircle = L.circle([lat, lng], {
        radius: accuracy,
        color,
        weight: 1,
        fillOpacity: 0.12
      }).addTo(map);
    } else {
      userMarker.setLatLng([lat, lng]).setPopupContent(popupHtml);
      accuracyCircle.setLatLng([lat, lng]).setRadius(accuracy);
    }

    if (onUpdate) {
      onUpdate({ lat, lng, accuracy, isFallback }, customMsg);
    }
  };

  // Klik ganda (double-click) di mana saja pada peta untuk memindahkan pin lokasimu secara presisi
  map.on('dblclick', (e) => {
    isManuallyPinned = true;
    setUserLocation(e.latlng.lat, e.latlng.lng, 10, false, 'Posisi dikalibrasi manual (Klik Ganda)');
  });

  if (!('geolocation' in navigator)) {
    setUserLocation(-7.7634, 110.4092, 100, true, 'Browser tidak mendukung Geolocation (Klik ganda peta untuk set posisi)');
    return { setUserLocation };
  }

  const handlePositionSuccess = (pos) => {
    if (isManuallyPinned) return;
    const { latitude, longitude, accuracy } = pos.coords;

    // Abaikan pembacaan IP kasar (> 2.000 m) jika sebelumnya sudah dapat kunci Wi-Fi/GPS yang lebih presisi
    if (accuracy > 2000 && bestAccuracy < 1000) return;
    if (accuracy < bestAccuracy) bestAccuracy = accuracy;

    const note =
      accuracy > 1000
        ? `Perkiraan Wi-Fi/ISP (±${Math.round(accuracy)} m) — Aktifkan Location Services Windows atau klik ganda peta`
        : null;

    setUserLocation(latitude, longitude, accuracy, accuracy > 1000, note);
  };

  // Tahap 1: Panggil pembacaan cepat (Wi-Fi / Location Service Windows)
  navigator.geolocation.getCurrentPosition(
    handlePositionSuccess,
    () => {},
    { enableHighAccuracy: false, maximumAge: 0, timeout: 5000 }
  );

  // Tahap 2: Pantau terus-menerus dengan akurasi tinggi (real-time)
  navigator.geolocation.watchPosition(
    handlePositionSuccess,
    (err) => {
      if (userMarker || isManuallyPinned) return;
      let msg = 'Aktifkan Location Services di Windows & izinkan lokasi di browser (atau klik ganda peta).';
      if (err.code === 1) {
        msg = 'Izin lokasi ditolak browser. Klik ikon gembok di kiri URL -> Izinkan Location.';
      }
      setUserLocation(-7.7634, 110.4092, 200, true, msg);
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
  );

  return { setUserLocation };
}