"""Reusable, authored Mediterranean facade textures and real architectural meshes.

Styles are illustrative; geography and approximate building heights remain mapped.
"""
import bpy
import math
from array import array
from collections import Counter, defaultdict

PALETTE = [
    ('Honey plaster', (0.83,0.65,0.42)), ('Terracotta plaster', (0.79,0.48,0.37)),
    ('Warm cream', (0.92,0.86,0.68)), ('Sage plaster', (0.69,0.74,0.59)),
    ('Rose plaster', (0.84,0.65,0.55)), ('Old stone', (0.72,0.69,0.59)),
    ('Whitewashed', (0.92,0.90,0.79)),
]

def facade_materials(material, materials, output):
    output.mkdir(parents=True, exist_ok=True)
    ids = []
    for index,(name,wall) in enumerate(PALETTE):
        size = 256
        pixels = array('f',(*wall,1)) * (size*size)
        def rect(x0,y0,x1,y1,color):
            xa,xb = max(0,int(x0*size)),min(size,int(x1*size))
            row = array('f',(*color,1)) * (xb-xa)
            for y in range(max(0,int(y0*size)),min(size,int(y1*size))):
                pixels[(y*size+xa)*4:(y*size+xb)*4] = row
        shade = tuple(c*.87 for c in wall)
        trim = (0.91,0.88,0.75)
        shutter = [(0.22,0.36,0.29),(0.24,0.37,0.40),(0.38,0.28,0.22)][index%3]
        rect(0,0.01,1,0.045,shade)
        rect(0,0.045,1,0.062,trim)
        rect(.27,.21,.73,.85,shade)
        rect(.285,.235,.715,.83,trim)
        rect(.32,.265,.68,.805,(.105,.20,.235))
        rect(.34,.48,.48,.78,(.23,.38,.41))
        rect(.51,.48,.66,.78,(.20,.32,.34))
        rect(.49,.265,.515,.805,trim)
        rect(.32,.48,.68,.505,trim)
        rect(.245,.21,.755,.25,trim)
        if index != 5:
            for x0,x1 in [(.115,.255),(.745,.885)]:
                rect(x0,.26,x1,.805,shutter)
                for k in range(12):
                    rect(x0+.01,.285+k*.040,x1-.01,.291+k*.040,tuple(c*.64 for c in shutter))
        if index == 5:
            for k in range(7):
                rect(0,k/7,1,k/7+.009,shade)
                rect((k%2)*.5+.22,k/7,(k%2)*.5+.23,(k+1)/7,shade)
        image = bpy.data.images.new('Authored facade - '+name,width=size,height=size,alpha=False)
        image.pixels.foreach_set(pixels)
        image.filepath_raw = str(output / f'facade-{index+1}.png')
        image.file_format = 'PNG'
        image.save()
        image.pack()
        # Resolve against the saved .blend so the scene travels with its textures.
        image.filepath_raw = f'//textures/facade-{index+1}.png'
        for packed in image.packed_files:
            packed.filepath = image.filepath_raw
        mid = material('Facade atlas - '+name,wall)
        node = materials[mid].node_tree.nodes.new('ShaderNodeTexImage')
        node.image = image
        node.extension = 'REPEAT'
        node.interpolation = 'Linear'
        materials[mid].node_tree.links.new(node.outputs['Color'],materials[mid].node_tree.nodes['Principled BSDF'].inputs['Base Color'])
        ids.append(mid)
    return ids

def contains(point, rings):
    x,y = point
    def ring_hit(ring):
        hit = False
        for a,b in zip(ring,ring[1:]+ring[:1]):
            if (a[1]>y)!=(b[1]>y) and x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:
                hit = not hit
        return hit
    return ring_hit(rings[0]) and not any(ring_hit(r) for r in rings[1:])

def build_architecture(source, *, xy, material, batch, regions):
    stats = Counter()
    stone = material('Carved balcony and cornice stone',(.82,.78,.65))
    metal = material('Dark painted balcony iron',(.075,.115,.105),.55,.22)
    glass = material('Recessed blue green window glass',(.055,.145,.17),.27,.25)
    wood = material('Shutters and terrace timber',(.23,.35,.28))
    clay = material('Terracotta pots and roof tiles',(.55,.25,.13))
    leaf = material('Balcony plants',(.20,.35,.12))
    canvas = material('Ochre canvas awnings',(.90,.63,.28))
    white = material('Canvas cream stripes',(.93,.87,.69))
    solar = material('Rooftop solar glass',(.08,.17,.24),.32,.35)
    hvac = material('Rooftop service units',(.54,.58,.54),.8)
    buildings = []
    grid = defaultdict(list)
    cell = 45
    for f in source['features']:
        if f['layer']!='building':
            continue
        p=f['properties']; h=float(p.get('render_height',12)); base=float(p.get('render_min_height',0))
        if h<=base:
            continue
        v=f['vertices']; xs,ys=v[::2],v[1::2]
        item=(f,h,base,(min(xs),min(ys),max(xs),max(ys)))
        buildings.append(item)
        for gx in range(math.floor(min(xs)/cell),math.floor(max(xs)/cell)+1):
            for gy in range(math.floor(min(ys)/cell),math.floor(max(ys)/cell)+1):
                grid[(gx,gy)].append(item)
    def blocked(x,y,z,own):
        for f,h,base,bb in grid.get((math.floor(x/cell),math.floor(y/cell)),[]):
            if f is own or not base-.1<=z<=h+.1:
                continue
            if bb[0]<=x<=bb[2] and bb[1]<=y<=bb[3] and contains((x,y),f['rings']):
                return True
        return False
    def box(group,c,size,mat,t=(1,0)):
        x,y,z=c; w,d,h=size; n=(t[1],-t[0])
        verts=[(x+t[0]*a+n[0]*b,y+t[1]*a+n[1]*b,z+q)
               for q in [-h/2,h/2] for a,b in [(-w/2,-d/2),(w/2,-d/2),(w/2,d/2),(-w/2,d/2)]]
        batch(group,x,y).add(verts,[(0,1,2,3),(4,7,6,5),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)],mat)
    def rect_near(bb,region):
        a,b,c,d=region
        return bb[2]>=a and bb[0]<=c and bb[3]>=b and bb[1]<=d

    for region_name, bounds, cap in regions:
        rx,ry=(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2
        candidates=[it for it in buildings if rect_near(it[3],bounds) and it[1]>=8 and it[2]<.5]
        candidates.sort(key=lambda it:((sum(it[3][::2])/2-rx)**2+(sum(it[3][1::2])/2-ry)**2))
        region_windows=0
        for f,height,base,bb in candidates:
            touched=False
            part_windows=0
            for ring in f['rings']:
                for a,b in zip(ring,ring[1:]+ring[:1]):
                    dx,dy=b[0]-a[0],b[1]-a[1]; length=math.hypot(dx,dy)
                    if length<4 or length>220:
                        continue
                    t=(dx/length,dy/length); n=(t[1],-t[0])
                    mx,my=(a[0]+b[0])/2,(a[1]+b[1])/2
                    if not(bounds[0]<=mx<=bounds[2] and bounds[1]<=my<=bounds[3]):
                        continue
                    floors=max(2,round(height/3.1)); story=height/floors
                    bays=max(1,round(length/3)); bay=length/bays
                    if not blocked(mx+n[0]*.4,my+n[1]*.4,height+.45,f):
                        box('Rooftop details',(mx,my,height+.55),(length,.22,.7),stone,t)
                        stats['parapets']+=1
                    for j in range(bays):
                        u=(j+.5)/bays
                        x,y=a[0]+dx*u,a[1]+dy*u
                        if region_windows>=cap or part_windows>=140:
                            break
                        # Small shopfronts/entrances only where the wall reaches an open street.
                        if j%4==1 and not blocked(x+n[0]*.9,y+n[1]*.9,1.2,f):
                            box('Facade details',(x+n[0]*.06,y+n[1]*.06,1.25),(min(1.45,bay*.65),.13,2.1),glass,t)
                            if j%8==1:
                                for stripe in range(6):
                                    bx=x+t[0]*(stripe-2.5)*bay/7+n[0]*.7
                                    by=y+t[1]*(stripe-2.5)*bay/7+n[1]*.7
                                    box('Facade details',(bx,by,2.65),(bay/7,.95,.075),canvas if stripe%2 else white,t)
                                stats['awnings']+=1
                        for floor in range(1,floors):
                            if region_windows>=cap or part_windows>=140:
                                break
                            bottom=.20+floor*story+story*.25
                            z=bottom+story*.27
                            if blocked(x+n[0]*.6,y+n[1]*.6,z,f):
                                continue
                            touched=True; region_windows+=1; part_windows+=1; stats['detailed_windows']+=1
                            w=min(bay*.39,1.4); wh=story*.54
                            box('Facade details',(x+n[0]*.055,y+n[1]*.055,z),(w,.12,wh),glass,t)
                            for side in [-1,1]:
                                box('Facade details',(x+t[0]*side*(w/2+.045)+n[0]*.09,y+t[1]*side*(w/2+.045)+n[1]*.09,z),(.075,.17,wh+.15),stone,t)
                                sx=x+t[0]*side*(w/2+.26)+n[0]*.12
                                sy=y+t[1]*side*(w/2+.26)+n[1]*.12
                                box('Facade details',(sx,sy,z),(.30,.12,wh*.97),wood,t)
                            for zz in [bottom-.06,bottom+wh+.05]:
                                box('Facade details',(x+n[0]*.11,y+n[1]*.11,zz),(w+.22,.22,.10),stone,t)
                            box('Facade details',(x+n[0]*.13,y+n[1]*.13,z),(.04,.04,wh),stone,t)
                            if (j+floor)%3!=0 and bay>2.0:
                                bw=min(bay*.78,2.3); depth=.82; floorz=bottom-.16
                                box('Balconies',(x+n[0]*depth/2,y+n[1]*depth/2,floorz),(bw,depth,.14),stone,t)
                                for zz in [floorz+.26,floorz+.94]:
                                    box('Balconies',(x+n[0]*depth,y+n[1]*depth,zz),(bw,.055,.055),metal,t)
                                for k in range(7):
                                    q=(k/6-.5)*bw
                                    box('Balconies',(x+t[0]*q+n[0]*depth,y+t[1]*q+n[1]*depth,floorz+.59),(.035,.035,.76),metal,t)
                                for sign in [-1,1]:
                                    box('Balconies',(x+t[0]*sign*bw/2+n[0]*depth/2,y+t[1]*sign*bw/2+n[1]*depth/2,floorz+.94),(.045,depth,.045),metal,t)
                                if (j+floor)%5==0:
                                    px,py=x+t[0]*bw*.3+n[0]*.50,y+t[1]*bw*.3+n[1]*.50
                                    box('Balconies',(px,py,floorz+.22),(.33,.28,.3),clay,t)
                                    box('Balconies',(px,py,floorz+.43),(.42,.34,.2),leaf,t)
                                stats['balconies']+=1
                    if region_windows>=cap or part_windows>=140:
                        break
                if region_windows>=cap or part_windows>=140:
                    break
            if touched:
                stats['detailed_building_parts']+=1
            # Largest top triangle supplies a guaranteed interior terrace placement.
            if touched and height<65 and f['triangles']:
                verts=f['vertices']; best=None
                for i in range(0,len(f['triangles']),3):
                    ids=f['triangles'][i:i+3]; pts=[(verts[j*2],verts[j*2+1]) for j in ids]
                    area=abs((pts[1][0]-pts[0][0])*(pts[2][1]-pts[0][1])-(pts[2][0]-pts[0][0])*(pts[1][1]-pts[0][1]))/2
                    if best is None or area>best[0]:
                        best=(area,sum(p[0] for p in pts)/3,sum(p[1] for p in pts)/3)
                if best and best[0]>22:
                    _,x,y=best
                    if not blocked(x,y,height+1,f):
                        box('Rooftop details',(x,y,height+.75),(1.7,1.0,1.1),hvac)
                        for q in [-.55,0,.55]:
                            box('Rooftop details',(x+q,y-.52,height+.8),(.05,.035,.65),metal)
                        if best[0]>55:
                            box('Rooftop details',(x+2.3,y,height+.65),(2.2,1.5,.12),solar)
                            for q in [-.65,0,.65]:
                                box('Rooftop details',(x+2.3+q,y,height+.73),(.025,1.5,.02),stone)
                        stats['roof_terraces']+=1
            if region_windows>=cap:
                break
        stats[region_name+'_windows']=region_windows
    return dict(stats)
