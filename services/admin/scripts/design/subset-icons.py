#!/usr/bin/env python3
"""Subset Material Symbols Outlined to glyphs used by apps/admin."""
import argparse
import json
import re
from pathlib import Path
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[2]
SRC_DIR = ROOT / 'apps/admin/src'
SOURCE_FONT = ROOT / 'apps/admin/node_modules/material-symbols/material-symbols-outlined.woff2'
OUT_DIR = SRC_DIR / 'design/fonts'
OUT_FONT = OUT_DIR / 'material-symbols-outlined.subset.woff2'
OUT_CSS = OUT_DIR / 'material-symbols-outlined.subset.css'

DYNAMIC_ICONS = {
    'admin_panel_settings',
    'android',
    'apps',
    'chat',
    'check',
    'chevron_left',
    'chevron_right',
    'content_copy',
    'dark_mode',
    'expand_more',
    'language',
    'light_mode',
    'mail',
    'phone_iphone',
    'photo_library',
    'progress_activity',
    'save',
    'sms',
    'vpn_key',
}


def collect_icons() -> list[str]:
    names = set(DYNAMIC_ICONS)
    icons_json = json.loads((SRC_DIR / 'design/icons.json').read_text(encoding='utf-8'))
    names.update(icons_json.values())
    pages_text = (SRC_DIR / 'design/pages.json').read_text(encoding='utf-8')
    names.update(re.findall(r'"icon"\s*:\s*"([a-z0-9_]+)"', pages_text))
    for path in SRC_DIR.rglob('*.ts*'):
        text = path.read_text(encoding='utf-8')
        names.update(re.findall(r'<Icon\b[^>]*\bname="([a-z0-9_]+)"', text))
    return sorted(names)


def iter_lig_subtables(font: TTFont):
    if 'GSUB' not in font:
        return
    for lookup in font['GSUB'].table.LookupList.Lookup:
        for subtable in lookup.SubTable:
            target = subtable.ExtSubTable if lookup.LookupType == 7 else subtable
            if getattr(target, 'LookupType', None) == 4 or hasattr(target, 'ligatures'):
                yield target


def build_ligature_map(font: TTFont) -> dict[str, str]:
    cmap = font.getBestCmap()
    glyph_to_char = {glyph: chr(code) for code, glyph in cmap.items() if 0x20 <= code <= 0x7E}
    mapping: dict[str, str] = {}
    for subtable in iter_lig_subtables(font):
        for first_glyph, ligatures in subtable.ligatures.items():
            first_char = glyph_to_char.get(first_glyph)
            if first_char is None:
                continue
            for lig in ligatures:
                tail = [glyph_to_char.get(g) for g in lig.Component]
                if any(ch is None for ch in tail):
                    continue
                mapping[first_char + ''.join(tail)] = lig.LigGlyph
    return mapping


def prune_ligatures(font: TTFont, keep_names: set[str]) -> None:
    cmap = font.getBestCmap()
    glyph_to_char = {glyph: chr(code) for code, glyph in cmap.items() if 0x20 <= code <= 0x7E}
    for subtable in iter_lig_subtables(font):
        updated = {}
        for first_glyph, ligatures in subtable.ligatures.items():
            first_char = glyph_to_char.get(first_glyph)
            if first_char is None:
                continue
            kept = []
            for lig in ligatures:
                tail = [glyph_to_char.get(g) for g in lig.Component]
                if any(ch is None for ch in tail):
                    continue
                if first_char + ''.join(tail) in keep_names:
                    kept.append(lig)
            if kept:
                updated[first_glyph] = kept
        subtable.ligatures = updated


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true', help='verify subset covers all icons in src')
    args = parser.parse_args()

    icons = collect_icons()
    keep_set = set(icons)

    if args.check:
        assert OUT_FONT.exists() and OUT_CSS.exists(), 'subset icon font or CSS missing'
        subset = TTFont(OUT_FONT)
        available = set(build_ligature_map(subset))
        missing = sorted(keep_set - available)
        assert not missing, f'missing icons in subset font: {missing}'
        print(f'subset OK: {len(icons)} icons covered, {OUT_FONT.stat().st_size} bytes')
        return

    assert SOURCE_FONT.exists(), f'source font missing: {SOURCE_FONT}'
    font = TTFont(SOURCE_FONT)
    cmap = font.getBestCmap()
    lig_map = build_ligature_map(font)
    missing = sorted(keep_set - set(lig_map))
    assert not missing, f'icons not found in source font: {missing}'

    prune_ligatures(font, keep_set)

    chars = {ch for name in icons for ch in name}
    keep_glyphs = ['.notdef']
    keep_glyphs.extend(cmap[ord(ch)] for ch in sorted(chars) if ord(ch) in cmap)
    keep_glyphs.extend(lig_map[name] for name in icons)

    options = Options()
    options.layout_features = ['liga', 'rlig', 'calt']
    options.desubroutinize = True
    options.drop_tables += ['DSIG']
    subsetter = Subsetter(options=options)
    subsetter.populate(glyphs=keep_glyphs)
    subsetter.subset(font)
    instantiateVariableFont(font, {'FILL': 0, 'GRAD': 0, 'wght': 400}, inplace=True)
    font.flavor = 'woff2'

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    font.save(OUT_FONT)

    verify_font = TTFont(OUT_FONT)
    verify_missing = sorted(keep_set - set(build_ligature_map(verify_font)))
    assert not verify_missing, f'icons dropped during subsetting: {verify_missing}'

    OUT_CSS.write_text(
        "@font-face {\n"
        '  font-family: "Material Symbols Outlined";\n'
        "  font-style: normal;\n"
        "  font-weight: 400;\n"
        "  font-display: block;\n"
        '  src: url("./material-symbols-outlined.subset.woff2") format("woff2");\n'
        "}\n"
        ".material-symbols-outlined {\n"
        '  font-family: "Material Symbols Outlined";\n'
        "  font-weight: normal;\n"
        "  font-style: normal;\n"
        "  font-size: 24px;\n"
        "  line-height: 1;\n"
        "  letter-spacing: normal;\n"
        "  text-transform: none;\n"
        "  display: inline-block;\n"
        "  white-space: nowrap;\n"
        "  word-wrap: normal;\n"
        "  direction: ltr;\n"
        "  -webkit-font-smoothing: antialiased;\n"
        "  -moz-osx-font-smoothing: grayscale;\n"
        "  text-rendering: optimizeLegibility;\n"
        '  font-feature-settings: "liga";\n'
        "}\n",
        encoding='utf-8',
    )

    src_size = SOURCE_FONT.stat().st_size
    out_size = OUT_FONT.stat().st_size
    print(f'subset generated: {len(icons)} icons, {src_size}B -> {out_size}B ({100 * (1 - out_size / src_size):.2f}% smaller)')


if __name__ == "__main__":
    main()
