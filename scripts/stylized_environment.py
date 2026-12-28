"""Batched, illustrative Mediterranean street and beach furniture.

These meshes are original procedural assets, not a survey of actual objects.
Placement follows mapped surfaces and rejects building footprints and water.
The public function is deliberately independent of bpy so it can be checked
before expensive Blender scene builds.
"""
import math
import random
import weakref
from collections import Counter, defaultdict


GROUP = 'Stylized waterfront details'
# One scene build passes the same batch callback for adjacent focus regions.
# Weak keys preserve collision reservations across those calls without keeping
# finished scene builders alive or mixing separate build processes.
_SCENE_PLACEMENTS = weakref.WeakKeyDictionary()
_SCENE_REGIONS = weakref.WeakKeyDictionary()


def _inside(point, ring):
    x, y = point
    hit = False
    for a, b in zip(ring, ring[1:] + ring[:1]):
        if (a[1] > y) != (b[1] > y):
            if x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
                hit = not hit
    return hit


def _contains(point, rings):
    return _inside(point, rings[0]) and not any(_inside(point, r) for r in rings[1:])


def _area(ring):
    return abs(sum(a[0] * b[1] - b[0] * a[1]
                   for a, b in zip(ring, ring[1:] + ring[:1]))) / 2


class _SurfaceIndex:
    """Small local grid; feature edges and holes remain authoritative."""
    def __init__(self, features):
        self.cells = defaultdict(list)
        self.features = features
        for feature in features:
            rings = feature['rings']
            xs, ys = zip(*rings[0])
            for gx in range(math.floor(min(xs) / 80), math.floor(max(xs) / 80) + 1):
                for gy in range(math.floor(min(ys) / 80), math.floor(max(ys) / 80) + 1):
                    self.cells[gx, gy].append(rings)

    def has(self, point):
        return any(_contains(point, r) for r in self.cells.get(
            (math.floor(point[0] / 80), math.floor(point[1] / 80)), []))

    def fits(self, x, y, radius):
        return all(self.has((x + dx * radius, y + dy * radius))
                   for dx, dy in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1),
                                  (.707, .707), (.707, -.707), (-.707, .707), (-.707, -.707)])


class _Asset:
    def __init__(self, builder, x, y, angle=0):
        self.builder, self.x, self.y = builder, x, y
        self.cos, self.sin = math.cos(angle), math.sin(angle)

    def add(self, vertices, faces, mat):
        self.builder.add([(self.x + x * self.cos - y * self.sin,
                           self.y + x * self.sin + y * self.cos, z + .12)
                          for x, y, z in vertices], faces, mat)

    def box(self, x, y, z, width, depth, height, mat):
        a, b, c, d = x - width / 2, x + width / 2, y - depth / 2, y + depth / 2
        self.add([(a, c, z), (b, c, z), (b, d, z), (a, d, z),
                  (a, c, z + height), (b, c, z + height),
                  (b, d, z + height), (a, d, z + height)],
                 [(0, 3, 2, 1), (0, 1, 5, 4), (1, 2, 6, 5),
                  (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)], mat)

    def tube(self, a, b, radius, mat, sides=6, end_radius=None):
        dx, dy, dz = [b[i] - a[i] for i in range(3)]
        length = math.sqrt(dx * dx + dy * dy + dz * dz)
        if not length:
            return
        axis = [dx / length, dy / length, dz / length]
        ref = (1, 0, 0) if abs(axis[2]) > .9 else (0, 0, 1)
        u = [axis[1] * ref[2] - axis[2] * ref[1],
             axis[2] * ref[0] - axis[0] * ref[2],
             axis[0] * ref[1] - axis[1] * ref[0]]
        norm = math.sqrt(sum(v * v for v in u))
        u = [v / norm for v in u]
        v = [axis[1] * u[2] - axis[2] * u[1],
             axis[2] * u[0] - axis[0] * u[2],
             axis[0] * u[1] - axis[1] * u[0]]
        vertices = []
        for p, r in [(a, radius), (b, radius if end_radius is None else end_radius)]:
            for i in range(sides):
                angle = i * math.tau / sides
                vertices.append(tuple(p[j] + r * (u[j] * math.cos(angle) + v[j] * math.sin(angle))
                                      for j in range(3)))
        faces = [(i, (i + 1) % sides, sides + (i + 1) % sides, sides + i) for i in range(sides)]
        faces.extend([tuple(reversed(range(sides))), tuple(range(sides, sides * 2))])
        self.add(vertices, faces, mat)


def build_environment(source, *, xy, material, batch, pilot_bounds, record_tree=None):
    """Add reusable original meshes and return actual placed-asset counts.

    `batch` supplies a builder whose add(vertices, faces, materials) appends
    world-space local-metre geometry. Root flushes that geometry into Blender.
    """
    mats = {
        'trunk': material('Illustrative palm trunks · honey brown', (.34, .23, .12)),
        'leaf': material('Illustrative palms · deep olive', (.17, .35, .20)),
        'leaf_light': material('Illustrative palms · sunlit green', (.29, .46, .22)),
        'crown': material('Illustrative park canopy · sage', (.32, .44, .25)),
        'crown_dark': material('Illustrative park canopy · olive', (.23, .36, .20)),
        'wood': material('Illustrative timber · warm cedar', (.48, .29, .13)),
        'metal': material('Illustrative street furniture · charcoal', (.085, .14, .15), .5, .15),
        'cream': material('Illustrative waterfront paint · warm white', (.91, .87, .73)),
        'aqua': material('Illustrative beach fabric · turquoise', (.11, .57, .59)),
        'orange': material('Illustrative beach fabric · saffron', (.93, .52, .14)),
        'coral': material('Illustrative beach fabric · coral', (.79, .30, .20)),
        'lamp': material('Illustrative lamp glass · warm ivory', (.99, .87, .55), .25),
        'hut': material('Illustrative lifeguard hut · sea blue', (.18, .48, .57)),
    }
    x0, y0, x1, y1 = pilot_bounds
    local = []
    for f in source['features']:
        if not f.get('rings'):
            continue
        xs, ys = zip(*f['rings'][0])
        if max(xs) < x0 - 20 or min(xs) > x1 + 20 or max(ys) < y0 - 20 or min(ys) > y1 + 20:
            continue
        local.append(f)
    buildings = _SurfaceIndex([f for f in local if f['layer'] == 'building'])
    water = _SurfaceIndex([f for f in local if f['layer'] == 'water'])
    parks = _SurfaceIndex([f for f in local if f['layer'] == 'landcover'
                           and f['properties'].get('class') in ['grass', 'wood']])
    beach_features = [f for f in local if f['layer'] == 'landcover'
                      and f['properties'].get('class') == 'sand' and _area(f['rings'][0]) > 1200]
    beaches = _SurfaceIndex(beach_features)
    # Coplanar road surfaces were unioned by material and height: their original
    # class/subclass belongs to just the first contributing feature. The stable
    # paving and Z fields identify the merged pedestrian surface faithfully.
    paths = _SurfaceIndex([f for f in local if
                          (f['layer'] == 'road_surface'
                           and f['properties'].get('model_material') == 'paving'
                           and f['properties'].get('model_z', 0) < .17)
                          or (f['layer'] == 'transportation'
                              and f['properties'].get('class') == 'path'
                              and f['properties'].get('subclass') in ['pedestrian', 'footway', 'path']
                              and f['properties'].get('brunnel') != 'tunnel')])
    traffic = _SurfaceIndex([f for f in local if f['layer'] == 'road_surface'
                            and f['properties'].get('model_material') == 'asphalt'])
    pier_features = [f for f in local if f['layer'] in ['transportation', 'road_surface']
                     and f['properties'].get('class') == 'pier']
    piers = _SurfaceIndex(pier_features)
    stats = Counter()
    try:
        occupied = _SCENE_PLACEMENTS.setdefault(batch, defaultdict(list))
        completed_regions = _SCENE_REGIONS.setdefault(batch, [])
    except TypeError:
        # A non-weak-referenceable callback can still build one region safely.
        occupied = defaultdict(list)
        completed_regions = []
    rng = random.Random(20260905)

    def clear(x, y, radius):
        if not (x0 + radius <= x <= x1 - radius and y0 + radius <= y <= y1 - radius):
            return False
        # Later adjacent-region calls leave the already detailed pilot intact.
        # This also makes an accidental repeat of one region idempotent.
        if any(a <= x <= c and b <= y <= d for a, b, c, d in completed_regions):
            return False
        for dx, dy in [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1),
                       (.707, .707), (.707, -.707), (-.707, .707), (-.707, -.707)]:
            point = x + dx * radius, y + dy * radius
            if buildings.has(point) or water.has(point) or traffic.has(point):
                return False
        gx, gy = math.floor(x / 20), math.floor(y / 20)
        for i in range(gx - 1, gx + 2):
            for j in range(gy - 1, gy + 2):
                if any(math.hypot(x - px, y - py) < radius + r for px, py, r in occupied[i, j]):
                    return False
        return True

    def reserve(x, y, radius):
        occupied[math.floor(x / 20), math.floor(y / 20)].append((x, y, radius))

    def asset(x, y, angle=0):
        return _Asset(batch(GROUP, x, y), x, y, angle)

    def palm(x, y, height, angle):
        if record_tree:
            record_tree(x, y, height + .8, 3.2, True)
        a = asset(x, y, angle)
        previous = (0, 0, .18)
        for k in range(1, 6):
            t = k / 5
            point = (.45 * t * t, .15 * t, .18 + height * t)
            a.tube(previous, point, .24 - k * .018, mats['trunk'], 7, .22 - k * .018)
            previous = point
        cx, cy, top = previous
        for k in range(9):
            theta = k * math.tau / 9
            length = 3.1 + (k % 3) * .27
            vertices = []
            for i in range(5):
                t = i / 4
                distance = length * t
                width = .44 * math.sin(math.pi * t) + .025
                z = top + 1.2 * math.sin(t * math.pi) - 1.20 * t
                for side in [-1, 0, 1]:
                    vertices.append((cx + math.cos(theta) * distance - math.sin(theta) * width * side,
                                     cy + math.sin(theta) * distance + math.cos(theta) * width * side,
                                     z + (.13 if side == 0 else 0)))
            faces = []
            for i in range(4):
                p = i * 3
                faces.extend([(p, p + 3, p + 4, p + 1), (p + 1, p + 4, p + 5, p + 2)])
            a.add(vertices, faces, mats['leaf_light'] if k % 3 == 0 else mats['leaf'])
        stats['illustrative_palms'] += 1

    def tree(x, y, size):
        if record_tree:
            record_tree(x, y, 7.2 * size, 2.7 * size, False)
        a = asset(x, y)
        a.tube((0, 0, .16), (0, 0, 4.6 * size), .26 * size, mats['trunk'], 7, .17 * size)
        vertices = []
        for level, radius in [(2.8, .65), (3.6, 2.2), (5.1, 2.7), (6.5, 1.9), (7.2, .25)]:
            for i in range(9):
                theta = i * math.tau / 9 + (level % 1) * .4
                vertices.append((math.cos(theta) * radius * size, math.sin(theta) * radius * size, level * size))
        faces, face_mats = [], []
        for j in range(4):
            for i in range(9):
                faces.append((j * 9 + i, j * 9 + (i + 1) % 9,
                              (j + 1) * 9 + (i + 1) % 9, (j + 1) * 9 + i))
                face_mats.append(mats['crown_dark'] if i % 4 == 0 else mats['crown'])
        faces.extend([tuple(reversed(range(9))), tuple(range(36, 45))])
        face_mats.extend([mats['crown_dark'], mats['crown']])
        a.add(vertices, faces, face_mats)
        stats['illustrative_park_trees'] += 1

    def bench(x, y, angle):
        a = asset(x, y, angle)
        for px in [-.78, .78]:
            for py in [-.21, .21]:
                a.box(px, py, .18, .07, .07, .42, mats['metal'])
            a.box(px, .24, .52, .06, .06, .54, mats['metal'])
            a.box(px, 0, .77, .065, .56, .06, mats['metal'])
        for py in [-.18, 0, .18]:
            a.box(0, py, .58, 1.9, .145, .06, mats['wood'])
        for z in [.78, .95]:
            a.box(0, .26, z, 1.9, .065, .13, mats['wood'])
        stats['illustrative_benches'] += 1

    def lamp(x, y, angle):
        a = asset(x, y, angle)
        a.tube((0, 0, .16), (0, 0, .40), .21, mats['metal'], 8)
        a.tube((0, 0, .38), (0, 0, 5.7), .085, mats['metal'], 6, .05)
        a.tube((0, 0, 5.6), (.65, 0, 5.7), .055, mats['metal'])
        a.box(.63, 0, 5.5, .57, .36, .10, mats['lamp'])
        a.box(.63, 0, 5.61, .63, .40, .08, mats['metal'])
        stats['illustrative_promenade_lamps'] += 1

    def umbrella(x, y, index):
        a = asset(x, y, -.50)
        color = mats[['aqua', 'orange', 'coral'][index % 3]]
        a.tube((0, 0, .15), (0, 0, 2.72), .035, mats['wood'])
        vertices = [(0, 0, 2.85)]
        for radius, z in [(.92, 2.68), (1.72, 2.34), (1.72, 2.21)]:
            vertices.extend([(math.cos(i * math.tau / 10) * radius,
                              math.sin(i * math.tau / 10) * radius, z) for i in range(10)])
        faces, colors = [], []
        for i in range(10):
            j = (i + 1) % 10
            faces.extend([(0, 1 + i, 1 + j), (1 + i, 11 + i, 11 + j, 1 + j),
                          (11 + i, 21 + i, 21 + j, 11 + j)])
            colors.extend([color if i % 2 else mats['cream']] * 3)
        a.add(vertices, faces, colors)
        for side in [-1, 1]:
            px = side * .96
            a.box(px, -.6, .46, .66, 1.32, .065, mats['cream'])
            a.add([(px - .33, .04, .46), (px + .33, .04, .46),
                   (px + .33, .49, 1.05), (px - .33, .49, 1.05)], [(0, 1, 2, 3)], color)
            for py in [-1.10, -.10]:
                a.tube((px - .25, py, .18), (px - .25, py, .46), .027, mats['metal'])
                a.tube((px + .25, py, .18), (px + .25, py, .46), .027, mats['metal'])
        stats['illustrative_beach_umbrellas'] += 1
        stats['illustrative_beach_loungers'] += 2

    def lifeguard_hut(x, y):
        a = asset(x, y, -.50)
        for px in [-1.35, 1.35]:
            for py in [-1.10, 1.10]:
                a.box(px, py, .15, .19, .19, 1.75, mats['cream'])
        a.box(0, -.10, 1.85, 3.25, 3.6, .20, mats['wood'])
        a.box(0, .36, 2.05, 2.85, 2.36, 1.8, mats['hut'])
        a.box(0, -.83, 2.67, 1.90, .05, .80, mats['metal'])
        a.box(0, -.88, 2.63, 2.08, .13, .065, mats['cream'])
        for px in [-1.46, 1.46]:
            a.box(px, .30, 2.67, .07, 1.30, .78, mats['metal'])
            a.box(px, .30, 2.62, .13, 1.45, .07, mats['cream'])
        a.box(0, .20, 3.88, 3.6, 3.2, .15, mats['cream'])
        for px in [-1.46, 0, 1.46]:
            a.box(px, -1.64, 2.04, .065, .065, .81, mats['cream'])
        a.box(0, -1.64, 2.82, 3.0, .07, .065, mats['cream'])
        for step in range(6):
            a.box(0, -2.0 - step * .31, 1.7 - step * .26, 1.08, .33, .13, mats['wood'])
        a.tube((1.18, 1.16, 3.98), (1.18, 1.16, 5.7), .035, mats['cream'])
        a.add([(1.18, 1.16, 5.7), (2.12, 1.16, 5.48), (1.18, 1.16, 5.18)], [(0, 1, 2)], mats['coral'])
        stats['illustrative_lifeguard_huts'] += 1

    # Mapped parks: a gently offset grove, with large trees kept off footprints.
    for row, y in enumerate(range(math.ceil(y0 / 17) * 17, math.floor(y1), 17)):
        for x in range(math.ceil(x0 / 17) * 17, math.floor(x1), 17):
            px, py = x + (row % 2) * 6 + rng.uniform(-2, 2), y + rng.uniform(-2, 2)
            if parks.fits(px, py, 3.6) and clear(px, py, 4.2):
                if (stats['illustrative_park_trees'] + stats['illustrative_palms']) % 4 == 0:
                    palm(px, py, 7.1 + rng.random() * 1.8, rng.random() * math.tau)
                else:
                    tree(px, py, .86 + rng.random() * .35)
                reserve(px, py, 4.2)
                # Use total trees; palms also count toward the local grove cap.
                if stats['illustrative_park_trees'] + stats['illustrative_palms'] >= 330:
                    break
        if stats['illustrative_park_trees'] + stats['illustrative_palms'] >= 330:
            break

    # A coherent promenade route near the mapped beachfront; choose only points
    # that actually fall on broad pedestrian paving. Landward offset keeps the
    # furniture out of the swim zone even where source surfaces overlap.
    routes = [
        # Barceloneta beach promenade.
        [xy(2.18915, 41.3709), xy(2.18975, 41.3742), xy(2.19135, 41.3772),
         xy(2.19403, 41.3813), xy(2.19602, 41.3851)],
        # Passeig de Joan de Borbo / Port Vell quay.
        [xy(2.1881, 41.3748), xy(2.1878, 41.3770), xy(2.1874, 41.3786),
         xy(2.1869, 41.3800), xy(2.1857, 41.3820)],
        # Port Olimpic and Bogatell: activated only when a subsequent focus
        # region includes these mapped pedestrian surfaces.
        [xy(2.1980, 41.3852), xy(2.1992, 41.3889), xy(2.2022, 41.3914),
         xy(2.2052, 41.3944), xy(2.2090, 41.3974), xy(2.2120, 41.4000)],
    ]
    placement_index = 0
    for start, end in [(a, b) for route in routes for a, b in zip(route, route[1:])]:
        dx, dy = end[0] - start[0], end[1] - start[1]
        length = math.hypot(dx, dy)
        ux, uy = dx / length, dy / length
        for distance in range(0, int(length), 14):
            center_x, center_y = start[0] + ux * distance, start[1] + uy * distance
            found = None
            for shift in [0, 4, -4, 8, -8, 12, -12, 18, -18, 25, -25, 32, -32, 42, -42]:
                px, py = center_x - uy * shift, center_y + ux * shift
                # A palm trunk occupies well under 1m; its fronds can extend
                # over paving. Larger clearance still protects actual buildings
                # and traffic instead of requiring the full crown on a path.
                if paths.fits(px, py, 1.0) and clear(px, py, 3.9):
                    found = px, py
                    break
            if found is None:
                continue
            px, py = found
            heading = math.atan2(uy, ux)
            if placement_index % 3 == 0:
                palm(px, py, 8.3 + (placement_index % 4) * .30, heading)
                reserve(px, py, 3.9)
            elif placement_index % 3 == 1:
                lamp(px, py, heading)
                reserve(px, py, 1.2)
            else:
                bench(px, py, heading)
                reserve(px, py, 1.6)
            placement_index += 1

    # Beach cabanas are aligned with the coast, not distributed randomly.
    # Leave generous public gaps, then add a few representative watch huts.
    along = (.49, .872)
    across = (.872, -.49)
    corners = [(x0, y0), (x0, y1), (x1, y0), (x1, y1)]
    us = [x * along[0] + y * along[1] for x, y in corners]
    vs = [x * across[0] + y * across[1] for x, y in corners]
    beach_candidates = []
    for u in range(math.floor(min(us) / 24) * 24, math.ceil(max(us)), 24):
        # Every fifth row is an access corridor.
        if (u // 24) % 5 == 0:
            continue
        for v in range(math.floor(min(vs) / 18) * 18, math.ceil(max(vs)), 18):
            px, py = u * along[0] + v * across[0], u * along[1] + v * across[1]
            if beaches.fits(px, py, 5) and clear(px, py, 4.0):
                beach_candidates.append((px, py))
    # Spread a bounded furniture budget over the entire coastline instead of
    # exhausting it on the southernmost beach first.
    chosen = [beach_candidates[math.floor(i * len(beach_candidates) / min(180, len(beach_candidates)))]
              for i in range(min(180, len(beach_candidates)))]
    for px, py in chosen:
        umbrella(px, py, stats['illustrative_beach_umbrellas'])
        reserve(px, py, 4.0)
    for lon, lat in [(2.19135, 41.3756), (2.19364, 41.3797), (2.19582, 41.3836),
                     (2.2052, 41.3923), (2.2079, 41.3949), (2.2117, 41.3980)]:
        cx, cy = xy(lon, lat)
        found = None
        for radius in [0, 10, 20, 30, 45, 60]:
            for angle in range(0, 360, 45):
                px = cx + math.cos(math.radians(angle)) * radius
                py = cy + math.sin(math.radians(angle)) * radius
                if beaches.fits(px, py, 5.3) and clear(px, py, 6.5):
                    found = px, py
                    break
            if found:
                break
        if found:
            lifeguard_hut(*found)
            reserve(*found, 6.5)

    # Cleats/bollards follow mapped pier edges. No new pier is invented.
    used_pier_points = set()
    for f in pier_features:
        ring = f['rings'][0]
        for start, end in zip(ring, ring[1:] + ring[:1]):
            dx, dy = end[0] - start[0], end[1] - start[1]
            length = math.hypot(dx, dy)
            if length < 16:
                continue
            ux, uy = dx / length, dy / length
            for distance in range(6, int(length) - 4, 14):
                # Test both sides of the edge, retaining the mapped pier side.
                for sign in [-1, 1]:
                    px = start[0] + ux * distance - uy * .8 * sign
                    py = start[1] + uy * distance + ux * .8 * sign
                    key = round(px / 6), round(py / 6)
                    if key in used_pier_points or not piers.fits(px, py, .45) or not clear(px, py, .48):
                        continue
                    a = asset(px, py, math.atan2(uy, ux))
                    a.box(0, 0, .19, .55, .44, .06, mats['metal'])
                    a.tube((0, 0, .25), (0, 0, .72), .11, mats['metal'], 8)
                    a.tube((-.25, 0, .66), (.25, 0, .66), .075, mats['metal'])
                    reserve(px, py, .48)
                    used_pier_points.add(key)
                    stats['illustrative_mooring_bollards'] += 1
                    break
                if stats['illustrative_mooring_bollards'] >= 140:
                    break
            if stats['illustrative_mooring_bollards'] >= 140:
                break
        if stats['illustrative_mooring_bollards'] >= 140:
            break

    stats['illustrative_environment_total'] = sum(stats.values())
    completed_regions.append(tuple(pilot_bounds))
    return dict(stats)
