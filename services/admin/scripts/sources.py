"""Read all source bytes. Keep a reproducible inventory without executing prototype JS."""
from pathlib import Path
from html.parser import HTMLParser
from hashlib import sha256
from zipfile import ZipFile
import json, re, sys

docs=Path('docs/admin')
def save(path,obj):
    text=json.dumps(obj,ensure_ascii=False,indent=2)+'\n'
    dest=Path(path)
    if '--check' in sys.argv:
        assert dest.read_text()==text, f'{path} stale'
    else:
        dest.write_text(text)
def table(name):
    return [[c.strip().strip('`') for c in l.split('|')[1:-1]] for l in (docs/(name+'.md')).read_text().splitlines() if l.startswith('|') and '`ADMIN-' in l]
class Scan(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags={}
        self.sections=[]
        self.collect=None
        self.links=set()
        self.fields=[]
        self.overlays=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        self.tags[tag]=self.tags.get(tag,0)+1
        if tag in ('h1','h2','h3','button','th','label','option','title'):
            self.collect=[tag,'']
        if tag in ('input','textarea','select'):
            self.fields.append([tag,a.get('id'),a.get('placeholder'),a.get('type')])
        if a.get('href'): self.links.add(a['href'])
        if re.search('drawer|modal|dialog|filter|status|panel',a.get('id') or '',re.I): self.overlays.append(a['id'])
    def handle_data(self,d):
        if self.collect: self.collect[1]+=d
    def handle_endtag(self,tag):
        if self.collect and self.collect[0]==tag:
            text=' '.join(self.collect[1].split())
            if text:self.sections.append([tag,text])
            self.collect=None

zipfile=next(Path('design-source').glob('*.zip'))
z=ZipFile(zipfile)
files={n.split('/',1)[1]:z.read(n) for n in z.namelist() if not n.endswith('/')}
assert len(files)==70 and sum(k.endswith('png') for k in files)==5
assert {v for k,v in files.items() if k.endswith('.md')}=={p.read_bytes() for p in docs.glob('SOURCE_*.md')}
html={k for k in files if k.endswith('.html')}
inventory={'zip':sha256(zipfile.read_bytes()).hexdigest(),'files':{k:sha256(v).hexdigest() for k,v in files.items()},'pages':{}}
routes=[]
names={r[1]:r for r in table('SOURCE_ADMIN_71')}
rules={r[0]:r for r in table('SOURCE_ADMIN_TURBOREPO')}
roles=dict(zip('SA PA OP CS FA DO PR RO'.split(),'super_admin product_admin operations support finance_auditor devops privacy_auditor readonly_auditor'.split()))
for pid,path,source,_ in table('ADMIN_ROUTE_REGISTRY'):
    _,_,title,p,interaction=names[pid]
    _,p2,group,permission,allowed,_=rules[pid]
    assert p==p2==path
    public='-AUTH-' in pid
    if source in html:
        scan=Scan()
        text=files[source].decode()
        scan.feed(text)
        scan.close()
        inventory['pages'][pid]=dict(elements=scan.tags,labels=scan.sections,inputs=scan.fields,panels=scan.overlays,links=sorted(scan.links),scripts={t:text.count(t) for t in ['addEventListener','innerHTML','localStorage','fetch(','XMLHttpRequest']})
    else:
        assert public or '-SYS-' in pid
        source=None
    routeRoles=list(roles) if '8 角色' in allowed else re.findall(r'\b[A-Z]{2}\b',allowed)
    routes.append(dict(id=pid,path=path,title=title,group=group.replace('财务对账','财务与对账'),permission=None if public else permission.split('`')[0],roles=['role_'+roles[r] for r in routeRoles],stepUp=pid in ['ADMIN-FIN-006','ADMIN-APP-006','ADMIN-SYS-004','ADMIN-SYS-009'],source=source,interaction=interaction))
assert len(routes)==len(names)==len(rules)==len(set(r['path'] for r in routes))==71
assert len(html)==len(inventory['pages'])==57 and html==set(r['source'] for r in routes if r['source'])
assert all(r['roles'] or r['id'].startswith('ADMIN-AUTH-') for r in routes)
save('docs/admin/source-inventory.json',inventory)
save('packages/admin-permissions/src/routes.json',routes)
tokens=re.findall(r'^  ([\w-]+): "(#[A-F0-9]+)"', (docs/'SOURCE_ADMIN_DESIGN_SYSTEM.md').read_text(),re.M)
save('packages/design-tokens/src/colors.json',dict(tokens))
print('ZIP',inventory['zip'],'57 HTML, 8 matched specs, 5 PNG, 71 unique routes, 14 source gaps,',len(tokens),'colors')
