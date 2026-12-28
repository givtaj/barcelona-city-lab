"""Repair and union coplanar geographic polygons with GEOS before Blender meshing."""
import gzip
import json
from collections import defaultdict
from pathlib import Path
from shapely import Polygon, LineString, make_valid, union_all
from shapely.geometry.polygon import orient

root = Path(__file__).resolve().parents[1]
source = json.load(gzip.open(root/'models/source/barcelona.json.gz','rt'))
groups, features = defaultdict(list), []
for f in source['features']:
    layer,p = f['layer'],f['properties']
    if layer == 'road':
        cls,sub = p.get('class'),p.get('subclass')
        if p.get('brunnel')=='tunnel' or p.get('layer',0)<0 or cls in ['transit','ferry'] or (cls=='path' and sub in ['corridor','steps']):
            continue
        width = {'primary':14,'secondary':10,'tertiary':8,'minor':6,'service':4,'trunk':15,'motorway':16,'rail':2,'pier':3}.get(cls,2)
        poly = LineString(f['points']).buffer(width/2,cap_style='flat',join_style='mitre')
        if poly.is_empty:
            continue
        layer = 'road_surface'
        p = {**p,'model_material':'paving' if cls in ['path','pier'] else 'asphalt','model_z':0.18 if cls=='pier' else 0.145}
        f = {**f,'layer':layer,'properties':p,'rings':[list(poly.exterior.coords)[:-1]]}
        f.pop('points',None)
    if layer not in ['building','water','landcover','road_surface']:
        features.append(f)
        continue
    _,x,y,*_ = f['id'].split('-')
    style = (p.get('render_min_height',0),p.get('render_height',12)) if layer=='building' else (
        (p['model_material'],p['model_z']) if layer=='road_surface' else
        ('sand' if p.get('class')=='sand' else 'green') if layer=='landcover' else p.get('class'))
    groups[(layer,x,y,str(style))].append(f)

def polygon_parts(geometry):
    if geometry.geom_type=='Polygon':
        if not geometry.is_empty and geometry.area>0.001:
            yield geometry
    elif hasattr(geometry,'geoms'):
        for item in geometry.geoms:
            yield from polygon_parts(item)

repairs = 0
for key, entries in groups.items():
    inputs = []
    for f in entries:
        p = Polygon(f['rings'][0],f['rings'][1:])
        if not p.is_valid:
            p = make_valid(p)
            repairs += 1
        inputs.extend(polygon_parts(p))
    merged = union_all(inputs,grid_size=0.001)
    for i,p in enumerate(polygon_parts(merged)):
        p = orient(p,sign=1)
        rings = [list(p.exterior.coords)[:-1]] + [list(r.coords)[:-1] for r in p.interiors]
        f = {k:v for k,v in entries[0].items() if k not in ['vertices','triangles','rings','id']}
        features.append({**f,'id':':'.join(key)+':'+str(i),'rings':rings})

result = {**source,'coplanarSurfacesMerged':True,'sourceFeaturesBeforeMerge':len(source['features']),
          'invalidSourcePolygonsRepaired':repairs,'features':features}
with gzip.open(root/'models/source/merged-surfaces.json.gz','wt') as handle:
    json.dump(result,handle,separators=(',',':'))
print(json.dumps({'sourceFeatures':len(source['features']),'meshFeatures':len(features),'repaired':repairs}))
