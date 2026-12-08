export function calculateHaversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

async function fetchSingleOsrmPath(coordsString) {
  const url = `https://router.project-osrm.org/route/v1/driving/${coordsString}?overview=full&geometries=geojson&alternatives=3`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const json = await res.json();
  return Array.isArray(json.routes) ? json.routes : [];
}

function isDistinctRoute(candidateCoords, existingRoutes) {
  if (!candidateCoords || candidateCoords.length < 2) return false;
  const midCand = candidateCoords[Math.floor(candidateCoords.length / 2)];
  return !existingRoutes.some((r) => {
    const midExist = r.coordinates[Math.floor(r.coordinates.length / 2)];
    const diffKm = calculateHaversineKm(
      midCand[0],
      midCand[1],
      midExist[0],
      midExist[1],
    );
    return diffKm < 0.25; // Dianggap sama jika titik tengah jalan berjarak < 250 meter
  });
}

export async function computeRoute(fromLat, fromLng, toLat, toLng) {
  const directKm = Number(
    calculateHaversineKm(fromLat, fromLng, toLat, toLng).toFixed(2),
  );
  const collectedRoutes = [];

  try {
    // 1. Tarik rute utama + alternatif langsung dari OSRM
    const baseRoutes = await fetchSingleOsrmPath(
      `${fromLng},${fromLat};${toLng},${toLat}`,
    );
    for (const rt of baseRoutes) {
      const coords = rt.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
      if (isDistinctRoute(coords, collectedRoutes)) {
        collectedRoutes.push({
          distanceKm: Number((rt.distance / 1000).toFixed(2)),
          durationMin: Math.round(rt.duration / 60),
          mode: "Jalur Darat (OSRM)",
          coordinates: coords,
        });
      }
    }

    // 2. Jika OSRM hanya memberi < 3 jalur, bangkitkan jalur alternatif melalui titik simpang sisi kiri/kanan poros
    if (collectedRoutes.length > 0 && collectedRoutes.length < 3) {
      const midLat = (fromLat + toLat) / 2;
      const midLng = (fromLng + toLng) / 2;
      const dLat = toLat - fromLat;
      const dLng = toLng - fromLng;

      // Geser titik tengah tegak lurus ±18% dari jarak asal-tujuan untuk mencari ruas jalan lain
      const offsets = [
        { lat: midLat - dLng * 0.18, lng: midLng + dLat * 0.18 },
        { lat: midLat + dLng * 0.18, lng: midLng - dLat * 0.18 },
      ];

      for (const wp of offsets) {
        if (collectedRoutes.length >= 3) break;
        const altRoutes = await fetchSingleOsrmPath(
          `${fromLng},${fromLat};${wp.lng.toFixed(5)},${wp.lat.toFixed(5)};${toLng},${toLat}`,
        );
        if (altRoutes.length > 0) {
          const bestAlt = altRoutes[0];
          const coords = bestAlt.geometry.coordinates.map(([lng, lat]) => [
            lat,
            lng,
          ]);
          if (isDistinctRoute(coords, collectedRoutes)) {
            collectedRoutes.push({
              distanceKm: Number((bestAlt.distance / 1000).toFixed(2)),
              durationMin: Math.round(bestAlt.duration / 60),
              mode: "Jalur Alternatif (OSRM)",
              coordinates: coords,
            });
          }
        }
      }
    }
  } catch (e) {
    console.warn("OSRM tidak menjangkau titik hutan, memakai vektor taktis.");
  }

  // Fallback jika area hutan murni tanpa jaringan jalan OSM
  if (collectedRoutes.length === 0) {
    return [
      {
        index: 1,
        label: "Vektor Taktis Lurus (Off-Road)",
        mode: "Vektor Taktis Lurus (Off-Road)",
        distanceKm: directKm,
        durationMin: Math.round((directKm / 30) * 60),
        coordinates: [
          [fromLat, fromLng],
          [toLat, toLng],
        ],
      },
    ];
  }

  // Urutkan dari jarak paling pendek (Rekomendasi 1 = Terdekat)
  return collectedRoutes
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 3)
    .map((r, idx) => ({
      ...r,
      index: idx + 1,
      label:
        idx === 0
          ? "Rekomendasi 1 (Terdekat)"
          : `Rekomendasi ${idx + 1} (Alternatif)`,
    }));
}
