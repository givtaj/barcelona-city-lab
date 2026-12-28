"""Create real Blender meshes from the recorded Barcelona geographic extract.

Run: blender --background --factory-startup --python scripts/build-barcelona-blender.py
This is a mapped geometric model with procedural materials, not photogrammetry.
"""
import bpy
import gzip
import json
import math
import sys
from collections import Counter
from pathlib import Path
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from stylized_architecture import facade_materials, build_architecture
from stylized_environment import build_environment
PILOT_ONLY = '--pilot' in sys.argv
OUT = ROOT / 'models'
WEB = ROOT / 'public/models/barcelona'
OUT.mkdir(exist_ok=True)
WEB.mkdir(parents=True, exist_ok=True)
source = json.load(gzip.open(OUT / 'source/blender-input.json.gz', 'rt'))
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1
scene['origin_wgs84'] = source['origin']
scene['source_release'] = source['tileRelease']
scene['fidelity'] = 'Stylized contemporary Barcelona. Mapped footprints and approximate heights; authored facade atlases; illustrative architectural details, vegetation, beach props and boats; flat elevation.'

collections = {}
for name in ['Buildings', 'Ground and coastline', 'Beaches and parks', 'Streets and quays', 'Illustrative boats', 'Cameras and lighting']:
    collection = bpy.data.collections.new(name)
    scene.collection.children.link(collection)
    collections[name] = collection

materials = []
def material(name, color, roughness=0.8, metallic=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    materials.append(m)
    return len(materials) - 1

WALL = material('Procedural warm limestone facades', (0.68, 0.61, 0.49))
ROOFS = [material('Procedural roof ' + str(i + 1), c) for i, c in enumerate([
    (0.46, 0.28, 0.19), (0.63, 0.43, 0.30), (0.55, 0.49, 0.39), (0.66, 0.61, 0.49)])]
GROUND = material('Warm city ground - no terrain survey', (0.56, 0.53, 0.43))
WATER = material('Mediterranean turquoise water', (0.045, 0.34, 0.38), 0.23, 0.16)
SAND = material('Mediterranean beach sand', (0.85, 0.73, 0.49))
PARK = material('Parks and planted ground', (0.30, 0.42, 0.20))
ROAD = material('Road asphalt', (0.26, 0.28, 0.27))
PAVING = material('Promenade limestone', (0.70, 0.66, 0.53))
WHITE = material('Illustrative boat hull', (0.88, 0.90, 0.86), 0.35)
DECK = material('Illustrative teak deck', (0.45, 0.27, 0.13))
GLASS = material('Illustrative cabin glass', (0.025, 0.075, 0.10), 0.20, 0.35)
FACADES = facade_materials(material,materials,OUT/'textures')

class MeshBatch:
    def __init__(self):
        self.vertices, self.faces, self.materials, self.uvs = [], [], [], []
    def add(self, vertices, faces, mat, uvs=None):
        offset = len(self.vertices)
        self.vertices.extend(vertices)
        self.faces.extend(tuple(offset + i for i in f) for f in faces)
        self.materials.extend([mat] * len(faces) if isinstance(mat, int) else mat)
        if uvs is None:
            self.uvs.extend((0,0) for f in faces for _ in f)
        else:
            self.uvs.extend(uv for face in uvs for uv in face)
    def flush(self, name, group):
        if not self.vertices:
            return None
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        collections[group].objects.link(obj)
        for m in materials:
            mesh.materials.append(m)
        mesh.polygons.foreach_set('material_index', self.materials)
        uv_layer=mesh.uv_layers.new(name='Architectural UV')
        uv_layer.data.foreach_set('uv',[v for uv in self.uvs for v in uv])
        self.vertices, self.faces, self.materials, self.uvs = [], [], [], []
        return obj

batches = {}
def batch(group, x=0, y=0):
    if group not in collections:
        collection=bpy.data.collections.new(group)
        scene.collection.children.link(collection)
        collections[group]=collection
    key = (group, math.floor(x / 700), math.floor(y / 700))
    if key not in batches:
        batches[key] = MeshBatch()
    return batches[key]

def center(f):
    v = f['vertices']
    return sum(v[::2]) / (len(v) / 2), sum(v[1::2]) / (len(v) / 2)

def surface(f, z, mat, group):
    v = f['vertices']
    xy = center(f)
    batch(group, *xy).add([(v[i], v[i+1], z) for i in range(0, len(v), 2)],
                         [tuple(f['triangles'][i:i+3]) for i in range(0, len(f['triangles']), 3)], mat)

def xy(lon, lat):
    d = math.pi / 180
    return ((lon - source['origin'][0]) * d * 6378137 * math.cos(source['origin'][1] * d),
            (lat - source['origin'][1]) * d * 6378137)

stats = Counter()
print('BUILDING GEOMETRY', len(source['features']), flush=True)
for f in source['features']:
    layer, p = f['layer'], f['properties']
    if layer == 'building':
        raw = p.get('render_height')
        height = float(raw) if raw is not None else 12.0
        base = float(p.get('render_min_height', 0))
        if height <= base:
            stats['zero_height_parts_skipped'] += 1
            continue
        if raw is None:
            stats['fallback_12m_parts'] += 1
        v, triangles = f['vertices'], f['triangles']
        n = len(v) // 2
        vertices = [(v[i], v[i+1], base + 0.20) for i in range(0, len(v), 2)]
        vertices += [(v[i], v[i+1], height + 0.20) for i in range(0, len(v), 2)]
        faces, mats, uvs = [], [], []
        x, y = center(f)
        roof = ROOFS[(math.floor(x / 45) * 7 + math.floor(y / 45) * 3) % len(ROOFS)]
        for i in range(0, len(triangles), 3):
            a, b, c = triangles[i:i+3]
            faces.extend([(n+a, n+b, n+c), (c, b, a)])
            mats.extend([roof, WALL])
            uvs.extend([[(0,0)]*3,[(0,0)]*3])
        start = 0
        for ring in f['rings']:
            for i in range(len(ring)):
                a, b = start+i, start+(i+1) % len(ring)
                ax,ay=v[a*2],v[a*2+1]; bx,by=v[b*2],v[b*2+1]
                length=math.hypot(bx-ax,by-ay)
                bays=max(1,round(length/3))
                floors=max(1,round(height/3.1)); story=height/floors
                for bay_start in range(0,bays,3):
                    bay_end=min(bays,bay_start+3)
                    u0,u1=bay_start/bays,bay_end/bays
                    pa=(ax+(bx-ax)*u0,ay+(by-ay)*u0)
                    pb=(ax+(bx-ax)*u1,ay+(by-ay)*u1)
                    first=len(vertices)
                    vertices.extend([(pa[0],pa[1],base+.20),(pb[0],pb[1],base+.20),(pb[0],pb[1],height+.20),(pa[0],pa[1],height+.20)])
                    faces.append((first,first+1,first+2,first+3))
                    seed=math.floor(pa[0]/17)*3+math.floor(pa[1]/19)
                    # Illustrative district palettes, never claimed as surveyed facades.
                    lon=source['origin'][0]+x/(6378137*math.cos(math.radians(source['origin'][1])))*180/math.pi
                    lat=source['origin'][1]+y/6378137*180/math.pi
                    choices=([5,0,5,4,2] if 2.170<lon<2.181 and 41.379<lat<41.389
                             else [1,5,6,3] if lon>2.197 and lat>41.395
                             else [0,2,4,2,6] if lat>41.389 and lon<2.179
                             else [0,1,2,3,4,6])
                    style=choices[seed%len(choices)]
                    mats.append(FACADES[style])
                    uvs.append([(0,base/story),(bay_end-bay_start,base/story),(bay_end-bay_start,height/story),(0,height/story)])
            start += len(ring)
        batch('Buildings', x, y).add(vertices, faces, mats,uvs)
        stats['building_parts'] += 1
    elif layer == 'water':
        surface(f, 0.08, WATER, 'Ground and coastline')
        stats['water_polygons'] += 1
    elif layer == 'landcover':
        mat = SAND if p.get('class') == 'sand' else PARK
        surface(f, 0.13, mat, 'Beaches and parks')
        stats['sand_polygons' if mat == SAND else 'green_polygons'] += 1
    elif layer == 'transportation' and p.get('brunnel') != 'tunnel' and p.get('layer', 0) >= 0:
        surface(f, 0.16, PAVING, 'Streets and quays')
    elif layer == 'road_surface':
        surface(f, .24 if p['model_material']=='paving' else .145, PAVING if p['model_material']=='paving' else ROAD, 'Streets and quays')

x0, y0, x1, y1 = source['localBounds']
batch('Ground and coastline').add([(x0,y0,-0.05),(x1,y0,-0.05),(x1,y1,-0.05),(x0,y1,-0.05)], [(0,1,2,3)], GROUND)
def local_bounds(w,s,e,n):
    return (*xy(w,s),*xy(e,n))
pilot=local_bounds(2.178,41.371,2.1985,41.386)
regions=[('waterfront',pilot,2300)]
if not PILOT_ONLY:
    regions.extend([
        ('eixample',local_bounds(2.159,41.390,2.171,41.400),900),
        ('gotic',local_bounds(2.170,41.380,2.180,41.388),800),
        ('poblenou',local_bounds(2.195,41.398,2.207,41.410),800),
        ('olimpic',local_bounds(2.195,41.383,2.208,41.390),500),
    ])
stats.update(build_architecture(source,xy=xy,material=material,batch=batch,regions=regions))
environment=build_environment(source,xy=xy,material=material,batch=batch,pilot_bounds=pilot)
for key,value in environment.items():
    if isinstance(value,(int,float)):
        stats['waterfront_'+key]+=value
if not PILOT_ONLY:
    for label,bounds in [('east',local_bounds(2.196,41.383,2.220,41.412)),('city',local_bounds(2.154,41.388,2.179,41.405))]:
        detail=build_environment(source,xy=xy,material=material,batch=batch,pilot_bounds=bounds)
        for key,value in detail.items():
            if isinstance(value,(int,float)):
                stats[label+'_'+key]+=value
print('STYLIZED DETAILS',dict(stats),flush=True)
for (group, x, y), b in batches.items():
    obj = b.flush(f'{group} {x:+d} {y:+d}', group)
    if obj and group == 'Buildings':
        obj['source'] = 'OpenStreetMap / OpenFreeMap; approximate render heights'
print('CITY MESHES CREATED', dict(stats), flush=True)
del batches

def inside_ring(point, ring):
    x, y = point
    inside = False
    for a, b in zip(ring, ring[1:] + ring[:1]):
        if ((a[1] > y) != (b[1] > y)) and x < (b[0]-a[0]) * (y-a[1]) / (b[1]-a[1]) + a[0]:
            inside = not inside
    return inside

water_polygons = [f['rings'] for f in source['features'] if f['layer'] == 'water' and f['properties'].get('class') in ['ocean', 'dock']]
def on_water(point):
    return any(inside_ring(point, rings[0]) and not any(inside_ring(point, r) for r in rings[1:]) for rings in water_polygons)

def boat(name, x, y, heading, length):
    mesh = MeshBatch()
    outline = [(-0.18,-0.50),(0.18,-0.50),(0.23,0.22),(0.12,0.43),(0,0.52),(-0.12,0.43),(-0.23,0.22)]
    hull = [(a*length*0.82, b*length, 0.22) for a,b in outline]
    hull += [(a*length, b*length, 1.1) for a,b in outline]
    faces = [(i,(i+1)%7,7+(i+1)%7,7+i) for i in range(7)]
    faces += [tuple(range(7,14)), tuple(reversed(range(7)))]
    mesh.add(hull, faces, [WHITE]*7+[DECK,WHITE])
    def box(xa,ya,za,xb,yb,zb,mat):
        mesh.add([(xa,ya,za),(xb,ya,za),(xb,yb,za),(xa,yb,za),
                  (xa,ya,zb),(xb,ya,zb),(xb,yb,zb),(xa,yb,zb)],
                 [(0,3,2,1),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)],mat)
    box(-length*.13,-length*.16,1.1,length*.13,length*.17,2.1,WHITE)
    box(-length*.135,-length*.02,1.45,length*.135,length*.18,1.95,GLASS)
    box(-.075,-.075,1.8,.075,.075,length*.8,WHITE)
    obj = mesh.flush(name, 'Illustrative boats')
    obj.location = (x,y,0)
    obj.rotation_euler.z = math.radians(heading)
    obj['status'] = 'Illustrative boat. Not observed, tracked, or live.'

for name, lon, lat, heading in [('Port Vell',2.1855,41.3780,-25),('Port Olimpic',2.2015,41.3868,45)]:
    cx, cy = xy(lon,lat)
    count = 0
    for row in range(-3,4):
        for col in range(-3,4):
            x, y = cx+col*24, cy+row*29
            if on_water((x,y)) and all(on_water((x+dx,y+dy)) for dx,dy in [(0,9),(0,-9),(5,0),(-5,0)]):
                boat(f'{name} illustrative boat {count+1:02}',x,y,heading,11+(count%4)*1.2)
                count += 1
            if count >= 24:
                break
        if count >= 24:
            break
    stats[name + '_illustrative_boats'] = count

def camera(name, target_ll, offset, lens=48, target_height=10):
    data = bpy.data.cameras.new(name)
    data.lens = lens
    data.clip_end = 40000
    obj = bpy.data.objects.new(name, data)
    collections['Cameras and lighting'].objects.link(obj)
    target = Vector((*xy(*target_ll), target_height))
    obj.location = target + Vector(offset)
    obj.rotation_euler = (target-obj.location).to_track_quat('-Z', 'Y').to_euler()
    return obj

views = [
    camera('01 Waterfront', (2.189,41.3793), (700,-900,800)),
    camera('02 Eixample', (2.1665,41.3932), (800,-900,780)),
    camera('03 Marina detail', (2.1855,41.3780), (165,-210,150)),
    camera('04 Poblenou and Bogatell', (2.2055,41.3970), (1250,-1400,1200)),
    camera('05 Waterfront close', (2.1882,41.3786), (-110,-100,24),45,10),
    camera('06 Gotic', (2.1756,41.3832), (260,-310,220),45,12),
    camera('07 Beach', (2.1936,41.3809), (190,-260,180),42,5),
]
sun_data = bpy.data.lights.new('Mediterranean afternoon sun', 'SUN')
sun_data.energy = 2.4
sun_data.angle = math.radians(3)
sun = bpy.data.objects.new('Mediterranean afternoon sun', sun_data)
collections['Cameras and lighting'].objects.link(sun)
sun.rotation_euler = (math.radians(28),math.radians(-25),math.radians(-25))
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs[0].default_value = (0.58,0.72,0.80,1)
scene.world.node_tree.nodes['Background'].inputs[1].default_value = 0.45
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 24
scene.cycles.use_denoising = True
scene.render.resolution_x = 1440
scene.render.resolution_y = 1080
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.use_stamp_filename = False
scene.camera = views[0]

# Save an immediately useful native viewport as well as the inspection cameras.
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.clip_end = 40000
            space.shading.type = 'MATERIAL'
            space.region_3d.view_perspective = 'CAMERA'
scene['geometry_statistics'] = json.dumps(dict(stats))
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'barcelona-phase-one.blend'), compress=True)
print('NATIVE BLEND SAVED', flush=True)

bpy.ops.export_scene.gltf(filepath=str(WEB / 'phase-one.glb'), export_format='GLB',
    export_cameras=False, export_lights=False, export_animations=False,
    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
    export_draco_position_quantization=16, export_extras=True)
manifest = {
    'origin': source['origin'], 'model': '/models/barcelona/phase-one.glb',
    'description': 'Stylized Barcelona made in Blender · mapped geometry, authored facade details and illustrative waterfront life. Map release 30 Aug 2026; heights approximate, ground flat.',
    'sourceRelease': source['tileRelease'], 'extractedAt': source['generatedAt'],
    'statistics': dict(stats), 'fidelity': scene['fidelity'],
    'style':'Stylized contemporary Mediterranean city',
    'detailStage':'waterfront-pilot' if PILOT_ONLY else 'phase-one',
    'cameraPresets':{
        'waterfront':{'longitude':2.189,'latitude':41.3793,'height':10,'heading':322,'pitch':-35,'range':1392},
        'close':{'longitude':2.1882,'latitude':41.3786,'height':10,'heading':47.7,'pitch':-9.2,'range':90},
    },
}
(WEB / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
(OUT / 'build-report.json').write_text(json.dumps(manifest, indent=2) + '\n')
print('GLB EXPORTED', flush=True)

for i, cam in enumerate(views):
    if PILOT_ONLY and i not in [0,4]:
        continue
    scene.camera = cam
    scene.render.filepath = str(OUT / f'renders/{i+1:02}-{cam.name[3:].lower().replace(" ","-")}.png')
    print('RENDER', scene.render.filepath, flush=True)
    bpy.ops.render.render(write_still=True)
print('BUILD COMPLETE', flush=True)
