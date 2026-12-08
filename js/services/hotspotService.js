let cachedHotspots = null;
let cachedSipongi = null;

export async function loadAllDatasets() {
  if (!cachedHotspots || !cachedSipongi) {
    const [resNasa, resSipongi] = await Promise.all([
      fetch('data/nasa_hotspots.json'),
      fetch('data/sipongi_rekap.json')
    ]);
    cachedHotspots = await resNasa.json();
    cachedSipongi = await resSipongi.json();
  }
  return { hotspots: cachedHotspots, sipongi: cachedSipongi };
}

export function getProvinces(sipongiList) {
  return [...new Set(sipongiList.map((item) => item.province))].sort();
}

export function getRegenciesByProvince(sipongiList, province) {
  return sipongiList
    .filter((item) => item.province === province)
    .sort((a, b) => b.counter - a.counter);
}