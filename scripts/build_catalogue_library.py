"""Build the catalogue index and orthographic artwork from Alberta's catalogue cache."""

import argparse
import concurrent.futures
import hashlib
import json
import math
import os
import re
import subprocess
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import fitz
from PIL import Image
from shapely import Polygon, union_all

from extract_catalogue import extract


ROOT = Path(__file__).resolve().parents[1]
CLASSES = {
    'ia': 'Destination guide signs', 'ib': 'Route identification',
    'ic': 'Off-road services', 'id': 'Miscellaneous information',
    'if': 'Freeway guide signs', 'ix': 'Arrows and symbols',
    'ra': 'Right-of-way control', 'rb': 'Road use control', 'rc': 'Miscellaneous regulatory',
    'wa': 'Physical conditions', 'wb': 'Regulations ahead', 'wc': 'Moving hazards',
    'wd': 'Construction and maintenance',
}
CODE = re.compile(r'^([A-Z]{2}-\d+[A-Z]?(?:-T)?)\b', re.I)
SIZE = re.compile(r'\b(VAR|\d{2,5})\s*[x×]\s*(VAR|\d{2,5})\b', re.I)
PT_TO_MM = 25.4 / 72


def save_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')


def sign_code(name):
    match = CODE.match(name.replace('_', '-'))
    return match[1].upper() if match else None


def read_pages(path, cache):
    target = cache / 'ocr' / f'{path.stem}.json'
    if target.exists():
        return json.loads(target.read_text())
    pages = []
    with fitz.open(path) as doc:
        for page in doc:
            text = page.get_text(sort=True).strip()
            method = 'text'
            if len(' '.join(text.split())) < 180:
                image = page.get_pixmap(dpi=145, colorspace=fitz.csGRAY)
                response = subprocess.run(['tesseract', 'stdin', 'stdout', '--psm', '11'],
                                          input=image.tobytes('png'), capture_output=True, check=True,
                                          env={**os.environ, 'OMP_THREAD_LIMIT': '1'}, timeout=60)
                text = response.stdout.decode().strip()
                method = 'ocr'
            pages.append({'page': page.number + 1, 'method': method, 'text': text})
    save_json(target, pages)
    return pages


def clean(text):
    return ' '.join(text.split())


def colour(rgb):
    return '#' + ''.join(f'{round(channel * 255):02x}' for channel in rgb)


def make_art(drawings, box, dimensions, cut=None):
    sx, sy = dimensions[0] / box.width, dimensions[1] / box.height

    def commands(drawing):
        return [[op, *[round(value * (sy if i % 2 else sx), 3)
                       for i, value in enumerate(values)]]
                for op, *values in extract(drawing, box.tl, 1)]

    outline = commands(cut) if cut else None
    paths = [['#ffffff', outline]] if outline else []
    for drawing in drawings:
        if drawing['fill'] is None or drawing.get('fill_opacity', 1) != 1:
            continue
        path = commands(drawing)
        if path:
            paths.append([colour(drawing['fill']), path, 'evenodd' if drawing['even_odd'] else 'nonzero'])
    return {'width': dimensions[0], 'height': dimensions[1], 'outline': outline, 'paths': paths}


def merge_polygon_fills(paths):
    """Remove seams from older CAD artwork drawn as touching solid facets."""
    result, group = [], []

    def flush():
        if len(group) < 4:
            result.extend(layer for layer, _ in group)
        else:
            joined = union_all([polygon for _, polygon in group], grid_size=.001)
            rings = []
            shapes = [joined] if joined.geom_type == 'Polygon' else joined.geoms
            for shape in shapes:
                for contour in (shape.exterior, *shape.interiors):
                    points = [[round(x, 3), round(y, 3)] for x, y in list(contour.coords)[:-1]]
                    rings.extend([['M', *points[0]], *[['L', *point] for point in points[1:]], ['Z']])
            result.append([group[0][0][0], rings, 'evenodd'])
        group.clear()

    for layer in paths:
        color, commands, *_ = layer
        polygon = None
        if 4 <= len(commands) <= 12 and commands[0][0] == 'M' and commands[-1][0] == 'Z' \
                and all(op == 'L' for op, *_ in commands[1:-1]):
            shape = Polygon([point for _, *point in commands[:-1]])
            if shape.is_valid and shape.area:
                polygon = shape
        if group and (polygon is None or group[0][0][0] != color):
            flush()
        if polygon is None:
            result.append(layer)
        else:
            group.append((layer, polygon))
    flush()
    return result


def near_rect(a, b, tolerance):
    return all(abs(x - y) <= tolerance for x, y in zip(a, b))


def thumbnail(page, box, file):
    scale = 100 / max(box.width, box.height)
    pixels = page.get_pixmap(matrix=fitz.Matrix(scale, scale), clip=box, alpha=False)
    image = Image.frombytes('RGB', (pixels.width, pixels.height), pixels.samples)
    file.parent.mkdir(parents=True, exist_ok=True)
    image.save(file, 'WEBP', quality=86)


def matches_dimensions(observed, expected, tolerance):
    return all(abs(a / b - 1) <= tolerance for a, b in zip(observed, expected))


def diamond_outline(cut, box):
    points = extract(cut, box.tl, 1)
    points = [(x / box.width, y / box.height) for _, *values in points
              for x, y in zip(values[::2], values[1::2])]
    for axis in (0, 1):
        for edge in (0, 1):
            edge_points = [point[1 - axis] for point in points if abs(point[axis] - edge) < .025]
            if not edge_points or min(edge_points) < .32 or max(edge_points) > .68:
                return False
    return True


def fixed_sheet(page, text):
    # Legacy sheets place the face between the title and a specification box.
    specification = re.search(r'DIMENSIONS(?:\s*\(mm\))?\s+([^\n]+)', text, re.I)
    enlargement = re.search(r'ENLARGEMENT FACTOR\s+([\d.]+)\s*[xX×]', text, re.I)
    size = SIZE.search(specification[1]) if specification else None
    if not size or not enlargement or 'VAR' in size[0].upper():
        return None
    nominal = tuple(map(int, size.groups()))
    factor = float(enlargement[1])
    if not (200 <= min(nominal) <= max(nominal) <= 7500 and 2 <= factor <= 50):
        return None
    paper = page.rect
    drawings = page.get_drawings()
    face = fitz.Rect(paper.width * .02, paper.height * .105, paper.width * .98, paper.height * .74)
    included = [d for d in drawings if face.contains(d['rect']) and d['fill'] is not None]
    candidates = sorted([d for d in included if len(d['items']) >= 4 and d['rect'].width > paper.width * .21
                         and d['rect'].height > paper.height * .095],
                        key=lambda drawing: drawing['rect'].get_area(), reverse=True)
    if not candidates:
        return None
    cut = candidates[0]
    box = cut['rect']
    observed = tuple(span * factor * PT_TO_MM for span in (box.width, box.height))
    # Match the artwork proportions and independently check the printed enlargement factor.
    # Some square blanks are installed diagonally, so their face spans the two diagonals.
    if matches_dimensions(observed, nominal, .055) and abs(box.width / box.height / (nominal[0] / nominal[1]) - 1) <= .027:
        dimensions = nominal
    elif nominal[0] == nominal[1] and diamond_outline(cut, box) and matches_dimensions(
            observed, [nominal[0] * math.sqrt(2)] * 2, .057):
        dimensions = [round(value, 1) for value in observed]
    else:
        return None
    tolerance = box + (-1, -1, 1, 1)
    if any(not tolerance.contains(d['rect']) and d['rect'].get_area() > box.get_area() * .13 for d in included):
        return None
    if any(fitz.Rect(image['bbox']).intersects(box) for image in page.get_image_info()):
        return None
    inside = [d for d in included if tolerance.contains(d['rect']) and
              (len(d['items']) != 1 or d['fill'] != (1, 1, 1) or d['rect'].get_area() < box.get_area() * .98)]
    # A legacy compound field can contain both the outside boundary and holes for overprinted ink.
    # The outside contour alone forms the backing.
    model = make_art(inside, box, dimensions, cut)
    model['paths'] = [model['paths'][0], *merge_polygon_fills(model['paths'][1:])]
    return model, box, nominal if dimensions != nominal else None


def production_art(page, name):
    drawings = page.get_drawings()
    paper = page.rect
    cut = next((d for d in drawings if d['type'] == 's' and near_rect(d['rect'], paper, 2)), None)
    fills = [d for d in drawings if d['fill'] is not None]
    if page.get_image_info() or not fills:
        return None
    box = fitz.Rect()
    for drawing in fills:
        box.include_rect(drawing['rect'])
    box = paper if cut else box & paper
    if box.is_empty:
        return None
    dims = [round(value * PT_TO_MM, 1) for value in (box.width, box.height)]
    kind = 'face' if cut else 'symbol'
    # Ignore a stray cutline on shared symbol sheets. An independent sign has a full-page cut.
    model = make_art(drawings, box, dims, cut)
    if name.startswith('IB-100(A)-') and len(drawings) == 9 and len(model['paths']) == 9:
        figures = fitz.Rect()
        for drawing in drawings[-3:]:
            figures.include_rect(drawing['rect'])
        model['routeField'] = {
            'default': '592', 'lastLayers': 3,
            'baseline': round((figures.y1 - box.y0) * PT_TO_MM, 1),
            'cap': round(figures.height * PT_TO_MM, 1),
            'width': round(box.width * .63 * PT_TO_MM, 1),
        }
    return model, box, kind


def page_lines(page):
    for block in page.get_text('dict')['blocks']:
        for line in block.get('lines', []):
            text = clean(''.join(span['text'] for span in line['spans']))
            if text:
                yield (line['bbox'][0], line['bbox'][1], text)


def read_summary(page, cls, resource, entry):
    lines = list(page_lines(page))
    # The five catalogue summary PDFs use consecutive columns for variant, size, substrate and application.
    variants = [(y, text.replace(' ', '')) for x, y, text in lines if 190 < x < 270
                and text.upper().startswith(cls.upper() + '-') and sign_code(text)]
    sizes = [(y, SIZE.fullmatch(text)) for x, y, text in lines if 265 < x < 343 and SIZE.fullmatch(text)]
    headings = [(y, sign_code(text), text) for x, y, text in lines if x < 100 and sign_code(text)]
    for y, code, title in headings:
        labels = sorted((ly, text) for x, ly, text in lines if x < 100 and 0 < ly - y < 55 and not sign_code(text))
        record = entry(code, cls)
        if record['title'] == code and labels:
            record['title'] = ' '.join(text for _, text in labels)
        record.setdefault('tables', [])
        table_link = [resource, page.number + 1]
        if table_link not in record['tables']:
            record['tables'].append(table_link)
    for y, size_match in sizes:
        if not variants:
            continue
        vy, variant = min(variants, key=lambda row: abs(row[0] - y))
        if abs(vy - y) > 49:
            continue
        code = sign_code(variant)
        record = entry(code, cls)
        neighbour = min((abs(sy - y) for sy, _ in sizes if abs(sy - y) > .3), default=45)
        band = min(22, neighbour * .48)
        grouped = lambda lo, hi: ' '.join(text for _, _, text in sorted(
            (ly, x, text) for x, ly, text in lines if lo <= x < hi and abs(ly - y) <= band))
        record.setdefault('rules', []).append({
            'variant': variant, 'size': [None if s.upper() == 'VAR' else int(s) for s in size_match.groups()],
            'substrate': grouped(375, 443), 'reflectivity': grouped(445, 510),
            'application': grouped(513, 590), 'source': resource, 'page': page.number + 1,
        })


def build(cache, output):
    manifest = json.loads((cache / 'downloads.json').read_text())
    manifest.sort(key=lambda item: (item['class'], item['name'].endswith('.zip'), item['name']))
    output.mkdir(exist_ok=True, parents=True)
    records, entries, details = {}, {}, {cls: {} for cls in CLASSES}
    classes = {cls: {'title': title} for cls, title in CLASSES.items()}

    def entry(code, cls):
        return entries.setdefault(code, {'id': code, 'class': cls, 'title': code, 'sources': [], 'variants': []})

    def artwork(item, label, model, box, page, source, kind, extra=None):
        key = re.sub(r'[^a-z0-9]+', '-', label.lower()).strip('-')
        if key in {variant['key'] for variant in item['variants']}:
            key += '-' + str(len(item['variants']) + 1)
        if not item.get('thumbnail'):
            name = f"thumb/{item['id'].lower()}.webp"
            thumbnail(page, box, output / name)
            item['thumbnail'] = name
        variant = {'key': key, 'label': label, 'width': model['width'], 'height': model['height'],
                   'source': source, 'kind': kind, **(extra or {})}
        item['variants'].append(variant)
        save_json(output / 'art' / item['class'] / (key + '.json'), model)

    def load(record):
        path = cache / 'pdfs' / record['class'] / record['name']
        pages = read_pages(path, cache) if path.suffix.lower() == '.pdf' and not path.name.startswith('class-') else None
        return record, path, pages

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        loaded = list(pool.map(load, manifest))

    for record, path, pages in loaded:
        cls, name = record['class'], record['name']
        resource = f'{cls}/{name}'
        classes[cls]['url'] = record['publication']
        if not record['url'].startswith('https://open.alberta.ca/'):
            raise ValueError('Unexpected catalogue origin')
        reference = {'name': name, 'url': record['url'], 'class': cls, 'title': name,
                     'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
        records[resource] = reference
        if path.suffix.lower() != '.pdf':
            continue
        with fitz.open(path) as doc:
            reference['pages'] = len(doc)
            reference['vectors'] = sum(bool(page.get_drawings()) for page in doc)
            reference['raster'] = sum(bool(page.get_image_info()) for page in doc)
            reference['title'] = doc.metadata.get('title') or name
            if pages is None:
                pages = [{'page': page.number + 1, 'method': 'text', 'text': page.get_text(sort=True).strip()} for page in doc]
                for page in doc:
                    read_summary(page, cls, resource, entry)
            details[cls][resource] = pages
            code = sign_code(path.stem)
            if not code:
                continue
            item = entry(code, cls)
            item['sources'].append(resource)
            title = reference['title']
            if ': ' in title and sign_code(title):
                item['title'] = title.split(': ', 1)[1]
            elif item['title'] == code:
                heading = next((clean(line) for line in pages[0]['text'].splitlines()
                                if len(line) > 5 and re.fullmatch(r'[A-Z][A-Z0-9 ,/.()—–-]{4,78}', line)
                                and 'CATALOGUE' not in line and not sign_code(line)), '')
                if heading:
                    item['title'] = heading.title()
            if cls[0] not in 'rw' or len(doc) != 1:
                continue
            result = fixed_sheet(doc[0], pages[0]['text'])
            if result:
                model, box, blank = result
                extra = {'page': 1}
                if blank:
                    extra['blank'] = blank
                artwork(item, path.stem.upper(), model, box, doc[0], resource, 'fixed-sheet', extra)

    for record, path, _ in loaded:
        if path.suffix.lower() != '.zip':
            continue
        cls, name = record['class'], record['name']
        resource = f'{cls}/{name}'
        with ZipFile(path) as archive:
            members = [(item, Path(item)) for item in archive.namelist() if item.lower().endswith(('.pdf', '.svg'))]
            native_svg = {member.stem.upper(): item for item, member in members if member.suffix.lower() == '.svg'}
            records[resource]['members'] = [item for item, _ in members]
            records[resource]['title'] = f'{cls.upper()} scaled drawings'
            for member, filename in members:
                code = sign_code(filename.stem)
                if not code:
                    continue
                item = entry(code, cls)
                if resource not in item['sources']:
                    item['sources'].append(resource)
                if filename.suffix.lower() == '.svg':
                    item.setdefault('sourceSvg', []).append([resource, member])
                    continue
                with fitz.open(stream=archive.read(member), filetype='pdf') as doc:
                    result = production_art(doc[0], filename.stem.upper())
                    if result:
                        model, box, kind = result
                        extra = {'drawing': member}
                        if 'routeField' in model:
                            extra['editable'] = True
                        if filename.stem.upper() in native_svg:
                            extra['svg'] = native_svg[filename.stem.upper()]
                        artwork(item, filename.stem, model, box, doc[0], resource, kind, extra)

    for code, templates in {'IA-4': ['distance'], 'IA-101': ['a1', 'a2', 'a3'], 'IF-1': ['exitOnly'], 'IF-6': ['diagram']}.items():
        if code in entries:
            entries[code]['templates'] = templates
    if 'RB-1' in entries:
        entries['RB-1']['title'] = 'Maximum Speed Limit Sign'
    for item in entries.values():
        item['variants'].sort(key=lambda v: (v['kind'] == 'symbol', v['width'] * v['height'],
                                              [int(part) if part.isdigit() else part for part in re.split(r'(\d+)', v['label'])]))
        if not item.get('thumbnail'):
            source = next((name for name in item['sources'] if name.endswith('.pdf')), None)
            if source:
                with fitz.open(cache / 'pdfs' / source) as doc:
                    page = doc[0]
                    box = fitz.Rect(.07 * page.rect.width, .12 * page.rect.height,
                                    .94 * page.rect.width, .75 * page.rect.height)
                    image = f"thumb/{item['id'].lower()}.webp"
                    thumbnail(page, box, output / image)
                    item['thumbnail'] = image
                    item['thumbnailSource'] = 'specification'
    for cls, pages in details.items():
        save_json(output / 'documents' / f'{cls}.json', pages)
    counts = Counter(variant['kind'] for item in entries.values() for variant in item['variants'])
    index = {'schema': 1, 'catalogue': 'https://www.alberta.ca/traffic-sign-catalogue',
             'licence': 'https://open.alberta.ca/licence', 'classes': classes, 'resources': records,
             'signs': sorted(entries.values(), key=lambda item: (item['class'], int(re.search(r'\d+', item['id'])[0]), item['id'])),
             'counts': {'documents': len(records), 'pdfs': sum('pages' in r for r in records.values()),
                        'pages': sum(r.get('pages', 0) for r in records.values()),
                        'rules': sum(len(item.get('rules', [])) for item in entries.values()), **counts}}
    save_json(output / 'index.json', index)
    print(json.dumps(index['counts'], indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='Cache with downloads.json and pdfs/<class>/ files')
    parser.add_argument('--output', type=Path, default=ROOT / 'public' / 'catalogue')
    args = parser.parse_args()
    build(args.cache, args.output)


if __name__ == '__main__':
    main()
