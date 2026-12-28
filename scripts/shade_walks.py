"""Mask likely pedestrian spaces and keep suggested roofs off traffic surfaces."""
import gzip
import json
import math
import re

import numpy as np
from rasterio.features import rasterize
from rasterio.transform import from_origin
from shapely import LineString, Point, Polygon, make_valid, union_all

# Match the road widths in merge-map-surfaces.py. Include cycleways, tram
# lines and stairs in the avoidance geometry even where the GLB omits them.
WIDTHS = {'primary': 14, 'secondary': 10, 'tertiary': 8, 'minor': 6,
          'service': 4, 'trunk': 15, 'motorway': 16, 'rail': 2, 'busway': 4}
STREETS = {'C.': 'Carrer', 'PL.': 'Plaça', 'RBLA.': 'Rambla',
           'PG.': 'Passeig', 'AV.': 'Avinguda', 'JR.': 'Jardins',
           'RDA.': 'Ronda', 'PTGE.': 'Passatge', 'PQ.': 'Parc', 'PTJA.': 'Platja'}
SPELLINGS = {'Olimpica': 'Olímpica', 'Besos': 'Besòs', 'Gracia': 'Gràcia',
             'Maritim': 'Marítim', 'Provencals': 'Provençals', 'Marti': 'Martí',
             'Guinardo': 'Guinardó', 'Gotic': 'Gòtic', 'Familia': 'Família',
             'Farro': 'Farró', 'Baro': 'Baró', 'Glories': 'Glòries',
             'Princep': 'Príncep', 'Gaudi': 'Gaudí', 'Arago': 'Aragó',
             'Icaria': 'Icària', 'Andre': 'André', 'Borbo': 'Borbó',
             'Montjuic': 'Montjuïc', 'Revolucio': 'Revolució'}


def title(name):
    words = name.strip().lower().title()
    words = ' '.join(SPELLINGS.get(word, word) for word in words.split())
    words = re.sub(r"\b(De|Les|El|Del|Els|Dels|La|I|En|Al|A|Des|L'|D')\b",
                   lambda m: m[0].lower(), words)
    return words[:1].upper() + words[1:]


def street(name):
    # The inventory indexes names e.g. "SANT JOAN, PG., DE".
    if not name or name.startswith('(') or name == 'S/N':
        return ''
    if name.startswith('MARITIM DE LA BARCELONETA -'):
        return 'Passeig Marítim de la Barceloneta'
    head, kind, prep = (name.split(', ') + ['', ''])[:3]
    prep = prep.lower()
    if prep and not prep.endswith("'"):
        prep += ' '
    return (STREETS.get(kind, title(kind)) + ' ' + prep + title(head)).strip()


def prepare(source, work, benches):
    with gzip.open(source, 'rt') as f:
        data = json.load(f)
    if data['origin'] != [2.184, 41.39] or '20260830_080001_pt' not in data['tileRelease']:
        raise ValueError('Check the model frame and source release')
    bounds = data['localBounds']
    west, south, east, north = bounds
    step = 3
    shape = (math.ceil((north - south) / step), math.ceil((east - west) / step))
    ground = np.zeros(shape, dtype='uint8')
    transform = from_origin(west, north, step, step)
    spaces, traffic, buildings, water, play = [], [], [], [], []
    for item in data['features']:
        layer, p = item['layer'], item['properties']
        kind, sub = p.get('class'), p.get('subclass')
        if layer == 'road':
            if p.get('brunnel') == 'tunnel' or p.get('layer', 0) < 0:
                continue
            line = LineString(item['points'])
            if kind == 'path' and sub in ['pedestrian', 'footway', 'path']:
                spaces.append(line.buffer(4 if sub == 'pedestrian' else 3, quad_segs=2))
            elif kind in WIDTHS or sub in ['tram', 'cycleway', 'steps'] or (kind or '').endswith('_construction'):
                width = WIDTHS.get(kind, 3)
                traffic.append(line.buffer(width / 2, quad_segs=2))
            continue
        polygon = Polygon(item['rings'][0], item['rings'][1:])
        if not polygon.is_valid:
            polygon = make_valid(polygon)
        if layer == 'building' and p.get('render_min_height', 0) <= 1.2:
            buildings.append(polygon)
        elif layer == 'water':
            water.append(polygon)
        elif layer == 'landuse' and kind == 'playground':
            play.append(polygon)
            spaces.append(polygon)
        elif ((layer == 'landcover' and (sub in ['park', 'recreation_ground', 'village_green'] or
                                         kind == 'sand')) or
              (layer == 'transportation' and sub in ['pedestrian', 'footway'])):
            spaces.append(polygon)
        elif layer == 'landuse' and kind in ['industrial', 'railway', 'military', 'track', 'pitch']:
            traffic.append(polygon)

    # Keep one site per distinct location at the inventory layer's precision.
    points = {}
    for x, y, row in benches(bounds):
        key = round(x * 8), round(y * 8)
        area = title(row['nom_barri'])
        if area == 'Diagonal Mar i el Front Marítim del Pob':
            area = 'Diagonal Mar i el Front Marítim del Poblenou'
        points[key] = [*key, street(row['nom_carrer'].strip()), area]
        spaces.append(Point(x, y).buffer(6, quad_segs=4))
    for value, geometries in [(4, spaces), (3, traffic), (2, buildings), (1, water)]:
        rasterize(geometries, out=ground, transform=transform, default_value=value)
    ground.tofile(work / 'mask.bin')

    def polygons(geom):
        if geom.geom_type == 'Polygon' and not geom.is_empty:
            yield [list(r.coords)[:-1] for r in [geom.exterior, *geom.interiors]]
        else:
            for part in getattr(geom, 'geoms', []):
                yield from polygons(part)

    with (work / 'walks.json').open('w') as f:
        json.dump({'bounds': bounds, 'step': step, 'seats': list(points.values()),
                   'playgrounds': list(polygons(union_all(play, grid_size=.001))),
                   'avoid': [p for geom in traffic for p in polygons(geom)]},
                  f, separators=(',', ':'))
    print('Pedestrian samples before clipping', np.sum(ground == 4),
          'Distinct bench locations', len(points), flush=True)
