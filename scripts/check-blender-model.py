"""Verify saved Blender geometry, authored materials and the exported GLB.

Default validates the full phase-one build. Pass -- --pilot explicitly to check
an intermediate waterfront pilot without calling it complete phase-one coverage.
This does not validate visual quality or browser interactions.
"""
import bpy
import gzip
import hashlib
import json
import math
import struct
import subprocess
import sys
from array import array
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parents[1]
web = root / 'public/models/barcelona'
manifest = json.loads((web / 'manifest.json').read_text())
assert manifest == json.loads((root / 'models/build-report.json').read_text()), 'Published manifest and Blender build report differ'
expected_stage = 'waterfront-pilot' if '--pilot' in sys.argv else 'phase-one'
assert manifest.get('detailStage') == expected_stage, f"Expected {expected_stage}; found {manifest.get('detailStage')}"
stats = manifest['statistics']

bpy.ops.wm.open_mainfile(filepath=str(root / 'models/barcelona-phase-one.blend'))
assert json.loads(bpy.context.scene['geometry_statistics']) == stats, 'Native geometry statistics do not match the export manifest'
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
assert meshes, 'No mesh objects in the native file'
buildings = list(bpy.data.collections['Buildings'].objects)
assert buildings and all(o.dimensions.z > 0 for o in buildings)
invalid = [o.name for o in meshes if o.data.validate(verbose=False)]
assert not invalid, f'Meshes required repairs: {invalid}'


def check_uvs(objects):
    checked_loops = 0
    for obj in objects:
        mesh = obj.data
        coordinates = array('f', [0.0]) * (len(mesh.vertices) * 3)
        mesh.vertices.foreach_get('co', coordinates)
        assert all(math.isfinite(v) for v in coordinates), f'Non-finite vertices: {obj.name}'
        layer = mesh.uv_layers.active
        assert layer is not None, f'No UV layer on {obj.name}'
        assert len(layer.data) == len(mesh.loops), f'Incomplete UV layer on {obj.name}'
        uv = array('f', [0.0]) * (len(layer.data) * 2)
        layer.data.foreach_get('uv', uv)
        assert all(math.isfinite(v) for v in uv), f'Non-finite UVs: {obj.name}'
        checked_loops += len(layer.data)
    return checked_loops


native_uv_loops = check_uvs(meshes)
facade_images = {image.name: image for image in bpy.data.images if image.name.startswith('Authored facade - ')}
assert len(facade_images) == 7, f'Expected seven authored facade atlases, found {len(facade_images)}'
native_atlas_identity = {}
for name, image in facade_images.items():
    assert image.packed_file and image.packed_file.size > 0, f'Atlas not packed in native file: {name}'
    assert tuple(image.size) == (256, 256), f'Unexpected facade atlas dimensions: {name}'
    native_atlas_identity[hashlib.sha256(image.packed_file.data).hexdigest()] = name
assert len(native_atlas_identity) == 7, 'Authored facade atlases must contain seven distinct image payloads'


def linked_facade_image(material, image_identity=None):
    if material is None or not material.use_nodes:
        return None
    for node in material.node_tree.nodes:
        if node.type != 'BSDF_PRINCIPLED':
            continue
        for link in node.inputs['Base Color'].links:
            upstream = link.from_node
            if upstream.type == 'TEX_IMAGE' and upstream.image:
                if image_identity is not None:
                    return image_identity.get(upstream.image.name)
                if upstream.image.name.startswith('Authored facade - '):
                    return upstream.image.name
    return None


# Count actual face assignments, not unused material slots. Also check that a
# representative textured wall for every object/style has a nonzero UV area.
textured_faces = Counter()
for obj in buildings:
    styles = {index: name for index, material in enumerate(obj.data.materials)
              if (name := linked_facade_image(material))}
    checked_styles = set()
    for face in obj.data.polygons:
        name = styles.get(face.material_index)
        if name is None:
            continue
        textured_faces[name] += 1
        if name not in checked_styles:
            uv = [tuple(obj.data.uv_layers.active.data[i].uv) for i in face.loop_indices]
            area = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(uv, uv[1:] + uv[:1]))) / 2
            assert area > 0.00001, f'Degenerate facade UVs on {obj.name}: {name}'
            checked_styles.add(name)
assert set(textured_faces) == set(facade_images), 'Not all seven atlases are used by native building faces'
native_material_atlases = {material.name: name for material in bpy.data.materials
                          if (name := linked_facade_image(material))}

source = json.load(gzip.open(root / 'models/source/barcelona.json.gz', 'rt'))
assert source['tileBuffersClipped'], 'Unclipped map tile buffers'
assert tuple(source['origin']) == tuple(manifest['origin']), 'Export origin differs from geographic source'
assert tuple(bpy.context.scene['origin_wgs84']) == tuple(manifest['origin']), 'Native origin differs from export'


def xy(lon, lat):
    d = math.pi / 180
    return ((lon-source['origin'][0])*d*6378137*math.cos(source['origin'][1]*d),
            (lat-source['origin'][1])*d*6378137)


polygons = {}
for layer in ['building', 'water', 'landcover']:
    polygons[layer] = []
    for feature in source['features']:
        if feature['layer'] != layer:
            continue
        if layer == 'landcover' and feature['properties'].get('class') != 'sand':
            continue
        polygons[layer].append(feature['rings'])


def near(point, rings, radius):
    x, y = point

    def contains(ring):
        inside = False
        for a, b in zip(ring, ring[1:] + ring[:1]):
            if (a[1] > y) != (b[1] > y) and x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:
                inside = not inside
        return inside

    if contains(rings[0]) and not any(contains(r) for r in rings[1:]):
        return True
    for ring in rings:
        for a, b in zip(ring, ring[1:] + ring[:1]):
            dx, dy = b[0]-a[0], b[1]-a[1]
            t = max(0, min(1, ((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy))) if dx or dy else 0
            if math.hypot(x-a[0]-t*dx, y-a[1]-t*dy) < radius:
                return True
    return False


focus = [
    ('La Dreta de l’Eixample', 2.1649, 41.3948, 'building', 500),
    ('El Poblenou', 2.2007, 41.4032, 'building', 500),
    ('El Barri Gòtic', 2.1765, 41.3834, 'building', 400),
    ('La Barceloneta', 2.1895, 41.379, 'building', 400),
    ('Port Vell', 2.1838, 41.3769, 'water', 500),
    ('Port Olímpic', 2.2019, 41.3865, 'water', 500),
    ('Barceloneta beach', 2.193, 41.3798, 'landcover', 400),
    ('Bogatell beach', 2.2109, 41.3916, 'landcover', 400),
]
coverage = {}
for name, lon, lat, layer, radius in focus:
    x, y = xy(lon, lat)
    count = sum(near((x, y), rings, radius) for rings in polygons[layer])
    assert count > 0, f'No {layer} geometry near {name}'
    coverage[name] = {'nearby_source_parts': count, 'radius_m': radius, 'layer': layer}
boats = list(bpy.data.collections['Illustrative boats'].objects)
assert len(boats) == 48 and all(o.dimensions.z > 3 for o in boats)
assert all(o.get('status') == 'Illustrative boat. Not observed, tracked, or live.' for o in boats)
assert stats['Port Vell_illustrative_boats'] == 24 and stats['Port Olimpic_illustrative_boats'] == 24

required_counters = ['detailed_windows', 'balconies', 'awnings', 'parapets', 'roof_terraces', 'detailed_building_parts']
required_counters += ['waterfront_' + key for key in [
    'illustrative_palms', 'illustrative_park_trees', 'illustrative_benches',
    'illustrative_promenade_lamps', 'illustrative_beach_umbrellas',
    'illustrative_beach_loungers', 'illustrative_lifeguard_huts',
    'illustrative_mooring_bollards', 'illustrative_environment_total',
]]
regions = {'waterfront': (2.178, 41.371, 2.1985, 41.386)}
if expected_stage == 'phase-one':
    regions.update({
        'eixample': (2.159, 41.390, 2.171, 41.400),
        'gotic': (2.170, 41.380, 2.180, 41.388),
        'poblenou': (2.195, 41.398, 2.207, 41.410),
        'olimpic': (2.195, 41.383, 2.208, 41.390),
    })
    required_counters += ['east_illustrative_environment_total', 'city_illustrative_environment_total']
required_counters += [name + '_windows' for name in regions]
for name in required_counters:
    assert isinstance(stats.get(name), (int, float)) and stats[name] > 0, f'Missing physical-detail count: {name}'
assert sum(stats[name + '_windows'] for name in regions) == stats['detailed_windows'], 'Regional window counts do not reconcile'

physical_mesh_counts = {}
for group in ['Facade details', 'Balconies', 'Rooftop details', 'Stylized waterfront details']:
    collection = bpy.data.collections.get(group)
    assert collection is not None, f'Missing physical-detail collection: {group}'
    objects = [obj for obj in collection.objects if obj.type == 'MESH']
    assert objects and sum(len(obj.data.polygons) for obj in objects) > 0, f'Empty physical-detail geometry: {group}'
    assert any(obj.dimensions.z > 0.1 for obj in objects), f'Flat physical detail: {group}'
    physical_mesh_counts[group] = len(objects)

region_geometry = {}
for name, (west, south, east, north) in regions.items():
    x0, y0 = xy(west, south)
    x1, y1 = xy(east, north)
    count = 0
    for obj in bpy.data.collections['Facade details'].objects:
        for vertex in obj.data.vertices:
            p = obj.matrix_world @ vertex.co
            if x0 <= p.x <= x1 and y0 <= p.y <= y1 and p.z > 1:
                count += 1
    assert count > 0, f'No real facade-detail vertices inside {name}'
    region_geometry[name] = {'window_count': stats[name + '_windows'], 'native_detail_vertices_in_region': count}

report = {
    'detail_stage': expected_stage,
    'native_reopened': True, 'mesh_validation_passed': True,
    'mesh_objects': len(meshes), 'vertices': sum(len(o.data.vertices) for o in meshes),
    'polygons': sum(len(o.data.polygons) for o in meshes),
    'max_building_height_m': max(o.dimensions.z for o in buildings),
    'native_finite_uv_loops': native_uv_loops,
    'packed_authored_facade_textures': len(facade_images),
    'native_textured_faces_by_atlas': dict(textured_faces),
    'physical_detail_mesh_collections': physical_mesh_counts,
    'physical_detail_counters': {name: stats[name] for name in required_counters},
    'physical_detail_regions': region_geometry,
    'illustrative_boats': len(boats), 'focus_area_checks': coverage,
    'coverage_check_limit': 'Feature proximity and detail-presence checks; not a complete boundary, placement, or survey-accuracy audit.',
    'browser_interaction_tested': False,
    'visual_quality_assessed': False,
}

# Verify that the runtime asset embeds its atlas payloads and references them
# from real textured primitives, rather than relying on external texture paths.
glb = web / 'phase-one.glb'
with glb.open('rb') as stream:
    magic, version, total_length = struct.unpack('<4sII', stream.read(12))
    assert magic == b'glTF' and version == 2 and total_length == glb.stat().st_size, 'Invalid GLB header'
    chunk_length, chunk_type = struct.unpack('<II', stream.read(8))
    assert chunk_type == 0x4E4F534A, 'Missing GLB JSON chunk'
    gltf = json.loads(stream.read(chunk_length))
    binary_length, binary_type = struct.unpack('<II', stream.read(8))
    assert binary_type == 0x004E4942, 'Missing GLB binary chunk'
    binary_offset = stream.tell()
images = gltf.get('images', [])
assert len(images) == 7, f'Expected seven embedded GLB facade atlases, found {len(images)}'
exported_atlas_identity = {}
for index, image in enumerate(images):
    assert 'uri' not in image and isinstance(image.get('bufferView'), int), 'GLB has an external or missing texture payload'
    view = gltf['bufferViews'][image['bufferView']]
    assert view['byteLength'] > 0 and image.get('mimeType') in ['image/png', 'image/jpeg'], 'Empty or unsupported texture payload'
    offset = view.get('byteOffset', 0)
    assert view.get('buffer', 0) == 0 and offset + view['byteLength'] <= binary_length, 'Texture payload extends beyond GLB binary buffer'
    with glb.open('rb') as stream:
        stream.seek(binary_offset + offset)
        payload = stream.read(view['byteLength'])
    digest = hashlib.sha256(payload).hexdigest()
    assert digest in native_atlas_identity, f'Embedded atlas differs from native packed content: {image.get("name", index)}'
    exported_atlas_identity[index] = native_atlas_identity[digest]
assert set(exported_atlas_identity.values()) == set(facade_images), 'GLB did not preserve all seven distinct authored atlas payloads'
textured_primitives = 0
used_images = set()
for mesh in gltf['meshes']:
    for primitive in mesh['primitives']:
        if 'material' not in primitive:
            continue
        material = gltf['materials'][primitive['material']]
        info = material.get('pbrMetallicRoughness', {}).get('baseColorTexture')
        if info is None:
            continue
        assert 'TEXCOORD_' + str(info.get('texCoord', 0)) in primitive['attributes'], 'Textured GLB primitive has no UV attribute'
        texture = gltf['textures'][info['index']]
        assert native_material_atlases.get(material.get('name')) == exported_atlas_identity[texture['source']], 'GLB material references the wrong authored atlas'
        used_images.add(texture['source'])
        textured_primitives += 1
assert used_images == set(range(7)), 'Not all embedded GLB atlases are used by textured primitives'
report['glb_embedded_facade_textures'] = len(images)
report['glb_textured_primitives'] = textured_primitives
report['glb_atlas_payloads_match_native'] = True

# Exercise the installed Cesium correction against the actual viewer options,
# then compare GLB node transforms with native coordinates. A valid Blender
# reimport alone cannot catch Cesium adding its default forward-axis rotation.
axis_check = subprocess.run(
    ['node', str(root / 'scripts/check-model-georeference.mjs')],
    cwd=root, capture_output=True, text=True,
)
assert axis_check.returncode == 0, f'Viewer georeference check failed: {axis_check.stderr}'
georeference = json.loads(axis_check.stdout)
native_boat_positions = {obj.name: tuple(obj.matrix_world.translation) for obj in boats}
runtime_boats = georeference.pop('boat_positions_in_viewer')
assert {item['name'] for item in runtime_boats} == set(native_boat_positions), 'Runtime GLB boat names differ from native model'
errors = [math.dist(item['local_enu'], native_boat_positions[item['name']]) for item in runtime_boats]
assert max(errors) < 0.01, f'Viewer axis transform moved boat nodes from native positions: max {max(errors)}m'
georeference['marina_boats_checked'] = len(runtime_boats)
georeference['max_native_to_viewer_position_error_m'] = max(errors)
georeference['max_distance_to_approved_marina_m'] = max(item['distance_to_marina_m'] for item in runtime_boats)
report['viewer_georeference'] = georeference

expected_images = set(facade_images)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(glb))
imported = [o for o in bpy.context.scene.objects if o.type == 'MESH']
assert imported and sum(len(o.data.polygons) for o in imported) > 100000
assert max(o.dimensions.z for o in imported) > 50
report['glb_finite_uv_loops'] = check_uvs(imported)
imported_images = {}
imported_image_identity = {}
for image in bpy.data.images:
    if not image.packed_file:
        continue
    digest = hashlib.sha256(image.packed_file.data).hexdigest()
    assert digest in native_atlas_identity, f'Reimported image payload differs from native atlases: {image.name}'
    canonical_name = native_atlas_identity[digest]
    imported_images[image.name] = image
    imported_image_identity[image.name] = canonical_name
    # The importer may lazily decode an embedded image after creating its datablock.
    assert len(image.pixels) > 0, f'Reimported facade pixels unavailable: {image.name}'
    assert tuple(image.size) == (256, 256) and image.has_data, f'Reimported facade image invalid: {image.name}'
assert len(imported_images) == 7 and set(imported_image_identity.values()) == expected_images, 'Authored facade texture content did not survive GLB reimport'
imported_textured_faces = Counter()
for obj in imported:
    assignments = Counter(face.material_index for face in obj.data.polygons)
    for index, count in assignments.items():
        if index < len(obj.data.materials):
            material = obj.data.materials[index]
            name = linked_facade_image(material, imported_image_identity)
            if name:
                assert native_material_atlases.get(material.name) == name, 'Reimported material references the wrong authored atlas'
                imported_textured_faces[name] += count
assert set(imported_textured_faces) == expected_images, 'Reimported building faces lost their facade textures'
report['glb_reimported'] = True
report['glb_mesh_objects'] = len(imported)
report['glb_textured_faces_by_atlas'] = dict(imported_textured_faces)
report['glb_reimported_atlas_payloads_match_native'] = True
for label, path in [('native_blend', root / 'models/barcelona-phase-one.blend'), ('glb', glb)]:
    with path.open('rb') as stream:
        report[label + '_sha256'] = hashlib.file_digest(stream, 'sha256').hexdigest()
(root / 'models/validation.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report, indent=2))
