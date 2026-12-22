"""Prepare draft records from a saved official Güte HTML page. No auto-approval.

Only explicit surah headings within the same page establish a reference.
Unassigned lists are retained separately; missing references are never guessed.
"""
import argparse
import json
import re
from html.parser import HTMLParser
from pathlib import Path

SOURCE = 'https://gueteverein.de/neue-deutsche-quranuebersetzung/'
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}


class Node:
    def __init__(self, tag='', attrs=None):
        self.tag, self.attrs, self.children = tag, dict(attrs or []), []

    def content(self):
        return ''.join(c if isinstance(c, str) else c.content() for c in self.children)

    def walk(self):
        yield self
        for child in self.children:
            if isinstance(child, Node):
                yield from child.walk()


class Document(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node()
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        # HTML permits omitted closing li/p tags.
        if tag in {'li', 'p'} and self.stack[-1].tag == tag:
            self.stack.pop()
        node = Node(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def prepare(html, version, retrieved_at):
    doc = Document()
    doc.feed(html)
    verses, unmapped, seen = [], [], set()
    for panel in doc.root.walk():
        if 'fusion-panel' not in panel.attrs.get('class', '').split():
            continue
        nodes = list(panel.walk())
        heading = next((n for n in nodes if 'fusion-toggle-heading' in n.attrs.get('class', '').split()), None)
        body = next((n for n in nodes if 'panel-body' in n.attrs.get('class', '').split()), None)
        if heading is None or body is None or not heading.content().strip().isdigit():
            continue
        page = int(heading.content().strip())
        surah = None
        for node in body.walk():
            if re.fullmatch(r'h[1-6]', node.tag):
                match = re.search(r'S[uū]rah\s+(\d+)\b', node.content())
                # An unknown heading invalidates the association.
                surah = int(match[1]) if match else None
            if node.tag != 'ol':
                continue
            ayah = int(node.attrs.get('start', 1))
            for li in (n for n in node.children if isinstance(n, Node) and n.tag == 'li'):
                ayah = int(li.attrs.get('value', ayah))
                row = dict(surah=surah, ayah=ayah, de=' '.join(li.content().split()), status='draft', sourceUrl=SOURCE,
                           sourceLocator=f'Buchseite {page}, Sure {surah}, Vers {ayah}', retrievedAt=retrieved_at)
                if surah is None:
                    unmapped.append(row)
                else:
                    key = (surah, ayah)
                    if key in seen:
                        raise ValueError(f'Doppelte Referenz {key}; Quelle manuell prüfen.')
                    seen.add(key)
                    verses.append(row)
                ayah += 1
    if not verses:
        raise ValueError('Keine zugeordneten Verse; HTML-Struktur oder Quelldatei prüfen.')
    return dict(edition='guete-ev', version=version, verses=verses, unmapped=unmapped,
                note='Nur Entwürfe. Fußnoten, Verszählung und Wortlaut am Original prüfen. Keine automatische Freigabe.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('html')
    parser.add_argument('output')
    parser.add_argument('--version', required=True)
    parser.add_argument('--retrieved-at', required=True)
    args = parser.parse_args()
    result = prepare(Path(args.html).read_text(encoding='utf-8'), args.version, args.retrieved_at)
    # Refuse to overwrite a manually reviewed import file.
    with Path(args.output).open('x', encoding='utf-8') as output:
        json.dump(result, output, ensure_ascii=False, indent=2)
    print(f"Entwürfe: {len(result['verses'])}; ohne sichere Zuordnung: {len(result['unmapped'])}")
