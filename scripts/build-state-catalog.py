"""Generate state catalogue and SQL seed from Debian iso-codes (LGPL-2.1+)."""
import json, pathlib, collections, unicodedata
root=pathlib.Path(__file__).resolve().parents[1]
source=pathlib.Path('/usr/share/iso-codes/json')
states=json.loads((source/'iso_3166-2.json').read_text())['3166-2']
countries=json.loads((source/'iso_3166-1.json').read_text())['3166-1']
groups=collections.defaultdict(list)
def norm(x):return ''.join(c for c in unicodedata.normalize('NFD',x.lower()) if not unicodedata.combining(c))
for row in states:
    if not row.get('parent'):
        groups[row['code'][:2]].append([row['code'],row['name'],row['type']])
for c in countries:
    key=c['alpha_2']
    if not groups[key]:groups[key]=[[key+'-ALL','Entire territory','Territory']]
for country,rows in groups.items():
    counts=collections.Counter(norm(r[1]) for r in rows)
    for row in rows:
        if counts[norm(row[1])]>1:row[1]+=' ('+row[2]+' '+row[0].split('-')[1]+')'
    rows.sort(key=lambda r:r[1].casefold())
out=root/'src/lib/stateCatalog.json'
out.write_text(json.dumps(dict(sorted(groups.items())),ensure_ascii=False,separators=(',',':'))+'\n')
def q(s):return "'"+s.replace("'","''")+"'"
seed='-- Generated from iso-codes ISO 3166-2, first level (LGPL-2.1+).\nINSERT INTO private.fc_regions(country_code,city,city_key,state_code) VALUES\n'+',\n'.join('('+','.join(map(q,[cc,name,code.lower(),code]))+')' for cc,rows in sorted(groups.items()) for code,name,typ in rows)+'\nON CONFLICT (state_code) DO NOTHING;\n'
(root/'scripts/state-catalog-seed.sql').write_text(seed)
print(len(groups),sum(map(len,groups.values())))
