import { layer, type ShadeCity } from './city.ts';
import { gridFrame, sampled, type Grid } from './exposure.ts';
import { routeLength } from './footfall.ts';
import { newCanopy } from './placement.ts';
import { day, sitePoint, type Canopy, type Point } from './simulation.ts';
export type Goal = 'benches' | 'playgrounds' | 'pedestrians';
export type Receiver = Point & { street: string; area: string; sun: number[] };
export type Site = {
  roof: Canopy;
  plot?: Plot;
  walk?: Walk;
  // Triples of point index, inclusive start and exclusive end. The
  // generator already removes minutes shaded by buildings or trees.
  intervals: number[];
};
export type Plot = {
  polygon: [number, number][][];
  first: number;
  count: number;
};
export type Walk = { rate: number; path: Receiver[]; first: number };
type Survey = { points: Receiver[]; sites: Site[] };
export type Heatmap = {
  grid: Grid;
  benches: Survey;
  playgrounds: Survey;
  plots: Plot[];
  pedestrians?: Survey & { flow: Uint8Array };
};
function requireData(ok: boolean): asserts ok {
  if (!ok) throw new Error('Invalid heatmap data');
}

function header(bytes: ArrayBuffer, city: ShadeCity, type: 'BCN4' | 'BCN5') {
  const view = new DataView(bytes);
  const frame = gridFrame(city.bounds, 3);
  const count = frame.width * frame.height;
  const offset = 20 + count * (type === 'BCN4' ? 4 : 1);
  requireData(
    new TextDecoder().decode(new Uint8Array(bytes, 0, 4)) === type &&
      view.getUint32(4, true) === frame.width &&
      view.getUint32(8, true) === frame.height &&
      view.getUint32(12, true) === frame.step &&
      view.getUint32(16, true) === bytes.byteLength - offset,
  );
  return { frame, count, offset };
}
function receiver(
  city: ShadeCity,
  p: Point,
  street: string,
  area: string,
  sun: number[],
) {
  requireData(
    city.inside(p) &&
      typeof street === 'string' &&
      typeof area === 'string' &&
      sun.length % 2 === 0 &&
      sun.every(
        (edge, i) =>
          Number.isInteger(edge) &&
          edge >= 0 &&
          edge <= day.length &&
          (!i || edge > sun[i - 1]),
      ),
  );
  const name = street
    .replace(/\bCorsega\b/g, 'Còrsega')
    .replace(/\bAngel\b/g, 'Àngel')
    .replace(/\bLluis\b/g, 'Lluís');
  return { ...p, street: name, area, sun };
}
const standard = newCanopy([]);
function decodeSite(
  city: ShadeCity,
  [x, y, angle, ...intervals]: number[],
  points: Receiver[],
  plot?: Plot,
  walk?: Walk,
): Site {
  const roof = { ...standard, u: x / 4, v: y / 4, angle };
  requireData(
    Number.isInteger(x) &&
      Number.isInteger(y) &&
      city.inside(roof) &&
      Number.isInteger(angle) &&
      angle % 5 === 0 &&
      Math.abs(angle) <= 90 &&
      intervals.length > 0 &&
      intervals.length % 3 === 0 &&
      intervals.every(Number.isInteger),
  );
  const ends = new Map<number, number>();
  const receiverCount = plot?.count ?? walk?.path.length ?? points.length;
  for (let i = 0; i < intervals.length; i += 3) {
    // Indexes are relative to the owning play area or walk.
    const index = intervals[i] + (plot?.first ?? walk?.first ?? 0),
      a = intervals[i + 1],
      b = intervals[i + 2];
    const p = points[index];
    requireData(
      !!p &&
        intervals[i] >= 0 &&
        intervals[i] < receiverCount &&
        a < b &&
        a >= (ends.get(index) ?? 0) &&
        (p.u - roof.u) ** 2 + (p.v - roof.v) ** 2 < 12 ** 2 &&
        p.sun.some((from, j) => j % 2 === 0 && from <= a && p.sun[j + 1] >= b),
    );
    ends.set(index, b);
    intervals[i] = index;
  }
  return { roof, intervals, plot, walk };
}
export function decodeHeatmap(bytes: ArrayBuffer, city: ShadeCity): Heatmap {
  const { frame, count, offset } = header(bytes, city, 'BCN4');
  const cells = new Uint32Array(bytes, 20, count);
  let samples = 0;
  for (const cell of cells) {
    if (cell >= sampled && cell < sampled * 2) samples++;
    else requireData(cell < 4);
  }
  const raw = JSON.parse(
    new TextDecoder().decode(new Uint8Array(bytes, offset)),
  ) as {
    seats: [number, number, string, string, ...number[]][];
    plans: number[][];
    playgrounds: {
      street: string;
      area: string;
      polygon: Plot['polygon'];
      points: number[][];
      plans: number[][];
    }[];
  };
  requireData(
    samples > 0 &&
      Array.isArray(raw.seats) &&
      raw.seats.length > 0 &&
      raw.seats.length <= city.seats.count &&
      Array.isArray(raw.plans) &&
      raw.plans.length > 0 &&
      Array.isArray(raw.playgrounds) &&
      raw.playgrounds.length > 0,
  );
  const points = raw.seats.map(([x, y, street, area, ...sun]) => {
    const p = sitePoint(x / 8, y / 8);
    requireData(
      Number.isInteger(x) &&
        Number.isInteger(y) &&
        city.seats.around(p, 0).some((q) => q.u === p.u && q.v === p.v),
    );
    return receiver(city, p, street, area, sun);
  });
  const benches = {
    points,
    sites: raw.plans.map((row) => decodeSite(city, row, points)),
  };
  const playgrounds: Survey = { points: [], sites: [] };
  const plots = raw.playgrounds.map(
    ({ points, plans, polygon, street, area }) => {
      requireData(
        polygon.length > 0 &&
          polygon.every(
            (ring) =>
              ring.length >= 3 &&
              ring.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)),
          ),
      );
      const plot = {
        polygon,
        first: playgrounds.points.length,
        count: points.length,
      };
      for (const [u, v, ...spans] of points) {
        requireData(Number.isInteger(u) && Number.isInteger(v));
        playgrounds.points.push(receiver(city, { u, v }, street, area, spans));
      }
      for (const row of plans)
        playgrounds.sites.push(decodeSite(city, row, playgrounds.points, plot));
      return plot;
    },
  );
  return { grid: { ...frame, cells }, benches, playgrounds, plots };
}

export async function loadHeatmap(city: ShadeCity, signal: AbortSignal) {
  const bytes = await layer('heatmap', signal);
  signal.throwIfAborted();
  return decodeHeatmap(bytes, city);
}

type RawWalk = [number, string, string, number[][], number[][]];
export function decodePedestrians(bytes: ArrayBuffer, city: ShadeCity) {
  const { count, offset } = header(bytes, city, 'BCN5');
  const flow = new Uint8Array(bytes, 20, count);
  const routes = JSON.parse(
    new TextDecoder().decode(new Uint8Array(bytes, offset)),
  ) as RawWalk[];
  requireData(Array.isArray(routes) && routes.length > 0 && flow.some(Boolean));
  const points: Receiver[] = [],
    sites: Site[] = [];
  for (const [rate, street, area, samples, plans] of routes) {
    requireData(
      Number.isInteger(rate) &&
        rate > 0 &&
        rate <= 255 &&
        samples.length === routeLength &&
        plans.length > 0 &&
        plans.length <= 4,
    );
    const first = points.length;
    const path = samples.map(([x, y, ...sun]) => {
      requireData(Number.isInteger(x) && Number.isInteger(y));
      return receiver(city, sitePoint(x / 8, y / 8), street, area, sun);
    });
    for (let i = 1; i < path.length; i++) {
      const d = Math.hypot(
        path[i].u - path[i - 1].u,
        path[i].v - path[i - 1].v,
      );
      requireData(d > 0 && d <= 1.2);
    }
    const walk = { rate, path, first };
    points.push(...path);
    for (const row of plans)
      sites.push(decodeSite(city, row, points, undefined, walk));
  }
  return { points, sites, flow };
}

export async function loadPedestrians(city: ShadeCity, signal: AbortSignal) {
  const bytes = await layer('pedestrians', signal);
  signal.throwIfAborted();
  return decodePedestrians(bytes, city);
}
