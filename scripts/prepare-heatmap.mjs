// Invoke through scripts/prepare-shade.py --heatmap. The calculations
// deliberately import the simulator's actual sunlight and placement code.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  contains,
  footprint,
  intersects,
  ShadeCity,
} from '../features/shade-simulator/city.ts';
import {
  cellCenter,
  sampleSun,
  windows,
} from '../features/shade-simulator/exposure.ts';
import { newCanopy, position } from '../features/shade-simulator/placement.ts';
import { atPoint, candidates } from '../features/shade-simulator/shadows.ts';
import {
  day,
  modelPoint,
  seatLevel,
  sitePoint,
  sun,
} from '../features/shade-simulator/simulation.ts';

import {
  consider,
  localRing,
  ranges,
  readSurvey,
  record,
} from './shade-sites.mjs';
const dir = process.argv[2];
const { input, city, frame, traffic } = readSurvey(dir);

function field() {
  const mask = readFileSync(join(dir, 'mask.bin'));
  if (frame.width * frame.height !== mask.length)
    throw new Error('Invalid pedestrian grid');
  const cells = new Uint32Array(mask.length);
  let count = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 4) {
      cells[i] = mask[i];
      continue;
    }
    const p = cellCenter(frame, i % frame.width, Math.floor(i / frame.width));
    if (city.ground(p)) continue;
    cells[i] = sampleSun(city, p);
    count++;
  }
  console.log(count, 'samples over pedestrian areas');
  return cells;
}
function profiles() {
  const index = new ShadeCity().seats;
  const seats = [];
  for (const [x, y, street, area] of input.seats.sort(
    (a, b) => a[0] - b[0] || a[1] - b[1],
  )) {
    const p = sitePoint(x / 8, y / 8);
    if (city.ground(p)) continue;
    if (!city.seats.around(p, 0).some((q) => p.u === q.u && p.v === q.v))
      throw new Error('Bench inventory mismatch');
    // Several records describe modules or almost coincident locations.
    // Keep an evenly spaced sample without inferring the number of users.
    if (index.around(p, 1).some((q) => (q.u - p.u) ** 2 + (q.v - p.v) ** 2 < 1))
      continue;
    const local = candidates(city, p, 0);
    const exposed = day.map((light) => atPoint(local, p, light, []) === 'sun');
    const id = seats.length;
    seats.push([x, y, street, area, ...ranges((i) => exposed[i])]);
    index.add({ ...p, id, exposed }, p.u, p.v, p.u, p.v);
  }
  return { seats, index };
}

function proposals(index) {
  const output = new Map();
  const standard = newCanopy([]);
  let tested = 0;
  const [west, south, east, north] = city.bounds;
  const references = index.around({ u: 0, v: 0 }, 6500);
  for (const p of references) {
    const { x, y } = modelPoint(p.u, p.v);
    if (
      Math.min(x - west, east - x, y - south, north - y) < 50 ||
      !p.exposed.some(Boolean)
    )
      continue;
    const nearby = index
      .around(p, 19)
      .filter((q) => (p.u - q.u) ** 2 + (p.v - q.v) ** 2 < 19 ** 2);
    const anchors = [p];
    for (const q of nearby) {
      if (q.id > p.id && (p.u - q.u) ** 2 + (p.v - q.v) ** 2 < 5.5 ** 2) {
        anchors.push({ u: (p.u + q.u) / 2, v: (p.v + q.v) / 2 });
      }
    }
    const best = windows.map(() => ({ gain: 0, total: 0 }));
    // Compare 12 headings and offsets for the path of the sun. Include
    // midpoints of close pairs so a roof can protect more than one bench.
    for (const anchor of anchors) {
      for (const minute of [840, 660, 1080, 750, 960, 0, 600, 1140]) {
        const shift = minute ? sun(minute) : { u: 0, v: 0 };
        const h = standard.height - seatLevel;
        const center = position(standard, {
          u: anchor.u + h * shift.u,
          v: anchor.v + h * shift.v,
        });
        for (let angle = -90; angle < 90; angle += 15) {
          const roof = { ...center, angle };
          tested++;
          consider(best, roof, nearby, city, traffic);
        }
      }
    }
    for (const { roof } of best) {
      if (!roof) continue;
      const key = [roof.u, roof.v, roof.angle].join('/');
      if (output.has(key)) continue;
      const row = record(roof, index.around(roof, 12));
      if (row.length > 3) output.set(key, row);
    }
  }
  console.log(
    tested,
    'layouts searched,',
    references.length,
    'valid bench locations,',
    output.size,
    'shortlisted roofs',
  );
  return [...output.values()];
}

// Playgrounds use a separate objective. Each receptor represents one
// square metre. Align both roof orientations with this lattice so a
// translated 6 by 3 m rectangle never earns more than 18 m² per minute.
function playAreas() {
  const areas = [];
  let tested = 0;
  for (const polygon of input.playgrounds) {
    const shape = footprint(polygon.map(localRing), 0, 1);
    const { left, right, bottom, upper } = shape;
    const outside = footprint(
      [
        Float32Array.of(
          left - 10,
          bottom - 10,
          right + 10,
          bottom - 10,
          right + 10,
          upper + 10,
          left - 10,
          upper + 10,
        ),
        ...shape.rings,
      ],
      0,
      1,
    );
    const local = [],
      points = [];
    for (let u = Math.ceil(left); u <= right; u++) {
      for (let v = Math.ceil(bottom); v <= upper; v++) {
        const p = { u, v };
        if (!contains(shape, u, v) || city.ground(p)) continue;
        const near = candidates(city, p, 0);
        const exposed = day.map(
          (light) => atPoint(near, p, light, []) === 'sun',
        );
        local.push({ ...p, exposed, id: points.length });
        points.push([u, v, ...ranges((i) => exposed[i])]);
      }
    }
    if (!points.length) continue;
    const center = modelPoint((left + right) / 2, (bottom + upper) / 2);
    let street = '',
      area = '',
      minDistance = 200 ** 2;
    for (const [x, y, name, district] of input.seats) {
      const d = (x / 8 - center.x) ** 2 + (y / 8 - center.y) ** 2;
      if (name && d < minDistance) {
        minDistance = d;
        street = name;
        area = district;
      }
    }
    const best = windows.map(() => ({ gain: 0, total: 0 }));
    for (const p of local) {
      // Check the whole perimeter against the polygon's complement.
      for (const angle of [0, 90]) {
        const roof = { ...newCanopy([]), u: p.u, v: p.v, angle };
        const a = angle ? 1.5 : 3,
          b = angle ? 3 : 1.5;
        const { u, v } = p;
        if (
          intersects(outside, u - a, v - b, 2 * a, 0) ||
          intersects(outside, u - a, v + b, 2 * a, 0) ||
          intersects(outside, u - a, v - b, 0, 2 * b) ||
          intersects(outside, u + a, v - b, 0, 2 * b) ||
          shape.rings
            .slice(1)
            .some(
              (ring) =>
                Math.abs(ring[0] - u) <= a && Math.abs(ring[1] - v) <= b,
            )
        )
          continue;
        tested++;
        consider(best, roof, local, city, traffic);
      }
    }
    const plans = [...new Set(best.map((item) => item.roof).filter(Boolean))]
      .map((roof) => record(roof, local))
      .filter((row) => row.length > 3);
    areas.push({ street, area, points, plans, polygon });
  }
  console.log(
    areas.length,
    'playgrounds,',
    tested,
    'layouts compared,',
    areas.filter((p) => p.plans.length).length,
    'with suggestions',
  );
  return areas;
}
function write(cells, data) {
  const header = Buffer.alloc(20);
  header.write('BCN4');
  header.writeUInt32LE(frame.width, 4);
  header.writeUInt32LE(frame.height, 8);
  header.writeUInt32LE(frame.step, 12);
  header.writeUInt32LE(data.length, 16);
  const bytes = gzipSync(
    Buffer.concat([header, new Uint8Array(cells.buffer), data]),
    { level: 9 },
  );
  writeFileSync('public/shade/heatmap.bin.gz', bytes);
  console.log('heatmap.bin.gz', bytes.length, 'bytes');
}

const cells = field();
const { seats, index } = profiles();

write(
  cells,
  Buffer.from(
    JSON.stringify({
      seats,
      plans: proposals(index),
      playgrounds: playAreas(),
    }),
  ),
);
