import {
  contains,
  intersects,
  nearby,
  type Footprint,
  type ShadeCity,
  type Tree,
} from './city.ts';
import {
  axes,
  benches,
  day,
  seatLevel,
  shadow,
  type Canopy,
  type Point,
  type Span,
} from './simulation.ts';

// A ray from the receiver toward the sun traverses the footprint only
// between the base and top of the prism. Courtyards remain open.
export function buildingShade(
  b: Footprint,
  u: number,
  v: number,
  light: Point,
  level: number,
  ceiling = b.top,
) {
  const high = Math.min(ceiling, b.top) - level;
  const low = Math.max(0, b.base - level);
  return (
    high > low &&
    intersects(
      b,
      u + low * light.u,
      v + low * light.v,
      (high - low) * light.u,
      (high - low) * light.v,
    )
  );
}

// Orthographic projection of a solid ellipsoid. The sun stretches the
// major axis by the vertical radius. Its centre moves by the crown height.
export function crownShadow(tree: Tree, light: Point, level: number) {
  const height = tree.top - tree.halfHeight - level;
  const slope = Math.hypot(light.u, light.v);
  const c = slope ? light.u / slope : 1,
    s = slope ? light.v / slope : 0;
  const u = tree.u - height * light.u,
    v = tree.v - height * light.v;
  const long = Math.hypot(tree.radius, slope * tree.halfHeight);
  return { tree, u, v, c, s, long, short: tree.radius };
}
type Crown = ReturnType<typeof crownShadow>;

export function inCrown(crown: Crown, u: number, v: number) {
  const du = u - crown.u,
    dv = v - crown.v;
  const a = (du * crown.c + dv * crown.s) / crown.long;
  const b = (dv * crown.c - du * crown.s) / crown.short;
  return a * a + b * b <= 1;
}

export function trunkRadius(tree: Tree) {
  return Math.min(0.24, Math.max(0.11, tree.radius * 0.06));
}

// The stem casts a narrow shadow from its foot to the crown centre.
function inTree(crown: Crown, u: number, v: number) {
  if (inCrown(crown, u, v)) return true;
  const { tree, c, s } = crown;
  const a = tree.u - u,
    b = tree.v - v;
  const d = a * c + b * s;
  return (
    d >= 0 &&
    d <= (tree.u - crown.u) * c + (tree.v - crown.v) * s &&
    Math.abs(a * s - b * c) <= trunkRadius(tree)
  );
}

export type Blockers = {
  buildings: readonly Footprint[];
  trees: readonly Tree[];
};
export function candidates(city: ShadeCity, p: Point, r: number): Blockers {
  return {
    buildings: city.buildings
      .around(p, r)
      .filter((b) => nearby(b, p, r + b.top * 3)),
    trees: city.trees
      .around(p, r)
      .filter(
        (t) =>
          Math.max(Math.abs(t.u - p.u), Math.abs(t.v - p.v)) <=
          r + t.radius + t.top * 3,
      ),
  };
}

// Cull against the swept extent, not the footprint at the trunk or base.
export function project(
  near: Blockers,
  p: Point,
  r: number,
  light: Point,
  level: number,
) {
  const buildings = near.buildings.filter((b) => {
    const distance = b.top - level;
    const dx = light.u * distance,
      dy = light.v * distance;
    return (
      distance > 0 &&
      b.left - Math.max(0, dx) <= p.u + r &&
      b.right - Math.min(0, dx) >= p.u - r &&
      b.bottom - Math.max(0, dy) <= p.v + r &&
      b.upper - Math.min(0, dy) >= p.v - r
    );
  });
  const crowns: Crown[] = [];
  for (const tree of near.trees) {
    const crown = crownShadow(tree, light, level);
    if (
      Math.min(crown.u, tree.u) <= p.u + r + crown.long &&
      Math.max(crown.u, tree.u) >= p.u - r - crown.long &&
      Math.min(crown.v, tree.v) <= p.v + r + crown.long &&
      Math.max(crown.v, tree.v) >= p.v - r - crown.long
    )
      crowns.push(crown);
  }
  return { buildings, crowns, light, level };
}

type Projection = ReturnType<typeof project>;
export function existingShade(field: Projection, u: number, v: number) {
  for (const b of field.buildings)
    if (buildingShade(b, u, v, field.light, field.level)) return 'building';
  for (const crown of field.crowns) if (inTree(crown, u, v)) return 'tree';
  return undefined;
}

export function underRoof(roof: Canopy, p: Point, light: Point, level: number) {
  const { c, s } = axes(roof);
  const center = shadow(roof, light, level);
  const du = p.u - center.u,
    dv = p.v - center.v;
  return (
    Math.abs(du * c + dv * s) <= roof.length / 2 &&
    Math.abs(dv * c - du * s) <= roof.width / 2
  );
}

export function atPoint(
  near: Blockers,
  p: Point,
  light: Point,
  roofs: readonly Canopy[],
): 'building' | 'tree' | 'canopy' | 'sun' {
  // Solid obstructions take precedence over a proposed roof. An overlap
  // is never counted as a gain, nor counted twice in the daily window.
  for (const b of near.buildings)
    if (buildingShade(b, p.u, p.v, light, seatLevel)) return 'building';
  for (const tree of near.trees)
    if (inTree(crownShadow(tree, light, seatLevel), p.u, p.v)) return 'tree';
  return roofs.some((roof) => underRoof(roof, p, light, seatLevel))
    ? 'canopy'
    : 'sun';
}

export function studySpot(city: ShadeCity, point: Point) {
  const near = candidates(city, point, 0);
  const baseline = day.map((light) => atPoint(near, point, light, []));
  const existing = baseline.filter((source) => source !== 'sun').length;
  const benches = city
    .nearbySeats(point)
    .map((p) => ({ p, near: candidates(city, p, 0) }));
  return {
    point,
    existing,
    now(light: Point, roofs: readonly Canopy[]) {
      let shaded = 0,
        added = 0;
      const seats = benches.map(({ p, near: local }) => {
        const source = atPoint(local, p, light, roofs);
        if (source === 'canopy') added++;
        else if (source !== 'sun') shaded++;
        return { ...p, source };
      });
      return {
        seats,
        shaded,
        added,
        source: atPoint(near, point, light, roofs),
      };
    },
    timeline(roofs: readonly Canopy[]) {
      let added = 0;
      const periods: {
        from: number;
        to: number;
        source: ReturnType<typeof atPoint>;
      }[] = [];
      for (let i = 0; i < day.length; i++) {
        let source = baseline[i];
        if (
          source === 'sun' &&
          roofs.some((roof) => underRoof(roof, point, day[i], seatLevel))
        ) {
          added++;
          source = 'canopy';
        }
        const last = periods.at(-1);
        if (last?.source === source) last.to++;
        else periods.push({ from: i, to: i + 1, source });
      }
      return { added, periods };
    },
  };
}

// The three measured runs at Universitat have lengths. The other city
// records have only point positions, so they never become invented rows.
export function benchBaseline(near: Blockers, light: Point) {
  const field = project(near, { u: 4.75, v: 2.25 }, 21, light, seatLevel);
  const step = 0.125;
  return benches.map((bench) => {
    const spans: Span[] = [];
    for (let edge = bench.from; edge < bench.to; edge += step) {
      if (!existingShade(field, edge + step / 2, bench.v)) continue;
      const previous = spans.at(-1);
      if (previous?.to === edge) previous.to += step;
      else spans.push({ from: edge, to: edge + step });
    }
    return spans;
  });
}

// Sample the translated roof in its own frame. All allowed dimensions
// are multiples of 25 cm. Overlapping projections count only once, and
// neither water nor areas outside the mapped extent earn new ground shade.
export function extraGround(
  city: ShadeCity,
  roofs: readonly Canopy[],
  light: Point,
  pin: Point,
) {
  const step = 0.25;
  let count = 0;
  const earlier: Canopy[] = [];
  for (const roof of roofs) {
    const centre = shadow(roof, light);
    const r = Math.hypot(roof.length, roof.width) / 2;
    if (Math.hypot(pin.u - centre.u, pin.v - centre.v) > 35 + r) continue;
    const field = project(candidates(city, centre, r), centre, r, light, 0);
    const water = city.water
      .around(centre, r)
      .filter((b) => nearby(b, centre, r));
    const { c, s } = axes(roof);
    const overlaps = earlier.filter((other) => {
      const at = shadow(other, light);
      return (
        Math.hypot(centre.u - at.u, centre.v - at.v) <
        r + Math.hypot(other.length, other.width) / 2
      );
    });
    for (let x = (step - roof.length) / 2; x < roof.length / 2; x += step) {
      for (let y = (step - roof.width) / 2; y < roof.width / 2; y += step) {
        const u = centre.u + x * c - y * s,
          v = centre.v + x * s + y * c;
        if (
          (pin.u - u) ** 2 + (pin.v - v) ** 2 > 35 ** 2 ||
          !city.inside({ u, v }) ||
          water.some((b) => contains(b, u, v)) ||
          existingShade(field, u, v) ||
          overlaps.some((prev) => underRoof(prev, { u, v }, light, 0))
        )
          continue;
        count++;
      }
    }
    earlier.push(roof);
  }
  return count * step * step;
}
