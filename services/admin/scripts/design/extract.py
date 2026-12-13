"""Rebuild reviewed presentation metadata without executing prototype scripts."""
import argparse
import ast
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'apps/admin/src/design'
PREFIX = 'stitch_cundangqi_admin_console/'
SOURCE = ROOT / 'design-source/stitch_cundangqi_admin_console.zip'
KPI_PAGES = {'dash-001','dash-002','dash-003','user-001','user-005','user-007',
             'user-008','user-009','user-010','fin-001','ag-001','ag-010',
             'data-001','data-002','data-003','data-004','data-005'}
DETAIL = {'user-002': '用户详情', 'biz-002': '档期详情', 'app-002': '应用详情'}
TITLES = {**DETAIL, 'dash-001': '欢迎回来', 'fin-005': '月度快速对账'}
TABLE = {'dash-001': '最新注册用户', 'user-003': '身份冲突与账号合并审核队列',
         'ag-001': '外部 AI 平台适配状态矩阵', 'ag-010': '高频调用 Tool TOP 5'}
DESCRIPTIONS = {
    'user-011': '用户敏感操作与审批留痕，支持 Before / After 脱敏 JSON 对比与关联工单追溯。',
    'data-005': '按币种分列 · 严格区分「合作报价总额」「待收款业务余额」与「实际已入账净额」，报价绝不等同于实收。',
}
# These keys must match the server's metric definition. Never reuse the demo value.
METRIC_KEYS = {
    'dash-001': ['用户总数','今日新增','DAU','MAU','今日新增档期','待处理商务跟进','待收款业务余额','待处理工单'],
    'fin-001': ['合作总报价','应收金额','实际到账','待收款','已确认差额调整','总支出','净现金流'],
}


class Node:
    def __init__(self, tag, attrs):
        self.tag = tag
        self.attrs = dict(attrs)
        self.children = []

    @property
    def text(self):
        return ' '.join(x.text if isinstance(x, Node) else x for x in self.children).strip()

    @property
    def cls(self):
        return self.attrs.get('class', '')

    @property
    def tags(self):
        return [c for c in self.children if isinstance(c, Node)]

    def all(self, tag):
        for child in self.tags:
            if child.tag == tag:
                yield child
            yield from child.all(tag)

    def first(self, tag):
        return next(self.all(tag), Node('', []))


class Document(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.root = Node('doc', [])
        self.stack = [self.root]
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in 'input br img link meta hr wbr col area source track embed base param'.split():
            self.stack.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self.stack)-1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        if data.strip():
            self.stack[-1].children.append(' '.join(data.split()))


def page_id(link):
    match = re.fullmatch(r'\.\./(admin-[a-z]+-\d{3})/[^/]+\.html', link)
    return match[1].upper().replace('-AGENT-', '-AG-') if match else ''


def kpi(card, key, index):
    head, value = card.tags[:2]
    icon = next((n for n in card.all('span') if 'material-symbols' in n.cls), None)
    title = head.tags[0] if head.tags else head
    if 'kpi-filter-card' in card.cls:
        value = head.tags[1]
    icon_wrap = ''
    if icon and key == 'dash-001':
        icon_wrap = head.tags[-1].cls
    elif icon and 'kpi-filter-card' in card.cls:
        icon_wrap = card.tags[-1].cls
    obj = dict(title=title.text, key=METRIC_KEYS[key][index] if key in METRIC_KEYS else title.text,
               shell=card.cls, titleClass=title.cls, valueClass=value.cls,
               icon=icon.text if icon else '', iconClass=icon.cls if icon else '', iconWrap=icon_wrap,
               to=page_id(card.attrs.get('href', '')), filter=card.tag == 'button')
    return obj


def describe(key, doc):
    main = doc.first('main')
    head = main.tags[0]
    top = doc.first('header')
    links = []
    for anchor in top.all('a'):
        icon, sep, label = anchor.text.partition(' ')
        if icon == 'AI':
            continue
        links.append(dict(icon=icon, label=label, to=page_id(anchor.attrs['href']), style=anchor.cls))

    title = TITLES.get(key, main.first('h1').text)
    description = DESCRIPTIONS.get(key, '' if key in DETAIL else head.first('p').text)
    grid = None
    if key in KPI_PAGES:
        grid = next(x for x in main.all('section') if x.cls.startswith('grid '))
    toolbar = next((n for n in main.all('div') if 'data-table-toolbar' in n.attrs), None)
    table = TABLE.get(key, toolbar.first('span').text if toolbar else title)
    if key == 'fin-005' or '…' in table:
        table = title
    if key.startswith('data-'):
        table = list(main.all('h2'))[-1].text.replace('（CNY）','')
    cols = [x.text for x in main.first('table').all('th') if x.text not in ('', '序号', '操作') and key not in DETAIL]
    cols = [x.replace(' (CNY)', '') for x in cols]
    return dict(title=title, description=description, main=main.cls,
                heading=head.cls if 'flex-wrap' in head.cls else '',
                columns=cols, tableTitle=table, links=links,
                inlineTheme=bool(top.tags[0].first('button').text),
                um='· UM-' in top.text,
                grid=grid.cls if grid else '', cards=[kpi(x,key,i) for i,x in enumerate(grid.tags)] if grid else [])


def dump(data):
    return json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + '\n'


def compile_design(archive):
    entries = [p for p in archive.namelist() if p.endswith('/code.html')]
    pages = {}
    icons = {}
    shared_css = set()
    configs = set()
    for path in sorted(entries):
        html = archive.read(path).decode()
        doc = Document(html).root
        ident = doc.first('title').text.split('｜')[0]
        assert re.fullmatch(r'ADMIN-[A-Z]+-\d{3}',ident) and ident not in pages, path
        pages[ident] = describe(ident[6:].lower(), doc)
        shared_css.add(re.findall(r'<style>(.*?)</style>', html, re.S)[1])
        configs.add(re.search(r'globalThis.tailwind.config = (\{.*?\n\});',html,re.S)[1])
        if ident == 'ADMIN-DASH-001':
            icons = {page_id(n.attrs['href']): n.first('span').text for n in doc.first('nav').all('a')}
    assert len(pages) == 57 and len(icons) == 61 and '' not in icons
    assert len(configs) == len(shared_css) == 1
    config = ast.literal_eval(re.sub(r'\b([a-zA-Z]+):', r'"\1":',configs.pop()))
    for family in config['theme']['extend']['fontFamily'].values():
        family[0] = family[0].strip('"') + ' Variable'
    assert all(p['title'] for p in pages.values())
    data = dump(pages)
    assert not re.search(r'陈致远|128,450|\b2026[-年]|USR-|WORM|\bhttps?:|\bonclick|innerHTML', data)
    return {'pages.json': data.encode(), 'icons.json':dump(icons).encode(),
            'theme.json':dump(config).encode(), 'prototype.css':shared_css.pop().encode(),
            'logo.png':archive.read(PREFIX + 'app_ccd90d.png/screen.png')}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true', help='fail on drift without writing')
    args = parser.parse_args()
    with ZipFile(SOURCE) as archive:
        outputs = compile_design(archive)
    for filename, content in outputs.items():
        dest = OUT / filename
        if args.check:
            assert dest.read_bytes() == content, filename
        else:
            dest.write_bytes(content)
    print('57 prototype page definitions, 61 navigation icons, one shared Tailwind theme and stylesheet')
