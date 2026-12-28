import { modelPoint, sitePoint, type Point } from './simulation.ts';

// Footprints retain all rings (including interior courtyards) and raised bases.
export type Footprint = {
  rings: Float32Array[];
  base: number;
  top: number;
  left: number;
  right: number;
  bottom: number;
  upper: number;
};
export type Tree = Point & {
  top: number;
  radius: number;
  halfHeight: number;
  palm: boolean;
  embedded: boolean;
  estimated: boolean;
};

export function footprint(
  rings: Float32Array[],
  base: number,
  top: number,
): Footprint {
  let left = Infinity,
    bottom = Infinity,
    right = -Infinity,
    upper = -Infinity;
  const outer = rings[0];
  for (let i = 0; i < outer.length; i += 2) {
    left = Math.min(left, outer[i]);
    right = Math.max(right, outer[i]);
    bottom = Math.min(bottom, outer[i + 1]);
    upper = Math.max(upper, outer[i + 1]);
  }
  return { rings, base, top, left, right, bottom, upper };
}

export function contains(body: Footprint, u: number, v: number) {
  if (u < body.left || u > body.right || v < body.bottom || v > body.upper)
    return false;
  let inside = false;
  for (const ring of body.rings) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const a = ring[i + 1],
        b = ring[j + 1];
      if (
        a > v !== b > v &&
        u < ring[i] + ((ring[j] - ring[i]) * (v - a)) / (b - a)
      )
        inside = !inside;
    }
  }
  return inside;
}

/** Tests the complete segment, even when both ends lie outside a thin wall. */
export function intersects(
  body: Footprint,
  u: number,
  v: number,
  du: number,
  dv: number,
) {
  if (
    Math.max(u, u + du) < body.left ||
    Math.min(u, u + du) > body.right ||
    Math.max(v, v + dv) < body.bottom ||
    Math.min(v, v + dv) > body.upper
  )
    return false;
  if (contains(body, u, v)) return true;
  for (const ring of body.rings) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const a = ring[j] - u,
        b = ring[j + 1] - v;
      const x = ring[i] - ring[j],
        y = ring[i + 1] - ring[j + 1];
      const det = du * y - dv * x;
      if (!det) continue;
      const t = (a * y - b * x) / det,
        s = (a * dv - b * du) / det;
      if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return true;
    }
  }
  return false;
}

const cell = 64;
// In this solar window even the longest cast is < 3 m per vertical metre.
// Index by possible reach, so a tall building outside the viewport still counts.
const reach = 3;
class Grid<T> {
  private buckets = new Map<number, T[]>();
  count = 0;
  add(value: T, left: number, bottom: number, right: number, upper: number) {
    this.count++;
    for (let x = Math.floor(left / cell); x <= Math.floor(right / cell); x++) {
      for (
        let y = Math.floor(bottom / cell);
        y <= Math.floor(upper / cell);
        y++
      ) {
        const key = x * 1024 + y;
        const bucket = this.buckets.get(key);
        if (bucket) bucket.push(value);
        else this.buckets.set(key, [value]);
      }
    }
  }

  around({ u, v }: Point, radius: number): readonly T[] {
    const x0 = Math.floor((u - radius) / cell),
      x1 = Math.floor((u + radius) / cell);
    const y0 = Math.floor((v - radius) / cell),
      y1 = Math.floor((v + radius) / cell);
    if (x0 === x1 && y0 === y1) return this.buckets.get(x0 * 1024 + y0) ?? [];
    const result = new Set<T>();
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const bucket = this.buckets.get(x * 1024 + y);
        if (bucket) for (const item of bucket) result.add(item);
      }
    }
    return [...result];
  }
}

export function nearby(body: Footprint, p: Point, distance: number) {
  return (
    body.left <= p.u + distance &&
    body.right >= p.u - distance &&
    body.bottom <= p.v + distance &&
    body.upper >= p.v - distance
  );
}

export class ShadeCity {
  readonly buildings = new Grid<Footprint>();
  readonly water = new Grid<Footprint>();
  readonly trees = new Grid<Tree>();
  readonly seats = new Grid<Point>();
  bounds = [-3424.108, -2782.987, 3507.623, 2894.307];

  addBody(body: Footprint) {
    const buffer = reach * body.top;
    const grid = body.top ? this.buildings : this.water;
    grid.add(
      body,
      body.left - buffer,
      body.bottom - buffer,
      body.right + buffer,
      body.upper + buffer,
    );
  }

  addTree(tree: Tree) {
    const d = tree.radius + tree.top * reach;
    this.trees.add(tree, tree.u - d, tree.v - d, tree.u + d, tree.v + d);
  }

  inside({ u, v }: Point) {
    const p = modelPoint(u, v);
    const [west, south, east, north] = this.bounds;
    return p.x >= west && p.x <= east && p.y >= south && p.y <= north;
  }

  ground(p: Point) {
    if (!this.inside(p)) return 'Choose a spot inside the city model.';
    if (this.water.around(p, 0).some((w) => contains(w, p.u, p.v)))
      return 'Choose dry land, away from the water.';
    if (
      this.buildings
        .around(p, 0)
        .some((b) => b.base <= 1.2 && contains(b, p.u, p.v))
    )
      return 'Choose open ground outside buildings.';
  }

  nearbySeats(p: Point, distance = 35) {
    return this.seats
      .around(p, distance)
      .filter(
        (q) => Math.hypot(p.u - q.u, p.v - q.v) <= distance && !this.ground(q),
      );
  }
}

// Little-endian records produced by scripts/prepare-shade.py. Convert once
// into the editor frame. Runtime queries never parse files or call a map API.
class Reader {
  private view: DataView;
  private offset = 4;
  constructor(bytes: ArrayBuffer, magic: string) {
    this.view = new DataView(bytes);
    if (new TextDecoder().decode(new Uint8Array(bytes, 0, 4)) !== magic)
      throw new Error('Unrecognised city layer');
  }
  count() {
    const n = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return n;
  }
  bound() {
    const n = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return n;
  }
  short() {
    const n = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return n;
  }
  point() {
    return sitePoint(this.short() / 8, this.short() / 8);
  }
  body() {
    const base = this.short() / 100,
      top = this.short() / 100;
    const rings: Float32Array[] = [];
    const count = this.short();
    if (count < 1 || top < base || top > 200)
      throw new Error('Invalid building');
    for (let i = 0; i < count; i++) {
      const ring = new Float32Array(2 * this.short());
      if (ring.length < 6) throw new Error('Invalid ring');
      for (let j = 0; j < ring.length; j += 2) {
        const { u, v } = this.point();
        ring[j] = u;
        ring[j + 1] = v;
      }
      rings.push(ring);
    }
    return footprint(rings, base, top);
  }
  tree(embedded: boolean): Tree {
    const { u, v } = this.point();
    const top = this.short() / 10;
    const packed = this.short();
    const radius = (packed & 255) / 10;
    const palm = !!(packed & 256);
    if (top < 2 || top > 40 || !radius || radius > 6)
      throw new Error('Invalid crown');
    // Keep the entire crown above a seated observer, including young trees.
    const halfHeight = Math.min(
      (top - 1.3) / 2,
      palm ? 1 : Math.min(top * 0.32, radius * 1.35),
    );
    return {
      u,
      v,
      top,
      radius,
      halfHeight,
      palm,
      embedded,
      estimated: !!(packed & 512),
    };
  }
  finish() {
    if (this.offset !== this.view.byteLength)
      throw new Error('Inconsistent city layer');
  }
}

export function decodeCity(surfaces: ArrayBuffer, inventory: ArrayBuffer) {
  const city = new ShadeCity();
  const map = new Reader(surfaces, 'BCN1'),
    records = new Reader(inventory, 'BCN2');
  const buildings = map.count(),
    water = map.count(),
    embedded = map.count();
  const stems = records.count(),
    seats = records.count();
  const bounds = city.bounds.map(() => map.bound());
  if (
    !buildings ||
    !water ||
    !stems ||
    !bounds.every((b, i) => Math.abs(b - city.bounds[i]) < 0.01)
  )
    throw new Error('City data does not match model');
  city.bounds = bounds;
  for (let i = 0; i < buildings + water; i++) city.addBody(map.body());
  for (let i = 0; i < embedded; i++) city.addTree(map.tree(true));
  for (let i = 0; i < stems; i++) city.addTree(records.tree(false));
  for (let i = 0; i < seats; i++) {
    const p = records.point();
    city.seats.add(p, p.u, p.v, p.u, p.v);
  }
  map.finish();
  records.finish();
  return city;
}

export async function layer(name: string, signal: AbortSignal) {
  const response = await fetch('./shade/' + name + '.bin.gz', { signal });
  if (!response.ok) throw new Error('Missing city layer');
  const bytes = await response.arrayBuffer();
  // Some static hosts already advertise and decode gzip as Content-Encoding.
  if (new Uint8Array(bytes)[0] !== 0x1f) return bytes;
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'), { signal });
  return new Response(stream).arrayBuffer();
}

export async function loadCity(signal: AbortSignal) {
  const [surfaces, inventory] = await Promise.all([
    layer('surfaces', signal),
    layer('inventory', signal),
  ]);
  signal.throwIfAborted();
  return decodeCity(surfaces, inventory);
}
