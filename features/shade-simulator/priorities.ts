import type { ShadeCity } from './city.ts';
import { summarize, windows, type Grid, type TimeWindow } from './exposure.ts';
import {
  averageRate,
  cumulative,
  trafficWeights,
  totalWeight,
} from './footfall.ts';
import { locations } from './locations.ts';
import { newCanopy, problem } from './placement.ts';
import { underRoof } from './shadows.ts';
import {
  day,
  seatLevel,
  start,
  type Canopy,
  type Point,
} from './simulation.ts';
import type { Goal, Heatmap, Plot, Receiver, Site } from './survey.ts';
export {
  decodeHeatmap,
  loadHeatmap,
  type Goal,
  type Heatmap,
} from './survey.ts';
export type Suggestion = {
  roof: Canopy;
  street: string;
  area: string;
  pin: Receiver;
  plot?: Plot;
  walk?: {
    path: readonly Point[];
    traffic: number;
    before: number;
    added: number;
  };
  pinGain: number;
  pinSun: number;
  minute: number;
  gain: number;
  points: number;
  exposed: number;
};

export const searchRadius = 350;
export const shortlistSize = 5;

export function rankAreas(grid: Grid, period: TimeWindow, flow?: Uint8Array) {
  return locations
    .map((location) => ({
      ...location,
      stats: summarize(grid, period, location.point, searchRadius, flow),
    }))
    .sort(
      (a, b) =>
        (b.stats?.walking?.exposure ?? -1) -
          (a.stats?.walking?.exposure ?? -1) ||
        (b.stats?.share ?? -1) - (a.stats?.share ?? -1) ||
        (b.stats?.average ?? 0) - (a.stats?.average ?? 0),
    );
}

function squared(a: Point, b: Point) {
  return (a.u - b.u) ** 2 + (a.v - b.v) ** 2;
}

// Prefix sums let every alternative at the same point subtract the same
// minutes in constant time. Only nearby user roofs can possibly reach it.
type Occupied = { minutes: Uint16Array; weighted: Uint16Array };
function occupied(points: readonly Receiver[], roofs: readonly Canopy[]) {
  const result = new Map<number, Occupied>();
  if (roofs.length)
    points.forEach((p, index) => {
      if (!roofs.some((roof) => squared(p, roof) < 24 ** 2)) return;
      const nearby = roofs.filter((roof) => squared(p, roof) < 24 ** 2);
      const minutes = new Uint16Array(day.length + 1);
      const weighted = new Uint16Array(day.length + 1);
      for (let i = 0; i < day.length; i++) {
        const covered = nearby.some((roof) =>
          underRoof(roof, p, day[i], seatLevel),
        );
        minutes[i + 1] = minutes[i] + Number(covered);
        weighted[i + 1] = weighted[i] + (covered ? trafficWeights[i] : 0);
      }
      result.set(index, { minutes, weighted });
    });
  return result;
}

// Time already shaded by the design earns no credit, even in a busy hour.
function uncovered(
  a: number,
  b: number,
  occupied: Occupied | undefined,
  weighted: boolean,
) {
  const prefix = weighted ? occupied?.weighted : occupied?.minutes;
  const total = weighted ? cumulative[b] - cumulative[a] : b - a;
  return total - (prefix ? prefix[b] - prefix[a] : 0);
}

function gain(
  site: Site,
  period: TimeWindow,
  taken: ReturnType<typeof occupied>,
  credit?: (index: number, minutes: number, a: number, b: number) => void,
  weighted = false,
) {
  const ranges = site.intervals;
  let total = 0;
  for (let i = 0; i < ranges.length; i += 3) {
    const index = ranges[i],
      a = Math.max(period.from, ranges[i + 1]),
      b = Math.min(period.to, ranges[i + 2]);
    if (a >= b) continue;
    const minutes = uncovered(a, b, taken.get(index), weighted);
    if (minutes > 0) {
      total += minutes;
      credit?.(index, minutes, a, b);
    }
  }
  return total;
}

function sunlight(
  point: Receiver,
  period: TimeWindow,
  occupied?: Occupied,
  weighted = false,
) {
  const { sun } = point;
  let minutes = 0;
  for (let i = 0; i < sun.length; i += 2) {
    const a = Math.max(sun[i], period.from),
      b = Math.min(sun[i + 1], period.to);
    if (a < b) minutes += uncovered(a, b, occupied, weighted);
  }
  return minutes;
}

function details(
  site: Site,
  points: Receiver[],
  period: TimeWindow,
  taken: ReturnType<typeof occupied>,
  id: number,
): Suggestion {
  const gains = new Map<number, number>();
  const total = gain(site, period, taken, (index, minutes) => {
    gains.set(index, (gains.get(index) ?? 0) + minutes);
  });
  const beneficiaries = [...gains.keys()].sort(
    (a, b) => gains.get(b)! - gains.get(a)!,
  );
  const best = beneficiaries[0];
  const pin = points[best];
  const sunAt = (index: number) =>
    sunlight(points[index], period, taken.get(index));
  // Preview at a minute where this roof actually helps the highlighted
  // point. Prefer a long interval and a time near its middle.
  const available = new Uint8Array(day.length);
  gain(site, period, taken, (index, _minutes, a, b) => {
    if (index !== best) return;
    const prefix = taken.get(index)?.minutes;
    for (let i = a; i < b; i++)
      if (!prefix || prefix[i + 1] === prefix[i]) available[i] = 1;
  });
  let run = 0,
    longest = 0,
    minute = start;
  for (let i = 0; i < available.length; i++) {
    run = available[i] ? run + 1 : 0;
    if (run > longest) {
      longest = run;
      minute = start + i - Math.floor(run / 2);
    }
  }
  const { plot, walk } = site;
  const included = plot
    ? Array.from({ length: plot.count }, (_, i) => plot.first + i)
    : walk
      ? walk.path.map((_, i) => walk.first + i)
      : beneficiaries;
  return {
    roof: { ...site.roof, id },
    pin,
    minute,
    plot,
    walk: walk
      ? {
          path: walk.path,
          traffic: walk.rate / averageRate,
          before:
            included.reduce(
              (sum, index) =>
                sum + sunlight(points[index], period, taken.get(index), true),
              0,
            ) / totalWeight(period),
          added:
            gain(site, period, taken, undefined, true) / totalWeight(period),
        }
      : undefined,
    street:
      plot || walk
        ? pin.street
          ? 'Near ' + pin.street
          : walk
            ? 'Mapped footpath'
            : 'Mapped playground'
        : beneficiaries.map((index) => points[index].street).find(Boolean) ||
          'Mapped seating',
    area: pin.area,
    pinGain: gains.get(best)!,
    pinSun: sunAt(best),
    gain: total,
    points: included.length,
    exposed: included.reduce((sum, index) => sum + sunAt(index), 0),
  };
}

export function recommend(
  heatmap: Heatmap,
  city: ShadeCity,
  roofs: readonly Canopy[],
  period: TimeWindow,
  near?: Point,
  goal: Goal = 'benches',
) {
  const data = heatmap[goal];
  if (!data) return [];
  const taken = occupied(data.points, roofs);
  const ranked = [];
  const exposed = new Map<Plot, boolean>();
  for (const site of data.sites) {
    if (near && squared(site.roof, near) > searchRadius ** 2) continue;
    // On a walk each sample represents one metre. The common time
    // denominator cancels when comparing sites for the same window.
    const score = (window: TimeWindow) =>
      site.walk
        ? site.walk.rate * gain(site, window, taken, undefined, true)
        : gain(site, window, taken);
    const minutes = score(period);
    if (!minutes) continue;
    const { plot } = site;
    // Large, completely sunny playgrounds can all receive 18 m². Prefer
    // exposed sites and compare what fraction of each would gain shade.
    if (plot && !exposed.has(plot)) {
      let total = 0;
      for (let i = plot.first; i < plot.first + plot.count; i++) {
        total += sunlight(data.points[i], period, taken.get(i));
      }
      exposed.set(plot, total >= 0.75 * plot.count * (period.to - period.from));
    }
    ranked.push({
      site,
      high: plot ? Number(exposed.get(plot)) : 0,
      priority: plot ? minutes / plot.count : minutes,
      daily: period === windows[0] ? minutes : score(windows[0]),
    });
  }
  ranked.sort(
    (a, b) =>
      b.high - a.high ||
      b.priority - a.priority ||
      b.daily - a.daily ||
      (near ? squared(a.site.roof, near) - squared(b.site.roof, near) : 0),
  );
  const selected: Suggestion[] = [];
  const id = newCanopy(roofs).id;
  const separation = near ? 50 : 500;
  for (const { site } of ranked) {
    if (
      selected.some(
        (other) =>
          (site.plot && site.plot === other.plot) ||
          squared(other.roof, site.roof) < separation ** 2,
      )
    )
      continue;
    if (problem({ ...site.roof, id }, roofs, city)) continue;
    selected.push(details(site, data.points, period, taken, id));
    if (selected.length === shortlistSize) break;
  }
  return selected;
}
