"""Map Güte's numbered book pages to canonical Tanzil verse ranges.

A whole page is quarantined if its item count, verse numbering or explicit
surah headings disagree. No model supplies or repairs a reference or text.
"""
import argparse
import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from guete_prepare import Document, Node, SOURCE


def canonical_pages(metadata):
    root = ET.fromstring(metadata)
    refs = [(int(s.attrib['index']), a) for s in root.findall('./suras/sura') for a in range(1, int(s.attrib['ayas']) + 1)]
    pages = root.findall('./pages/page')
    if len(refs) != 6236 or len(pages) != 604:
        raise ValueError('Unvollständige kanonische Metadaten.')
    offsets = {ref: i for i, ref in enumerate(refs)}
    starts = [offsets[(int(p.attrib['sura']), int(p.attrib['aya']))] for p in pages] + [len(refs)]
    if starts != sorted(set(starts)) or starts[0] != 0:
        raise ValueError('Ungültige Seitengrenzen.')
    return {int(p.attrib['index']): refs[starts[i]:starts[i + 1]] for i, p in enumerate(pages)}


def annotations(node):
    if node.tag in {'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'script', 'style'}:
        return ''
    return ''.join(c if isinstance(c, str) else annotations(c) for c in node.children)


def extract(html, metadata, version, retrieved_at, *, page_map=None):
    canonical = canonical_pages(metadata) if page_map is None else page_map
    doc = Document()
    doc.feed(html)
    verses, rejected, seen_pages, seen_refs = [], [], set(), set()
    for panel in doc.root.walk():
        if 'fusion-panel' not in panel.attrs.get('class', '').split():
            continue
        nodes = list(panel.walk())
        heading = next((n for n in nodes if 'fusion-toggle-heading' in n.attrs.get('class', '').split()), None)
        body = next((n for n in nodes if 'panel-body' in n.attrs.get('class', '').split()), None)
        if heading is None or body is None or not heading.content().strip().isdigit():
            continue
        page = int(heading.content().strip())
        if page in seen_pages:
            raise ValueError(f'Doppelte Buchseite {page}.')
        seen_pages.add(page)
        expected = canonical.get(page, [])
        actual, declared_surah = [], None
        for node in body.walk():
            if re.fullmatch(r'h[1-6]', node.tag):
                match = re.search(r'S[uū]rah\s+(\d+)\b', node.content())
                declared_surah = int(match[1]) if match else None
            if node.tag != 'ol':
                continue
            ayah = int(node.attrs.get('start', 1))
            for li in (n for n in node.children if isinstance(n, Node) and n.tag == 'li'):
                ayah = int(li.attrs.get('value', ayah))
                actual.append((declared_surah, ayah, ' '.join(li.content().split())))
                ayah += 1
        mismatch = len(actual) != len(expected)
        if not mismatch:
            mismatch = any(a != ref[1] or (s is not None and s != ref[0]) or not de for (s, a, de), ref in zip(actual, expected))
        if mismatch:
            rejected.append(dict(page=page, reason='item-count-or-reference-mismatch', expected=[list(r) for r in expected], actualReferences=[[s, a] for s, a, _ in actual]))
            continue
        notes = ' '.join(annotations(body).split())
        for (_, _, de), (surah, ayah) in zip(actual, expected):
            if (surah, ayah) in seen_refs:
                raise ValueError(f'Doppelte Versreferenz {surah}:{ayah}.')
            seen_refs.add((surah, ayah))
            verses.append(dict(surah=surah, ayah=ayah, de=de, status='verified', sourceUrl=SOURCE,
                               sourceLocator=f'Buchseite {page}, Sure {surah}, Vers {ayah}', retrievedAt=retrieved_at,
                               sourceVersion=version, sourceNotes=notes, verification='canonical-page-and-numbering',
                               verifiedBy='Deterministischer HTML-Import: vollständiger Seitenumfang, Versnummern und Surenüberschriften gegen Tanzil-Metadaten',
                               verifiedAt=retrieved_at))
    if not verses:
        raise ValueError('Keine sicher zugeordneten Güte-Verse.')
    return dict(edition='guete-ev', version=version, verses=verses,
                importReport=dict(pagesFound=len(seen_pages), pagesAccepted=len(seen_pages)-len(rejected), versesAccepted=len(verses), rejectedPages=rejected,
                                  verificationScope='Quelltextübernahme und Referenzzuordnung; keine theologische Einzelprüfung'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('html')
    parser.add_argument('metadata')
    parser.add_argument('output')
    parser.add_argument('--version', required=True)
    parser.add_argument('--retrieved-at', required=True)
    args = parser.parse_args()
    bundle = extract(Path(args.html).read_text(encoding='utf-8'), Path(args.metadata).read_text(encoding='utf-8'), args.version, args.retrieved_at)
    with Path(args.output).open('x', encoding='utf-8') as file:
        json.dump(bundle, file, ensure_ascii=False, indent=2)
    print(json.dumps(bundle['importReport'], ensure_ascii=True))
