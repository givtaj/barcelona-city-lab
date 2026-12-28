"""Estimate relative daytime foot traffic on mapped walking routes. See docs/shade-data.md."""
import csv
import gzip
import json
import math

import numpy as np
import shapely as sh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

DATA = 'https://opendata-ajuntament.barcelona.cat/data/dataset/'
SOURCES = {
    'cens-locals-planta-baixa-act-economica.csv': (
        DATA + 'fe177673-0f83-42e7-b35a-ddea901be8bc/resource/38babeec-5c47-43d3-84e7-b13a4b89004f/'
        'download/241021_censcomercialbcn_opendata_2024_v5.csv',
        'b3517720f009b8d4fe2a51251fa48c3d66054dbb7bb27faf9014a1a3b5b752b6',
    ),
    'transports.csv': (
        DATA + 'e0c34739-823f-470d-8045-e10f28e80f2d/resource/e07dec0d-4aeb-40f3-b987-e1f35e088ce2/download',
        '721869b031cf501af79ff6d182761171b8e79b043411cdaae35e7bcb42636671',
    ),
    'estacions-bus.csv': (
        DATA + 'd395e808-697d-4722-8eb9-b672a8ba0916/resource/2d190658-93ac-4c43-a23f-c5d313b1ae9c/download',
        '0c91299ef2f4a5ca454c5f79f5ee6aaf8b9ffce543c14cf23af6fb12b6212f02',
    ),
}


def network(features):
    # Split at actual junctions. Keep steps for routing, never for a roof.
    lines = []
    for item in features:
        if item['layer'] != 'road':
            continue
        p = item['properties']
        if (p.get('class') == 'path' and p.get('subclass') in ['footway', 'pedestrian', 'path', 'steps']
                and not p.get('brunnel') and not p.get('indoor') and not p.get('level')
                and not p.get('layer') and p.get('access') not in ('no', 'private')
                and p.get('foot') not in ('no', 'private', 'customers', 'destination')):
            lines.append(sh.LineString(item['points']))
    merged = sh.line_merge(sh.union_all(lines, grid_size=.1))
    paths = np.array(merged.geoms)
    lengths = sh.length(paths)
    # Each link has its own midpoint nodes even when two streets have
    # identical endpoints. Keep the along-path distance for curved links.
    count = np.maximum(1, np.rint(lengths / 24).astype(int))
    link = np.repeat(np.arange(len(paths)), count)
    spacing = lengths / count
    centers = (np.arange(len(link)) - np.repeat(np.cumsum(count) - count, count) + .5) * spacing[link]
    middle = sh.get_coordinates(sh.line_interpolate_point(paths[link], centers))
    endpoints, ends = np.unique(np.vstack((sh.get_coordinates(sh.get_point(paths, 0)),
                                          sh.get_coordinates(sh.get_point(paths, -1)))),
                                axis=0, return_inverse=True)
    coords = np.vstack((middle, endpoints))
    left = np.arange(len(middle))
    first = np.cumsum(count) - count
    last = first + count - 1
    right = left + 1
    right[last] = ends[len(paths):] + len(middle)
    dist = spacing[link].copy()
    dist[last] /= 2
    i = np.concatenate((left, first))
    j = np.concatenate((right, ends[:len(paths)] + len(middle)))
    weights = np.concatenate((dist, spacing / 2))
    graph = coo_matrix((weights, (i, j)), shape=(len(coords), len(coords))).tocsr()
    graph = graph.maximum(graph.T)
    # Disconnected courtyards/isolated pieces cannot support a through-flow estimate.
    _, ids = connected_components(graph, directed=False)
    connected = ids == np.bincount(ids).argmax()
    print(len(paths), 'links,', len(middle), 'sections,',
          round(spacing[link][connected[:len(middle)]].sum() / 1000, 1), 'km connected', flush=True)
    return graph, coords, connected, paths[link], centers, spacing[link]


def endpoints(features, coords, connected, checked, xy):
    nodes = np.flatnonzero(connected)
    tree = cKDTree(coords[nodes])

    def snap(name, positions, weights, radius):
        distance, idx = tree.query(positions)
        keep = distance <= radius
        print(name, int(keep.sum()), 'matched to network', flush=True)
        mass = np.bincount(nodes[idx[keep]], weights=weights[keep], minlength=len(coords))
        if not mass.sum():
            raise ValueError('Missing walking demand inputs: ' + name)
        return mass / mass.sum()

    # Built floor space is a proxy for origins (homes, workplaces, etc.).
    buildings, floors = [], []
    for item in features:
        if item['layer'] == 'building':
            p = item['properties']
            height = p.get('render_height', 12) - p.get('render_min_height', 0)
            if height > 0:
                buildings.append(sh.Polygon(item['rings'][0], item['rings'][1:]))
                floors.append(max(1, height / 3))
    buildings = np.array(buildings)
    space = np.clip(sh.area(buildings) * floors, 0, 10000)
    built = snap('Building parts', sh.get_coordinates(sh.centroid(buildings)), space, 65)

    def rows(name):
        with checked(name, SOURCES[name]).open(encoding='utf-8-sig') as f:
            yield from csv.DictReader(f)

    shops = [xy(float(r['Longitud']), float(r['Latitud']))
             for r in rows('cens-locals-planta-baixa-act-economica.csv')
             if r['Codi_Principal_Activitat'] == '1' and r['SN_Carrer'] == 'Si']
    active = snap('Active street premises', shops, np.ones(len(shops)), 40)

    def stops(name, mode):
        points = sorted({xy(float(r['LONGITUD']), float(r['LATITUD'])) for r in rows(name)
                         if r['NOM_CAPA'] in mode})
        return snap(name, points, np.ones(len(points)), 45)

    bus = stops('estacions-bus.csv', ['Autobusos diürns'])
    rail = stops('transports.csv', ['Metro i línies urbanes FGC', 'RENFE',
                                    'Ferrocarrils Generalitat (FGC)', 'Tramvia'])
    # Explicit planning scenario. Equal total weight for bus and rail, so a
    # single rail entrance represents more trips than a single bus stop.
    transit = (rail + bus) / 2
    return .6 * built + .4 * transit, .6 * active + .2 * transit + .2 * built


def traffic(graph, origins, destinations):
    # Distribute each origin over nearby destinations, favouring short
    # walking trips. Accumulate trip weights up each shortest-path tree
    # rather than materialising every pair of routes.
    flow = np.zeros_like(origins)
    starts = np.flatnonzero(origins)
    for begin in range(0, len(starts), 24):
        batch = starts[begin:begin + 24]
        distances, parents = dijkstra(graph, indices=batch, limit=1000, return_predecessors=True)
        for start, distance, parent in zip(batch, distances, parents):
            reachable = np.flatnonzero(parent >= 0)
            trips = np.zeros_like(flow)
            dest = reachable[distance[reachable] >= 50]
            trips[dest] = destinations[dest] * np.exp(-distance[dest] / 350)
            if not trips.sum():
                continue
            trips *= origins[start] / trips.sum()
            for node in reachable[np.argsort(-distance[reachable])]:
                trips[parent[node]] += trips[node]
            flow += trips
    # Damp single-link spikes caused by routing ties and snapped origins.
    adjacency = graph.sign()
    degree = adjacency.sum(axis=1).A1
    for _ in range(2):
        flow = .5 * (flow + (adjacency @ flow) / degree)
    return flow


def survey(work, lines, centers, lengths, flow):
    # Store twentieths of the length-weighted network mean. Zero is
    # reserved for missing evidence, including disconnected paths.
    valid = flow > 0
    mean = np.average(flow[valid], weights=lengths[valid])
    rates = np.where(valid, np.clip(np.rint(flow * 20 / mean), 1, 255), 0).astype('uint8')
    data = json.loads((work / 'walks.json').read_text())
    west, south, east, north = data['bounds']
    step = data['step']
    shape = (math.ceil((north - south) / step), math.ceil((east - west) / step))
    mask = np.fromfile(work / 'mask.bin', 'uint8').reshape(shape)
    # Attach a heatmap cell to the closest piece of route within 4 m,
    # approximating its centreline with samples at most 2 m apart.
    count = np.ceil(lengths / 2).astype(int)
    index = np.repeat(np.arange(len(lines)), count)
    offset = np.arange(len(index)) - np.repeat(np.cumsum(count) - count, count) + .5
    ds = centers[index] + (offset / count[index] - .5) * lengths[index]
    walk = sh.get_coordinates(sh.line_interpolate_point(lines[index], ds))
    y, x = np.where(mask == 4)
    d, closest = cKDTree(walk).query(np.column_stack((west + step * (x + .5), north - step * (y + .5))))
    field = np.zeros_like(mask)
    field[y, x] = np.where(d <= 4, rates[index[closest]], 0)
    field.tofile(work / 'flow.bin')

    # Ten one-metre intervals along a continuous route. Avoid switchbacks,
    # corners, and traffic or building exclusions before the exact 3D checks.
    ids = np.flatnonzero(valid & (lengths >= 10))
    distances = centers[ids, None] + np.arange(10) - 4.5
    pts = sh.line_interpolate_point(lines[ids, None], distances)
    xy = np.stack((sh.get_x(pts), sh.get_y(pts)), axis=-1)
    xy = np.rint(xy * 8).astype(int)
    col = np.floor((xy[:, :, 0] / 8 - west) / step).astype(int)
    row = np.floor((north - xy[:, :, 1] / 8) / step).astype(int)
    keep = (np.all(mask[row, col] == 4, axis=1)
            & (np.linalg.norm(xy[:, -1] - xy[:, 0], axis=1) >= 8.5 * 8))
    # Labels describe the vicinity only. Never copy individual POI details.
    seats = [r for r in data['seats'] if r[2]]
    labels = cKDTree([s[:2] for s in seats])
    nearby, label = labels.query(xy[keep].mean(axis=1))
    routes = []
    for i, coords, distance, k in zip(ids[keep], xy[keep], nearby, label):
        street, area = seats[k][2:] if distance <= 200 * 8 else ('', '')
        routes.append([int(rates[i]), street, area, *coords.ravel().tolist()])
    (work / 'routes.json').write_text(json.dumps(routes, separators=(',', ':')))
    print(np.count_nonzero(field), 'sampled cells,', len(routes), 'walking sections', flush=True)


def walking_routes(source, work, checked, xy):
    with gzip.open(source, 'rt') as f:
        features = json.load(f)['features']
    graph, coords, connected, lines, centers, lengths = network(features)
    origins, destinations = endpoints(features, coords, connected, checked, xy)
    flow = traffic(graph, origins, destinations)
    survey(work, lines, centers, lengths, flow[:len(lines)])
