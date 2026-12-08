import json
import pandas as pd

df_aug = pd.read_csv('data/fire_archive_J1V-C2_861372.csv')
df_sep = pd.read_csv('data/fire_nrt_J1V-C2_861372.csv')

nasa = pd.concat([
    df_aug[df_aug['confidence'] == 'h'],
    df_sep[df_sep['confidence'] == 'h']
], ignore_index=True)

nasa_records = []
for idx, row in nasa.iterrows():
    nasa_records.append({
        "id": f"nasa-{idx + 1:05d}",
        "lat": round(float(row['latitude']), 5),
        "lng": round(float(row['longitude']), 5),
        "frp": round(float(row['frp']), 2),
        "date": str(row['acq_date']),
        "time": f"{int(row['acq_time']):04d}",
        "dn": str(row['daynight'])
    })

with open('data/nasa_hotspots.json', 'w', encoding='utf-8') as f:
    json.dump(nasa_records, f, separators=(',', ':'))

df_spg = pd.read_csv('data/sebaran-hotspot-_1_.csv')
spg_records = [
    {
        "province": str(row['Provinsi']).strip(),
        "regency": str(row['Kab Kota']).strip(),
        "counter": int(row['Counter'])
    }
    for _, row in df_spg.iterrows()
]

with open('data/sipongi_rekap.json', 'w', encoding='utf-8') as f:
    json.dump(spg_records, f, ensure_ascii=False, indent=2)

print(f"Selesai! {len(nasa_records)} titik NASA & {len(spg_records)} kab/kota SiPongi diekspor.")