// Common survey inputs, physical constraints and minute-level scoring for all goals.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  decodeCity,
  footprint,
  ShadeCity,
} from '../features/shade-simulator/city.ts';
import { gridFrame, windows } from '../features/shade-simulator/exposure.ts';
import { problem } from '../features/shade-simulator/placement.ts';
import { underRoof } from '../features/shade-simulator/shadows.ts';
import {
  axes,
  day,
  modelPoint,
  seatLevel,
  sitePoint,
} from '../features/shade-simulator/simulation.ts';

export function readSurvey(dir) {
  const input = JSON.parse(readFileSync(join(dir, 'walks.json'), 'utf8'));
  const bytes = (name) =>
    Uint8Array.from(
      gunzipSync(readFileSync('public/shade/' + name + '.bin.gz')),
    ).buffer;
  const city = decodeCity(bytes('surfaces'), bytes('inventory'));
  if (input.bounds.some((n, i) => Math.abs(n - city.bounds[i]) > 0.01))
    throw new Error('Model extent mismatch');
  const frame = gridFrame(city.bounds, input.step);

  return { input, city, frame, traffic: exclusions(input) };
}

// Half-open ranges are compact even at one-minute precision.
export function ranges(test) {
  const edges = [];
  let previous = false;
  for (let i = 0; i < day.length; i++) {
    const active = test(i);
    if (active !== previous) edges.push(i);
    previous = active;
  }
  if (previous) edges.push(day.length);
  return edges;
}

function clearance(roof, traffic, city) {
  const { x, y } = modelPoint(roof.u, roof.v);
  const [west, south, east, north] = city.bounds;
  if (Math.min(x - west, east - x, y - south, north - y) < 50) return false;
  // Standard editor validation, plus a small setback and additional obstacles.
  const buffer = {
    ...roof,
    length: roof.length + 0.6,
    width: roof.width + 0.6,
  };
  if (problem(buffer, [], city) || problem(buffer, [], traffic)) return false;
  const { c, s } = axes(roof);
  for (const t of city.trees.around(roof, 10)) {
    const u = t.u - roof.u,
      v = t.v - roof.v;
    const z = Math.max(
      0,
      (t.top - t.halfHeight - roof.height - 0.3) / t.halfHeight,
    );
    if (z >= 1) continue;
    const dx = Math.max(0, Math.abs(u * c + v * s) - buffer.length / 2);
    const dy = Math.max(0, Math.abs(v * c - u * s) - buffer.width / 2);
    if (dx * dx + dy * dy < t.radius * t.radius * (1 - z * z)) return false;
  }
  // Reject supports touching a recorded bench point.
  return city.seats.around(roof, 4).every((p) => {
    const u = p.u - roof.u,
      v = p.v - roof.v;
    return (
      (Math.abs(u * c + v * s) - (roof.length / 2 - 0.32)) ** 2 +
        (Math.abs(v * c - u * s) - (roof.width / 2 - 0.16)) ** 2 >
      0.55 ** 2
    );
  });
}

function estimate(roof, local, weights) {
  const { c, s } = axes(roof);
  const hits = [0, 0, 0, 0];
  const h = roof.height - seatLevel;
  for (const p of local) {
    const du = p.u - roof.u,
      dv = p.v - roof.v;
    if (du * du + dv * dv > 12 ** 2) continue;
    for (let i = 5; i < day.length; i += 10) {
      if (!p.exposed[i]) continue;
      const u = du + day[i].u * h,
        v = dv + day[i].v * h;
      if (
        Math.abs(u * c + v * s) <= roof.length / 2 &&
        Math.abs(v * c - u * s) <= roof.width / 2
      ) {
        const amount = weights ? weights[i] : 1;
        hits[0] += amount;
        hits[i < windows[1].to ? 1 : i < windows[2].to ? 2 : 3] += amount;
      }
    }
  }
  return hits;
}

export function consider(best, roof, local, city, traffic, weights) {
  const gains = estimate(roof, local, weights);
  const improves = (previous, k) =>
    gains[k] > previous.gain ||
    (gains[k] && gains[k] === previous.gain && gains[0] > previous.total);
  if (!best.some(improves) || !clearance(roof, traffic, city)) return;
  for (let k = 0; k < best.length; k++) {
    if (improves(best[k], k))
      best[k] = { gain: gains[k], total: gains[0], roof };
  }
}

export function localRing(ring) {
  return Float32Array.from(
    ring.flatMap(([x, y]) => {
      const p = sitePoint(x, y);
      return [p.u, p.v];
    }),
  );
}

function exclusions(input) {
  const traffic = new ShadeCity();
  for (const polygon of input.avoid) {
    traffic.addBody(footprint(polygon.map(localRing), 0, 1));
  }
  return traffic;
}

export function record(roof, local) {
  const row = [roof.u * 4, roof.v * 4, roof.angle];
  // Re-evaluate the shortlist exactly. Only previously sunlit minutes
  // count, and each triple credits one receiver for one non-overlapping span.
  for (const q of local) {
    if ((q.u - roof.u) ** 2 + (q.v - roof.v) ** 2 > 12 ** 2) continue;
    const edges = ranges(
      (i) => q.exposed[i] && underRoof(roof, q, day[i], seatLevel),
    );
    for (let j = 0; j < edges.length; j += 2)
      row.push(q.id, edges[j], edges[j + 1]);
  }
  return row;
}
