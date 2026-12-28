"""Rebuild the optional shade layers. See docs/shade-data.md for sources."""
import argparse
import csv
import gzip
import hashlib
import io
import json
import math
from collections import defaultdict
from pathlib import Path
import struct
import subprocess
import tempfile
import urllib.request
import zipfile

import numpy as np

from stylized_environment import build_environment

ROOT = Path(__file__).resolve().parents[1]
SURFACES = ROOT / 'models/source/merged-surfaces.json.gz'
OUT = ROOT / 'public/shade'
RASTER = 'https://datacloud.icgc.cat/datacloud/model-alcaries-vegetacio/tif_unzip/model-alcaries-vegetacio-lidar-catalunya-1m-2021-2023.tif'
ARCHIVES = {
    'benches-2026-q3.zip': (
        'https://opendata-ajuntament.barcelona.cat/data/dataset/d066b8ee-ebba-4423-b64f-31c16ee2d416/resource/c5fb7949-8f7b-4db4-a271-241265ef8037/download',
        '98f54e8597b312d77d52e602e8e480d8cb520e288b4e51dede80ff86cf9d1544',
    ),
    'arbrat-parcs.zip': (
        'https://opendata-ajuntament.barcelona.cat/data/dataset/99ce00b1-36ab-4e06-b1bc-c60c5f7a811d/resource/a79e07b4-2a2d-4f25-9ede-f99eeb2db45f/download',
        '6e976e6ae2c7cf2c25574b8f97f5af1d63b34be9068055a4e46d49419b47ad4e',
    ),
    'arbrat-zona.zip': (
        'https://opendata-ajuntament.barcelona.cat/data/dataset/9b525e1d-13b8-48f1-abf6-f5cd03baa1dd/resource/b3da8d0f-e09d-4557-bc57-4d67e03c5f25/download',
        '6d830333792f1f7b377f742fd5edd4d5cbea2bdf7f9b6fcee0937445d1274f66',
    ),
    'arbrat-viari.zip': (
        'https://opendata-ajuntament.barcelona.cat/data/dataset/27b3f8a7-e536-4eea-b025-ce094817b2bd/resource/e4ed0254-f099-44c6-bb41-21c171560448/download',
        '1d302be62ca01b2d1b770094ee486e5b90af45b247ec276655cddbc6f9f9c833',
    ),
}


def read_heights(cache):
    # Read a small ETRS89 / UTM 31N window using HTTP ranges. The whole
    # Catalan raster is 85 GB. No network calls are made from the viewer.
    path = cache / 'chm.npy'
    if not path.exists():
        import rasterio
        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',
                          CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif',
                          GDAL_HTTP_MAX_RETRY=2, GDAL_HTTP_RETRY_DELAY=1):
            with rasterio.open('/vsicurl/' + RASTER) as src:
                window = src.window(428250, 4579500, 435400, 4585400)
                np.save(path, src.read(1, window=window))
    values = np.load(path, allow_pickle=False)
    if (values.shape != (5900, 7150) or hashlib.sha256(values).hexdigest() !=
            'df39c882b71a393e30e49fb3e9f9b687f737ea911088f49b033bf6e56f61ddca'):
        raise ValueError('Check the vegetation height map revision and alignment')
    return values


def checked(cache, name, source):
    url, digest = source
    path = cache / name
    if not path.exists():
        urllib.request.urlretrieve(url, path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError('Unexpected archive revision ' + name)
    return path


def rows(cache, name):
    path = checked(cache, name, ARCHIVES[name])
    with zipfile.ZipFile(path) as archive, archive.open(archive.namelist()[0]) as raw:
        yield from csv.DictReader(io.TextIOWrapper(raw, encoding='utf-8-sig'))


def xy(lon, lat):
    return (math.radians(lon - 2.184) * 6378137 * math.cos(math.radians(41.39)),
            math.radians(lat - 41.39) * 6378137)


def point(x, y):
    return struct.pack('<hh', round(x * 8), round(y * 8))


def write(name, data):
    OUT.mkdir(parents=True, exist_ok=True)
    with (OUT / name).open('wb') as f:
        with gzip.GzipFile(filename='', fileobj=f, mode='wb', mtime=0) as zipped:
            zipped.write(data)
    print(name, len(data), 'bytes, compressed to', (OUT / name).stat().st_size)


def model_trees(source):
    # Replay the same deterministic placement and collision reservations as
    # build-barcelona-blender.py. No Blender install, mesh changes or re-export.
    class Sink:
        def add(self, *_):
            pass

    sink = Sink()

    def batch(*_):
        return sink

    trees = []

    def store(x, y, height, radius, palm):
        trees.append((x, y, height, radius, palm))

    for west, south, east, north in [(2.178, 41.371, 2.1985, 41.386),
                                     (2.196, 41.383, 2.220, 41.412),
                                     (2.154, 41.388, 2.179, 41.405)]:
        bounds = (*xy(west, south), *xy(east, north))
        build_environment(source, xy=xy, material=lambda *_: None, batch=batch,
                          pilot_bounds=bounds, record_tree=store)
    return trees


def city_surfaces(source, trees):
    buildings, water = [], []
    for feature in source['features']:
        layer, props = feature['layer'], feature['properties']
        if layer == 'building':
            base = float(props.get('render_min_height', 0))
            height = float(props['render_height']) if props.get('render_height') is not None else 12
            if height > base:
                buildings.append((base, height, feature['rings']))
        elif layer == 'water':
            water.append((0, 0, feature['rings']))
    if (len(buildings), len(water), len(trees)) != (60426, 424, 817):
        raise ValueError('Check shape counts against the GLB build report')
    data = bytearray(struct.pack('<4sIII4f', b'BCN1', len(buildings), len(water),
                                 len(trees), *source['localBounds']))
    for base, height, rings in buildings + water:
        data.extend(struct.pack('<hhH', round(base * 100), round(height * 100), len(rings)))
        for ring in rings:
            data.extend(struct.pack('<H', len(ring)))
            for x, y in ring:
                data.extend(point(x, y))
    for x, y, h, r, palm in trees:
        data.extend(point(x, y) + crown(h, r, palm, False))
    write('surfaces.bin.gz', data)


def crown(height, radius, palm, estimated):
    return struct.pack('<HBB', round(height * 10), round(radius * 10), int(palm) + 2 * estimated)

OFFSETS = np.arange(-6, 7) + .5


def dimensions(values, x, y, palm):
    col, row = x - 428250, 4585400 - y
    i, j = int(col), int(row)
    samples = values[j-6:j+7, i-6:i+7]
    d2 = (OFFSETS + i - col) ** 2 + (OFFSETS[:, None] + j - row) ** 2
    # Use the third-highest return to resist isolated spikes. Ignore low
    # vegetation, no-data cells and implausibly tall returns.
    close = samples[(d2 <= 2.5**2) & (samples >= 2.5) & (samples <= 38)]
    if len(close) < 3:
        return None
    h = float(np.partition(close, -3)[-3])
    # Equivalent circle of tall vegetation near the stem. Limit merging
    # neighbouring crowns on avenues and in dense park groves.
    cap = min(3.2 if palm else 5.5, max(1.5, h * .45))
    area = np.count_nonzero((d2 <= cap**2) & (samples > max(2, h * .45)))
    return h, max(1, min(cap, math.sqrt(area / math.pi)))


def bench_points(cache, bounds):
    west, south, east, north = bounds
    benches = {}
    for row in rows(cache, 'benches-2026-q3.zip'):
        if row['data_baixa'].startswith('9999'):
            x, y = xy(float(row['longitud']), float(row['latitud']))
            if west <= x <= east and south <= y <= north:
                benches[row['gis_id']] = (x, y, row)
    return benches.values()


def inventory(cache, bounds, embedded):
    values = read_heights(cache)
    west, south, east, north = bounds

    def inside(x, y):
        return west <= x <= east and south <= y <= north

    def position(row):
        return xy(float(row['longitud']), float(row['latitud']))

    # Suppress near-duplicates of the trees already visible in the model.
    cells = defaultdict(list)
    for x, y, *_ in embedded:
        cells[math.floor(x / 4), math.floor(y / 4)].append((x, y))

    def represented(x, y):
        a, b = math.floor(x / 4), math.floor(y / 4)
        return any((x - px)**2 + (y - py)**2 < 1.8**2
                   for i in range(a-1, a+2) for j in range(b-1, b+2)
                   for px, py in cells.get((i, j), ()))

    matches = defaultdict(list)
    stems = {}
    skipped = 0
    for name in ['arbrat-viari.zip', 'arbrat-zona.zip', 'arbrat-parcs.zip']:
        for row in rows(cache, name):
            x, y = position(row)
            if not inside(x, y) or row['codi'] in stems:
                continue
            if represented(x, y):
                skipped += 1
                continue
            palm = row['tipus_element'].startswith('PALMERA')
            species = row['cat_nom_cientific'], palm
            shape = dimensions(values, float(row['x_etrs89']), float(row['y_etrs89']), palm)
            if shape:
                matches[species].append(shape)
                matches[palm].append(shape)
            stems[row['codi']] = (x, y, species, shape)
    medians = {k: np.median(pairs, axis=0) for k, pairs in matches.items() if len(pairs) >= 10}
    benches = bench_points(cache, bounds)
    data = bytearray(struct.pack('<4sII', b'BCN2', len(stems), len(benches)))
    missing = 0
    for x, y, species, shape in stems.values():
        palm = species[1]
        if not shape:
            missing += 1
        height, radius = shape or medians.get(species, medians[palm])
        data.extend(point(x, y) + crown(height, radius, palm, shape is None))
    for x, y, _ in benches:
        data.extend(point(x, y))
    print(len(stems), 'trees,', missing, 'fallbacks,', skipped, 'near model trees,',
          len(benches), 'benches')
    write('inventory.bin.gz', data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='Local cache for municipal downloads and vegetation heights')
    options = parser.add_mutually_exclusive_group()
    options.add_argument('--heatmap', action='store_true',
                         help='Only build the heatmap and suggestions using existing shade layers')
    options.add_argument('--pedestrians', action='store_true',
                         help='Only build the walking traffic and route suggestions')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    if args.heatmap or args.pedestrians:
        from shade_walks import prepare
        with tempfile.TemporaryDirectory() as work:
            source = SURFACES.with_name('barcelona.json.gz')
            prepare(source, Path(work), lambda bounds: bench_points(args.cache, bounds))
            script = 'scripts/prepare-heatmap.mjs'
            if args.pedestrians:
                from shade_footfall import walking_routes
                walking_routes(source, Path(work), lambda name, spec: checked(args.cache, name, spec), xy)
                script = 'scripts/prepare-pedestrians.mjs'
            subprocess.run(['node', '--experimental-strip-types', script, work], cwd=ROOT, check=True)
        return
    with gzip.open(SURFACES, 'rt') as f:
        source = json.load(f)
    if source['origin'] != [2.184, 41.39]:
        raise ValueError('Check the model frame')
    trees = model_trees(source)
    city_surfaces(source, trees)
    inventory(args.cache, source['localBounds'], trees)


if __name__ == '__main__':
    main()
