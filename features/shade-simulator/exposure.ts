import type { ShadeCity } from './city.ts';
import { averageRate, sunWeight, totalWeight } from './footfall.ts';
import { atPoint, candidates, underRoof } from './shadows.ts';
import {
  modelPoint,
  seatLevel,
  sitePoint,
  start,
  sun,
  type Canopy,
  type Point,
} from './simulation.ts';

// Minute offsets in the same 10-hour study used by the pin.
export const windows = [
  { title: 'All day', from: 0, to: 600 },
  { title: 'Morning', from: 0, to: 180 },
  { title: 'Midday', from: 180, to: 420 },
  { title: 'Afternoon', from: 420, to: 600 },
] as const;
export type TimeWindow = (typeof windows)[number];

// The 30 low bits record 20-minute samples. A marked sample with no bits
// set is shaded all day. Unmarked pixels describe the underlying map only.
export const sampled = 1 << 30;
export const interval = 20;
const lights = Array.from({ length: 30 }, (_, i) =>
  sun(start + (i + 0.5) * interval),
);

export function sampleSun(city: ShadeCity, p: Point) {
  const local = candidates(city, p, 0);
  let sample = sampled;
  for (let i = 0; i < lights.length; i++) {
    if (atPoint(local, p, lights[i], []) === 'sun') sample |= 1 << i;
  }
  return sample;
}

export function shadeSample(sample: number, p: Point, roof: Canopy) {
  for (let j = 0; j < lights.length; j++)
    if (sample & (1 << j) && underRoof(roof, p, lights[j], seatLevel))
      sample &= ~(1 << j);
  return sample;
}

export function sunMinutes(sample: number, period: TimeWindow) {
  if (!(sample & sampled)) return undefined;
  let bits =
    (sample & ((1 << (period.to / interval)) - 1)) >>> (period.from / interval);
  let minutes = 0;
  while (bits) {
    minutes += interval;
    bits &= bits - 1;
  }
  return minutes;
}

export function gridFrame(bounds: readonly number[], step: number) {
  const [west, south, east, north] = bounds;
  const width = Math.ceil((east - west) / step);
  const height = Math.ceil((north - south) / step);
  return { west, north, step, width, height };
}
export type Frame = ReturnType<typeof gridFrame>;
export type Grid = Frame & { cells: Uint32Array };

export function cellCenter(frame: Frame, x: number, y: number) {
  return sitePoint(
    frame.west + (x + 0.5) * frame.step,
    frame.north - (y + 0.5) * frame.step,
  );
}
export function pixel(frame: Frame, p: Point) {
  const pos = modelPoint(p.u, p.v);
  return {
    x: (pos.x - frame.west) / frame.step,
    y: (frame.north - pos.y) / frame.step,
  };
}

// Only touch the small rectangles within reach of a design. Clearing a
// bit twice is harmless, and the original layer always survives undo.
export function withRoofs(grid: Grid, roofs: readonly Canopy[]): Grid {
  if (!roofs.length) return grid;
  const { width, height, step } = grid;
  const cells = grid.cells.slice();
  for (const roof of roofs) {
    const center = pixel(grid, roof);
    const reach =
      (Math.hypot(roof.length, roof.width) / 2 +
        3 * (roof.height - seatLevel)) /
      step;
    const bottom = Math.min(height, Math.ceil(center.y + reach));
    const right = Math.min(width, Math.ceil(center.x + reach));
    for (let y = Math.max(0, Math.floor(center.y - reach)); y < bottom; y++) {
      for (let x = Math.max(0, Math.floor(center.x - reach)); x < right; x++) {
        const index = y * width + x;
        if (!(cells[index] & sampled)) continue;
        const p = cellCenter(grid, x, y);
        cells[index] = shadeSample(cells[index], p, roof);
      }
    }
  }
  return { ...grid, cells };
}

// Scope the summary to the same circle used by the local shortlist.
export function summarize(
  grid: Grid,
  period: TimeWindow,
  near?: Point,
  radius = Infinity,
  flow?: Uint8Array,
) {
  const { width, height, cells, step } = grid;
  const center = near ? pixel(grid, near) : { x: 0, y: 0 };
  const r = near ? radius / step : Infinity;
  let count = 0,
    total = 0,
    exposed = 0,
    traffic = 0,
    inSun = 0;
  for (
    let y = Math.max(0, Math.floor(center.y - r));
    y < Math.min(height, center.y + r);
    y++
  ) {
    for (
      let x = Math.max(0, Math.floor(center.x - r));
      x < Math.min(width, center.x + r);
      x++
    ) {
      if (near && (x + 0.5 - center.x) ** 2 + (y + 0.5 - center.y) ** 2 > r * r)
        continue;
      const i = y * width + x;
      if (flow && !flow[i]) continue;
      const minutes = sunMinutes(cells[i], period);
      if (minutes === undefined) continue;
      if (flow) {
        traffic += flow[i];
        inSun += flow[i] * sunWeight(cells[i], period);
      }
      count++;
      total += minutes;
      if (minutes >= (period.to - period.from) * 0.75) exposed++;
    }
  }
  if (!count) return;
  return {
    count,
    average: Math.round(total / count),
    share: Math.round((100 * exposed) / count),
    ...(traffic
      ? {
          walking: {
            traffic: traffic / count / averageRate,
            share: Math.round((100 * inSun) / traffic / totalWeight(period)),
            exposure: inSun / count / averageRate / totalWeight(period),
          },
        }
      : {}),
  };
}
