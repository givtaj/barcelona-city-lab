import { intersects, nearby, type Footprint, type ShadeCity } from './city.ts';
import { axes, type Canopy, type Point } from './simulation.ts';

export const limit = 8;
export const adjustments = {
  length: { min: 3, max: 16, step: 0.5 },
  width: { min: 2, max: 6, step: 0.5 },
  height: { min: 2.5, max: 6, step: 0.5 },
  angle: { min: -90, max: 90, step: 5 },
};
export type Adjustment = keyof typeof adjustments;

function radius(canopy: Canopy, u: number, v: number) {
  const { c, s } = axes(canopy);
  return (
    (Math.abs(u * c + v * s) * canopy.length +
      Math.abs(v * c - u * s) * canopy.width) /
    2
  );
}

// Separating-axis test on both roof frames. Occupied ground footprints
// must stay separate even if the user specifies two different heights.
function overlaps(a: Canopy, b: Canopy) {
  const du = a.u - b.u;
  const dv = a.v - b.v;
  function separated(u: number, v: number) {
    return (
      Math.abs(du * u + dv * v) >= radius(a, u, v) + radius(b, u, v) - 1e-8
    );
  }
  for (const roof of [a, b]) {
    const { c, s } = axes(roof);
    if (separated(c, s) || separated(-s, c)) return false;
  }
  return true;
}

function crosses(roof: Canopy, corners: Point[], body: Footprint) {
  for (let i = 0; i < 4; i++) {
    const a = corners[i],
      b = corners[(i + 1) % 4];
    if (intersects(body, a.u, a.v, b.u - a.u, b.v - a.v)) return true;
  }
  // A small shed can also sit wholly inside the proposed footprint.
  const { c, s } = axes(roof);
  const u = body.rings[0][0] - roof.u,
    v = body.rings[0][1] - roof.v;
  return (
    Math.abs(u * c + v * s) <= roof.length / 2 &&
    Math.abs(v * c - u * s) <= roof.width / 2
  );
}

export function problem(
  canopy: Canopy,
  others: readonly Canopy[],
  city: ShadeCity,
): string | undefined {
  const { c, s } = axes(canopy);
  const corners = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ].map(([x, y]) => ({
    u: canopy.u + (x * canopy.length * c - y * canopy.width * s) / 2,
    v: canopy.v + (x * canopy.length * s + y * canopy.width * c) / 2,
  }));
  if (!corners.every((p) => city.inside(p)))
    return 'Keep the entire roof inside the city model.';
  if (others.some((other) => other.id !== canopy.id && overlaps(canopy, other)))
    return 'Leave space between the roofs.';
  const r = Math.hypot(canopy.length, canopy.width) / 2;
  for (const body of city.buildings.around(canopy, r)) {
    if (
      body.base <= canopy.height &&
      nearby(body, canopy, r) &&
      crosses(canopy, corners, body)
    )
      return 'Move the roof clear of the building.';
  }
  for (const body of city.water.around(canopy, r)) {
    if (nearby(body, canopy, r) && crosses(canopy, corners, body))
      return 'Keep the roof on dry land.';
  }
  for (const tree of city.trees.around(canopy, r + 0.25)) {
    const u = tree.u - canopy.u,
      v = tree.v - canopy.v;
    if (
      Math.abs(u * c + v * s) < canopy.length / 2 + 0.24 &&
      Math.abs(v * c - u * s) < canopy.width / 2 + 0.24
    )
      return 'Leave room for the tree trunk.';
  }
}

export function position(canopy: Canopy, point: Point): Canopy {
  return {
    ...canopy,
    u: Math.round(point.u * 4) / 4,
    v: Math.round(point.v * 4) / 4,
  };
}

export function newCanopy(existing: readonly Canopy[]): Canopy {
  return {
    id: Math.max(0, ...existing.map((c) => c.id)) + 1,
    u: 0,
    v: 0,
    length: 6,
    width: 3,
    height: 4,
    angle: 0,
  };
}

/** Recheck stored values against the same physical bounds used while editing. */
export function validLayout(
  value: unknown,
  city: ShadeCity,
): value is Canopy[] {
  if (!Array.isArray(value) || !value.length || value.length > limit)
    return false;
  const seen: Canopy[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return false;
    const roof = item as Canopy;
    if (
      !Number.isSafeInteger(roof.id) ||
      roof.id < 1 ||
      roof.id > 1_000_000 ||
      seen.some((c) => c.id === roof.id) ||
      ![roof.u, roof.v].every(
        (n) => Number.isFinite(n) && Number.isInteger(n * 4),
      )
    )
      return false;
    for (const key of Object.keys(adjustments) as Adjustment[]) {
      const { min, max, step } = adjustments[key];
      const amount = roof[key];
      if (
        !Number.isFinite(amount) ||
        amount < min ||
        amount > max ||
        !Number.isInteger(amount / step)
      )
        return false;
    }
    if (problem(roof, seen, city)) return false;
    seen.push(roof);
  }
  return true;
}
