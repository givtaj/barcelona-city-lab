// Run via prepare-shade.py --pedestrians. Compare identical roofs along
// each sampled walk before ranking different walks by traffic in the app.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { windows } from '../features/shade-simulator/exposure.ts';
import {
  routeLength,
  trafficWeights,
} from '../features/shade-simulator/footfall.ts';
import { newCanopy, position } from '../features/shade-simulator/placement.ts';
import { atPoint, candidates } from '../features/shade-simulator/shadows.ts';
import {
  axes,
  day,
  seatLevel,
  sitePoint,
  sun,
} from '../features/shade-simulator/simulation.ts';
import { consider, ranges, readSurvey, record } from './shade-sites.mjs';

const dir = process.argv[2];
const { city, frame, traffic } = readSurvey(dir);
const routes = JSON.parse(readFileSync(join(dir, 'routes.json'), 'utf8'));
const flow = readFileSync(join(dir, 'flow.bin'));
if (frame.width * frame.height !== flow.length)
  throw new Error('Invalid traffic grid');
const standard = newCanopy([]);
const shifts = [0, 600, 660, 750, 840, 960, 1080, 1140].map((minute) =>
  minute ? sun(minute) : { u: 0, v: 0 },
);

// Keep all four supports away from a 2 m wide walking corridor. Project
// onto each path segment, including the end tangents beyond the sample.
function clearWalk(roof, walk) {
  const { c, s } = axes(roof);
  for (const x of [-1, 1])
    for (const y of [-1, 1]) {
      const a = x * (roof.length / 2 - 0.32),
        b = y * (roof.width / 2 - 0.16);
      const u = roof.u + c * a - s * b,
        v = roof.v + s * a + c * b;
      for (let i = 1; i < walk.length; i++) {
        const before = walk[i - 1];
        const du = walk[i].u - before.u,
          dv = walk[i].v - before.v;
        const x = u - before.u,
          y = v - before.v;
        let t = (x * du + y * dv) / (du * du + dv * dv);
        if (i !== 1) t = Math.max(0, t);
        if (i !== walk.length - 1) t = Math.min(1, t);
        if ((x - t * du) ** 2 + (y - t * dv) ** 2 < 1) return false;
      }
    }
  return true;
}

let tested = 0;
function search([rate, street, area, ...xy]) {
  if (xy.length !== routeLength * 2)
    throw new Error('Unexpected survey length');
  const points = [];
  for (let id = 0; id < routeLength; id++) {
    const p = sitePoint(xy[2 * id] / 8, xy[2 * id + 1] / 8);
    if (city.ground(p) || traffic.ground(p)) return;
    points.push({ ...p, id, exposed: [], local: candidates(city, p, 0) });
  }
  const a = points[0],
    b = points.at(-1);
  const heading =
    Math.round((Math.atan2(b.v - a.v, b.u - a.u) * 180) / Math.PI / 5) * 5;
  const best = windows.map(() => ({ gain: 0, total: 0 }));
  // First pass at ten-minute resolution, matching the other two goals.
  for (const p of points)
    for (let i = 5; i < day.length; i += 10)
      p.exposed[i] = atPoint(p.local, p, day[i], []) === 'sun';
  const l = points[routeLength / 2 - 1],
    r = points[routeLength / 2];
  for (const shift of shifts) {
    const center = position(standard, {
      u: (l.u + r.u) / 2 + shift.u * (standard.height - seatLevel),
      v: (l.v + r.v) / 2 + shift.v * (standard.height - seatLevel),
    });
    for (const delta of [0, -15, 15, -30, 30, -45, 45, 90]) {
      const angle = ((heading + delta + 450) % 180) - 90;
      const roof = { ...center, angle };
      tested++;
      if (clearWalk(roof, points))
        consider(best, roof, points, city, traffic, trafficWeights);
    }
  }
  const roofs = [...new Set(best.map((item) => item.roof).filter(Boolean))];
  if (!roofs.length) return;
  // Use one-minute rays and the exact coordinates that the client reads.
  const samples = points.map((p) => {
    p.exposed = day.map((light) => atPoint(p.local, p, light, []) === 'sun');
    return [xy[2 * p.id], xy[2 * p.id + 1], ...ranges((i) => p.exposed[i])];
  });
  const plans = roofs
    .map((roof) => record(roof, points))
    .filter((row) => row.length > 3);
  if (plans.length) return [rate, street, area, samples, plans];
}

const saved = [];
for (const route of routes) {
  const data = search(route);
  if (data) saved.push(data);
}
const header = Buffer.alloc(20);
const payload = Buffer.from(JSON.stringify(saved));
header.write('BCN5');
header.writeUInt32LE(frame.width, 4);
header.writeUInt32LE(frame.height, 8);
header.writeUInt32LE(frame.step, 12);
header.writeUInt32LE(payload.length, 16);
const bytes = gzipSync(Buffer.concat([header, flow, payload]), { level: 9 });
writeFileSync('public/shade/pedestrians.bin.gz', bytes);
console.log(
  tested,
  'layouts tested,',
  saved.length,
  'walks,',
  saved.reduce((n, r) => n + r[4].length, 0),
  'roofs retained,',
  bytes.length,
  'bytes',
);
