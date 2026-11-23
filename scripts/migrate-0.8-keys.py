"""One-time migration to 0.8: add keys to product terms, derived from each term's own content."""
import json, re, glob
def slug(s): return re.sub(r'-+','-',re.sub(r'[^a-z0-9]+','-',s.lower())).strip('-')[:48].strip('-') or 'term'
def first_field(when):
    if 'field' in when: return when['field'].replace('attr:','')
    for c in when.get('conditions',[]):
        f=first_field(c)
        if f: return f
    return None
def key_for(list_name, item):
    if list_name in ('rules','feeWaivers','requirements'):
        base = item.get('note') or f"{first_field(item['when']) or 'rule'}-{item.get('effect','')}"
        base = base.split(':')[0].split('(')[0] if item.get('note') else base
    elif list_name=='earn': base=item['category']
    elif list_name=='coverages': base=item['kind']
    elif list_name=='bonuses': base=f"bonus-{item['amountCents']//100}"
    elif list_name=='fees': base=item['type']
    else: base='term'
    words=slug(base).split('-')[:6]
    return '-'.join(words)
def keyed(list_name, items):
    used=set()
    for it in items:
        if not isinstance(it,dict) or 'key' in it: continue
        k=key_for(list_name,it); base=k; n=2
        while k in used: k=f"{base}-{n}"; n+=1
        used.add(k); it['key']=k
def walk(o, product_level=False):
    if isinstance(o,list):
        for x in o: walk(x)
        return
    if not isinstance(o,dict): return
    for name in ('rules','feeWaivers','requirements','bonuses','coverages','earn'):
        if isinstance(o.get(name),list): keyed(name,o[name])
    if product_level and isinstance(o.get('fees'),list): keyed('fees',o['fees'])
    for k,v in o.items(): walk(v)
PRODUCT_FILES=('financing-product','deposit-product','insurance-product','regulatory','orders','ratings')
for f in glob.glob('conformance/*.json'):
    d=json.load(open(f)); name=f.split('/')[-1][:-5]
    def recs(d):
        if isinstance(d,dict) and ('valid' in d or 'invalid' in d):
            for grp in ('valid','invalid'):
                for c in d.get(grp,[]): yield c['record']
        elif isinstance(d,list):
            for c in d:
                for k in ('record','order','instrument','rating'):
                    if k in c: yield c[k]
    for r in recs(d): walk(r, product_level=name in PRODUCT_FILES)
    json.dump(d,open(f,'w'),indent=2 if name!='household' else 1,ensure_ascii=False)
print("keys added")
