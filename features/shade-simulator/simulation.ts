import type { ModelPoint, ModelRay } from '../../lib/experiences/types.ts';

// Fitted to the stone bench inventory in the flat, metre-based city export.
// u follows the row northeast, v points across it to the northwest.
const origin = { x: -1662.697431972181, y: -485.7959877426805 };
const east = 0.7021653631955056;
const north = 0.7120139062746765;
const radians = Math.PI / 180;
export const rowYaw = Math.atan2(north, east);
export const paving = 0.24;
export const seatLevel = 1.2;
export const start = 9 * 60 + 30;
export const end = 19 * 60 + 30;
export const benches = [
  { id: 'A', from: -16.25, to: -1.25, v: 2.25 },
  { id: 'B', from: 4.75, to: 16.75, v: 2.25 },
  { id: 'C', from: 19.75, to: 25.75, v: 2.25 },
];
export const site = { left: -26, right: 35, bottom: -5, top: 15 };
export type Point = { u: number; v: number };
export type Canopy = Point & {
  id: number;
  length: number;
  width: number;
  height: number;
  angle: number; // degrees relative to the bench
};
export type Span = { from: number; to: number };
export type Layout = 'centred' | 'staggered' | 'wide' | 'empty';

export function preset(layout: Layout): Canopy[] {
  if (layout === 'empty') return [];
  return benches.slice(0, 2).map((bench, i) => ({
    id: i + 1,
    u: (bench.from + bench.to) / 2,
    v: bench.v + (layout === 'centred' ? 0 : i === 0 ? 1 : -1),
    length: layout === 'wide' ? 9 : 12,
    width: layout === 'wide' ? 4 : 3,
    height: 4,
    angle: 0,
  }));
}

export function modelPoint(u: number, v: number, height = 0): ModelPoint {
  return {
    x: origin.x + u * east - v * north,
    y: origin.y + u * north + v * east,
    z: paving + height,
  };
}

function toRow(x: number, y: number): Point {
  return { u: x * east + y * north, v: y * east - x * north };
}

// Keep one metre grid for the whole city, including layouts saved at Universitat.
export function sitePoint(x: number, y: number): Point {
  return toRow(x - origin.x, y - origin.y);
}

export function geographic(point: Point) {
  const { x, y } = modelPoint(point.u, point.v);
  return {
    longitude: 2.184 + x / (6378137 * radians * Math.cos(41.39 * radians)),
    latitude: 41.39 + y / (6378137 * radians),
  };
}

export function atLocation(longitude: number, latitude: number) {
  return sitePoint(
    (longitude - 2.184) * 6378137 * radians * Math.cos(41.39 * radians),
    (latitude - 41.39) * 6378137 * radians,
  );
}

export function intersect(ray: ModelRay, height = 0): Point | undefined {
  if (ray.direction.z >= -1e-6) return;
  const t = (paving + height - ray.origin.z) / ray.direction.z;
  if (t <= 0) return;
  return sitePoint(
    ray.origin.x + t * ray.direction.x,
    ray.origin.y + t * ray.direction.y,
  );
}

// USNO approximate solar coordinates. July 15, 2026 in Barcelona (CEST).
// Return horizontal displacement *towards* the sun per vertical metre.
export function sun(minute: number): Point {
  const utc = minute - 120;
  const days =
    (Date.UTC(2026, 6, 15) - Date.UTC(2000, 0, 1, 12)) / 86400000 + utc / 1440;
  const g = ((357.529 + 0.98560028 * days) % 360) * radians;
  const q = (280.459 + 0.98564736 * days) % 360;
  const lon = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * radians;
  const tilt = (23.439 - 0.00000036 * days) * radians;
  const ra =
    Math.atan2(Math.cos(tilt) * Math.sin(lon), Math.cos(lon)) / radians;
  const equation = (((q - ra + 180) % 360) - 180) * 4;
  const dec = Math.asin(Math.sin(tilt) * Math.sin(lon));
  const h = ((utc + equation + 4 * 2.1640909917469435) / 4 - 180) * radians;
  const lat = 41.38563602039247 * radians;
  const x = -Math.cos(dec) * Math.sin(h);
  const y =
    Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(h);
  const up =
    Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
  return toRow(x / up, y / up);
}

export function shadow(canopy: Canopy, light: Point, level = 0): Point {
  return {
    u: canopy.u - light.u * (canopy.height - level),
    v: canopy.v - light.v * (canopy.height - level),
  };
}

export function axes(canopy: Canopy) {
  const angle = canopy.angle * radians;
  return { c: Math.cos(angle), s: Math.sin(angle) };
}

export function hitTest(ray: ModelRay, canopies: readonly Canopy[]) {
  let hit: Canopy | undefined;
  for (const canopy of canopies) {
    const point = intersect(ray, canopy.height);
    if (!point || (hit && hit.height > canopy.height)) continue;
    const { c, s } = axes(canopy);
    const u = point.u - canopy.u;
    const v = point.v - canopy.v;
    if (
      Math.abs(u * c + v * s) <= canopy.length / 2 &&
      Math.abs(-u * s + v * c) <= canopy.width / 2
    )
      hit = canopy;
  }
  return hit;
}

// Clip a bench segment against both pairs of parallel edges of the rotated
// shadow. Parameter t is distance along u from the projected canopy centre.
function clip(span: Span, slope: number, offset: number, half: number) {
  if (Math.abs(slope) < 1e-9) return Math.abs(offset) <= half + 1e-9;
  const left = (-half - offset) / slope;
  const right = (half - offset) / slope;
  span.from = Math.max(span.from, Math.min(left, right));
  span.to = Math.min(span.to, Math.max(left, right));
  return span.from < span.to;
}

export type ExistingSpans = readonly (readonly Span[])[];

export function coverage(
  canopies: readonly Canopy[],
  light: Point,
  existing?: ExistingSpans,
) {
  let total = 0;
  let longest = 0;
  const rows = benches.map((bench, index) => {
    // Merge copies so a new design can never change the cached baseline.
    const pieces = existing?.[index]?.map((span) => ({ ...span })) ?? [];
    for (const canopy of canopies) {
      const centre = shadow(canopy, light, seatLevel);
      const { c, s } = axes(canopy);
      const dv = bench.v - centre.v;
      const span = { from: bench.from - centre.u, to: bench.to - centre.u };
      if (
        clip(span, c, dv * s, canopy.length / 2) &&
        clip(span, -s, dv * c, canopy.width / 2)
      ) {
        pieces.push({ from: centre.u + span.from, to: centre.u + span.to });
      }
    }
    const spans: Span[] = [];
    for (const part of pieces.sort((a, b) => a.from - b.from)) {
      const last = spans[spans.length - 1];
      if (last && last.to + 1e-8 >= part.from)
        last.to = Math.max(last.to, part.to);
      else spans.push(part);
    }
    let shaded = 0;
    for (const span of spans) {
      shaded += span.to - span.from;
      longest = Math.max(longest, span.to - span.from);
    }
    total += shaded;
    return { ...bench, shaded, spans };
  });
  return { rows, total, longest };
}

export const day = Array.from({ length: end - start }, (_, i) =>
  sun(start + i + 0.5),
);

/** Qualifying minutes require a single continuous stretch on one bench. */
export function dailyShade(
  canopies: readonly Canopy[],
  target: number,
  existing?: readonly ExistingSpans[],
) {
  const periods: Span[] = [];
  let minutes = 0;
  let current: Span | undefined;
  if (canopies.length || existing) {
    for (const [i, light] of day.entries()) {
      if (coverage(canopies, light, existing?.[i]).longest + 1e-8 >= target) {
        if (!current) {
          current = { from: start + i, to: start + i };
          periods.push(current);
        }
        minutes++;
        current.to++;
      } else current = undefined;
    }
  }
  return { minutes, periods };
}
