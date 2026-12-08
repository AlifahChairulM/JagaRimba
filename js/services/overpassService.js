import { APP_CONFIG } from '../config.js';
import { calculateHaversineKm } from './routingService.js';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

function classifyWaterAndFireFeature(tags = {}) {
  if (tags.amenity === 'fire_station') {
    return { category: 'pos_damkar', label: 'Pos Pemadam Kebakaran' };
  }
  if (tags.man_made === 'water_well' || tags.man_made === 'borehole') {
    return { category: 'sumur_bor', label: 'Sumur Bor' };
  }
  if (tags.waterway === 'river') {
    return { category: 'sungai', label: 'Sungai' };
  }
  if (tags.waterway === 'canal') {
    return { category: 'kanal', label: 'Kanal' };
  }
  if (tags.water === 'reservoir' || tags.landuse === 'reservoir') {
    return { category: 'embung', label: 'Embung / Waduk' };
  }
  if (tags.water === 'lake' || tags.water === 'pond' || tags.natural === 'water') {
    return { category: 'danau', label: 'Danau' };
  }
  return null;
}

export async function fetchEmergencyInfrastructure(
  lat,
  lng,
  radius = 15000 // 15 km agar kueri Overpass selesai dalam 1-2 detik tanpa timeout
) {
  const overpassQuery = `
    [out:json][timeout:15];
    (
      way["waterway"="river"](around:${radius},${lat},${lng});
      way["waterway"="canal"](around:${radius},${lat},${lng});
      way["water"~"^(lake|pond|reservoir)$"](around:${radius},${lat},${lng});
      way["landuse"="reservoir"](around:${radius},${lat},${lng});
      node["man_made"~"^(water_well|borehole)$"](around:${radius},${lat},${lng});
      nwr["amenity"="fire_station"](around:${radius},${lat},${lng});
    );
    out center 200;
  `;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(overpassQuery)}`
      });

      if (!response.ok) {
        console.warn(`Overpass HTTP ${response.status} dari ${endpoint}`);
        continue;
      }

      const json = await response.json();
      const rawElements = Array.isArray(json.elements) ? json.elements : [];
      const seenIds = new Set();
      const parsedItems = [];

      for (const el of rawElements) {
        const uniqueKey = `${el.type}-${el.id}`;
        if (seenIds.has(uniqueKey)) continue;
        seenIds.add(uniqueKey);

        const itemLat = el.lat ?? el.center?.lat;
        const itemLng = el.lon ?? el.center?.lon;
        if (typeof itemLat !== 'number' || typeof itemLng !== 'number') continue;

        const tags = el.tags || {};
        const classified = classifyWaterAndFireFeature(tags);
        if (!classified) continue;

        parsedItems.push({
          id: uniqueKey,
          category: classified.category,
          typeLabel: classified.label,
          name: tags.name ? tags.name.trim() : `${classified.label} (Tanpa Nama)`,
          lat: Number(itemLat.toFixed(6)),
          lng: Number(itemLng.toFixed(6)),
          distanceKm: Number(calculateHaversineKm(lat, lng, itemLat, itemLng).toFixed(2))
        });
      }

      console.log(`Overpass sukses (${endpoint}):`, parsedItems.length, 'titik ditemukan');
      parsedItems.sort((a, b) => a.distanceKm - b.distanceKm);
      return parsedItems;
    } catch (error) {
      console.error(`Gagal fetch dari ${endpoint}:`, error);
    }
  }

  return [];
}