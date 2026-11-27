"""Download the source sheets and production archives linked from Alberta's catalogue."""

import argparse
import concurrent.futures
import json
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlparse
from urllib.request import Request, urlopen


CATALOGUE = 'https://www.alberta.ca/traffic-sign-catalogue'
HOST = 'open.alberta.ca'


class Links(HTMLParser):
    def __init__(self, content):
        super().__init__()
        self.links = set()
        self.feed(content)

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            href = dict(attrs).get('href')
            if href:
                self.links.add(href)


def fetch(url, target, refresh=False):
    if target.is_file() and target.stat().st_size and not refresh:
        return
    with urlopen(Request(url, headers={'User-Agent': 'Alberta Sign Studio catalogue index'}), timeout=60) as response:
        content = response.read()
    signature = {'.pdf': b'%PDF-', '.zip': b'PK'}.get(target.suffix.lower())
    if signature and not content.startswith(signature):
        raise ValueError(f'Unexpected file format for {url}')
    target.parent.mkdir(parents=True, exist_ok=True)
    pending = target.with_suffix(target.suffix + '.pending')
    pending.write_bytes(content)
    pending.replace(target)


def fetch_catalogue(cache, refresh):
    index = cache / 'index.html'
    fetch(CATALOGUE, index, refresh)
    publications = {}
    for href in Links(index.read_text()).links:
        url = urljoin(CATALOGUE, href)
        parsed = urlparse(url)
        if parsed.hostname == HOST and parsed.path.startswith('/publications/traffic-sign-catalogue-'):
            publications[parsed.path.rsplit('-', 1)[-1]] = url

    def sources(item):
        cls, publication = item
        page = cache / 'html' / f'{cls}.html'
        fetch(publication, page, refresh)
        entries = {}
        for href in sorted(Links(page.read_text()).links):
            url = urljoin(publication, href)
            parsed = urlparse(url)
            if parsed.hostname != HOST or '/download/' not in parsed.path:
                continue
            name = unquote(parsed.path.rsplit('/', 1)[-1])
            if Path(name).name != name or not name.lower().endswith(('.pdf', '.zip')):
                continue
            entries[name] = {'class': cls, 'name': name, 'url': url, 'publication': publication}
        return list(entries.values())

    def download(record):
        target = cache / 'pdfs' / record['class'] / record['name']
        fetch(record['url'], target)
        return record

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        records = [record for group in pool.map(sources, sorted(publications.items())) for record in group]
        records = list(pool.map(download, records))
    (cache / 'downloads.json').write_text(json.dumps(records, indent=2) + '\n')
    print(f'{len(records)} resources across {len(publications)} catalogue classes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--refresh-index', action='store_true', help='Refresh the catalogue and publication links')
    args = parser.parse_args()
    fetch_catalogue(args.cache, args.refresh_index)
