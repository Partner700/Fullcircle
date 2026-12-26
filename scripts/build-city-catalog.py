"""Build same-origin per-country city lists from GeoNames cities5000.
Data: https://www.geonames.org/ (CC BY 4.0). No user location is transmitted.
Run once to refresh the committed catalogue: python3 scripts/build-city-catalog.py.
"""
import json, pathlib, urllib.request, zipfile, io, collections
root=pathlib.Path(__file__).resolve().parents[1]/'public'/'city-catalog'
root.mkdir(parents=True,exist_ok=True)
url='https://download.geonames.org/export/dump/cities5000.zip'
with urllib.request.urlopen(url,timeout=60) as response:
    data=response.read(30_000_000)
groups=collections.defaultdict(dict)
with zipfile.ZipFile(io.BytesIO(data)) as archive:
    for line in archive.read('cities5000.txt').decode('utf-8').splitlines():
        a=line.split('\t')
        if len(a)<19 or a[6]!='P': continue
        city,country=a[1],a[8]
        if not city or len(country)!=2: continue
        key=city.casefold()
        value=[city,round(float(a[4]),4),round(float(a[5]),4),int(a[14] or 0)]
        if key not in groups[country] or groups[country][key][3]<value[3]: groups[country][key]=value
assert len(groups)>190 and len(groups['CM'])>30, 'Incomplete catalog'
for country, rows in groups.items():
    (root/f'{country}.json').write_text(json.dumps([row[:3] for row in sorted(rows.values(),key=lambda r:r[0].casefold())],ensure_ascii=False,separators=(',',':'))+'\n')
(root/'ATTRIBUTION.txt').write_text('GeoNames geographical data: https://www.geonames.org/ — Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/). Converted to country-indexed city names and rounded coordinates.\n')
print(f'Generated {len(groups)} country catalogues')
