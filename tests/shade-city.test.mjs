import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  ShadeCity,
  footprint,
  contains,
  decodeCity,
} from '../features/shade-simulator/city.ts';
import {
  behindWall,
  clearView,
  locations,
  openSpot,
} from '../features/shade-simulator/locations.ts';
import {
  position,
  newCanopy,
  problem,
  validLayout,
} from '../features/shade-simulator/placement.ts';
import {
  atPoint,
  benchBaseline,
  buildingShade,
  candidates,
  crownShadow,
  extraGround,
  existingShade,
  project,
  studySpot,
} from '../features/shade-simulator/shadows.ts';
import {
  coverage,
  day,
  dailyShade,
  end,
  modelPoint,
  preset,
  seatLevel,
  sitePoint,
  start,
  sun,
} from '../features/shade-simulator/simulation.ts';
import {
  groundSurface,
  neighborhood,
  ink,
} from '../features/shade-simulator/surface.ts';

const zero = { u: 0, v: 0 },
  east = { u: 1, v: 0 },
  west = { u: -1, v: 0 };
const roof = newCanopy([]);
const seed = {
  ...zero,
  radius: 2,
  top: 9,
  halfHeight: 3,
  embedded: false,
  palm: false,
  estimated: false,
};
const ring = (u0, v0, u1, v1) =>
  Float32Array.of(u0, v0, u1, v0, u1, v1, u0, v1);
const box = (x0, y0, x1, y1, h = 10, base = 0) =>
  footprint([ring(x0, y0, x1, y1)], base, h);
const near = (a, b) =>
  assert.ok(Math.abs(a - b) < 1e-6, a + ' should equal ' + b);

test('building rays cross walls, including thin, elevated and hollow footprints', () => {
  const walls = footprint([ring(-4, -4, 4, 4), ring(-2, -2, 2, 2)], 0, 10);
  assert.equal(contains(walls, 0, 0), false);
  assert.equal(buildingShade(walls, 0, 0, zero, 0), false);
  assert.equal(buildingShade(walls, 0, 0, east, 0), true);
  assert.equal(buildingShade(walls, 0, 0, east, 9), false);
  const ledge = box(3, -2, 3.1, 2, 8, 2);
  assert.equal(buildingShade(ledge, 0, 0, west, 0), false);
  assert.equal(buildingShade(ledge, 0, 0, east, 0), true);
  assert.equal(buildingShade(ledge, 2, 0, east, 0), false);
  assert.equal(buildingShade(ledge, 2, 0, east, seatLevel), true);
  assert.equal(buildingShade(ledge, 0, 0, east, 0, 2.9), false);
  assert.equal(buildingShade(ledge, 0, 0, east, 8), false);
  const city = new ShadeCity();
  city.addBody(ledge);
  assert.equal(behindWall(city, { origin: modelPoint(12, 0, 12) }, zero), true);
  assert.equal(
    behindWall(city, { origin: modelPoint(-12, 0, 12) }, zero),
    false,
  );
});

test('trees project an offset ellipse, a narrow stem and a shorter reach at seated height', () => {
  const city = new ShadeCity();
  city.addTree(seed);
  const nearTrees = candidates(city, zero, 10);
  const crown = crownShadow(seed, east, 0);
  near(crown.u, -6);
  near(crown.long, Math.sqrt(13));
  near(crown.short, 2);
  near(crownShadow(seed, east, seatLevel).u, -4.8);
  const field = project(nearTrees, zero, 10, east, 0);
  assert.equal(existingShade(field, -9, 0), 'tree');
  assert.equal(existingShade(field, -1, 0.05), 'tree');
  assert.equal(existingShade(field, -1, 0.4), undefined);
  assert.equal(existingShade(field, -6, 2.1), undefined);
  assert.equal(atPoint(nearTrees, { u: -9, v: 0 }, east, []), 'sun');
  assert.equal(atPoint(nearTrees, { u: -6, v: 0 }, east, []), 'tree');
  assert.equal(atPoint(nearTrees, { u: -6, v: 0 }, west, []), 'sun');
});

test('only sunlit land earns new shade, including when projected roofs overlap', () => {
  const city = new ShadeCity();
  assert.equal(extraGround(city, [roof], zero, zero), 18);
  assert.equal(extraGround(city, [roof, { ...roof, u: 3 }], zero, zero), 27);
  assert.equal(extraGround(city, [{ ...roof, u: 100 }], zero, zero), 0);
  assert.equal(extraGround(city, [{ ...roof, angle: 35 }], zero, zero), 18);
  city.addBody(box(-4, -3, 0, 3));
  assert.equal(extraGround(city, [roof], zero, zero), 9);
  city.addBody(box(0, -3, 1, 3, 0));
  assert.equal(extraGround(city, [roof], zero, zero), 6);
  city.addTree({ ...seed, radius: 7 });
  assert.equal(extraGround(city, [roof], zero, zero), 0);
  const existing = candidates(city, zero, 5);
  assert.equal(atPoint(existing, { u: -2, v: 0 }, zero, [roof]), 'building');
  assert.equal(atPoint(existing, { u: 2, v: 0 }, zero, [roof]), 'tree');
  assert.equal(
    atPoint(existing, { u: 10, v: 0 }, zero, [{ ...roof, u: 10 }]),
    'canopy',
  );
});

test('height-aware indexing includes remote towers even when their base is off screen', () => {
  const city = new ShadeCity();
  const light = sun(end);
  assert.ok([sun(start), ...day, light].every((s) => Math.hypot(s.u, s.v) < 3));
  const x = light.u * 175,
    y = light.v * 175;
  const tower = box(x - 1, y - 1, x + 1, y + 1, 185);
  city.addBody(tower);
  assert.equal(atPoint(candidates(city, zero, 0), zero, light, []), 'building');
  assert.equal(
    project(candidates(city, zero, 15), zero, 15, light, 0).buildings[0],
    tower,
  );
  assert.equal(extraGround(city, [roof], zero, zero), 18);
});

test('placement rejects crossed walls, interior sheds, water and trunks but permits courtyards', () => {
  const city = new ShadeCity();
  city.addBody(footprint([ring(-12, -12, 12, 12), ring(-4, -4, 4, 4)], 0, 15));
  assert.equal(problem(roof, [], city), undefined);
  assert.match(problem({ ...roof, u: 2 }, [], city), /building/);
  city.addBody(box(-0.1, -0.1, 0.1, 0.1, 10, 5));
  assert.equal(problem(roof, [], city), undefined);
  assert.match(problem({ ...roof, height: 6 }, [], city), /building/);
  city.addBody(box(-1, -30, 1, 30, 0));
  assert.match(problem(roof, [], city), /dry land/);
  const park = new ShadeCity();
  park.addTree(seed);
  assert.match(problem(roof, [], park), /trunk/);
  assert.equal(problem({ ...roof, v: 2 }, [], park), undefined);
  assert.equal(
    park.ground({ u: 40000, v: 1 }),
    'Choose a spot inside the city model.',
  );
});

test('the surface paints existing shade over proposals and includes the hole and all wall quads', () => {
  const city = new ShadeCity();
  city.addBody(footprint([ring(-5, -5, 5, 5), ring(-3, -3, 3, 3)], 1, 10));
  city.addTree(seed);
  const surface = groundSurface(neighborhood(city, zero, 140), east, [roof]);
  const paths = [];
  let moves = [];
  surface.paint({
    beginPath() {
      moves = [];
    },
    moveTo(...p) {
      moves.push(p);
    },
    lineTo() {},
    closePath() {},
    ellipse(...ellipse) {
      moves.push(ellipse);
    },
    fill(rule) {
      paths.push({ color: this.fillStyle, rule, moves });
    },
  });
  assert.deepEqual(
    paths.map((p) => p.color),
    [ink.canopy, ink.tree, ink.tree, ink.building, ink.building],
  );
  assert.deepEqual(paths[0].moves[0], [-7, -1.5]);
  assert.deepEqual(paths[2].moves[0].slice(0, 2), [-6, 0]);
  near(paths[2].moves[0][2], Math.sqrt(13));
  assert.equal(paths[2].moves[0][3], 2);
  assert.equal(paths[3].rule, 'evenodd');
  assert.equal(paths[3].moves.length, 2);
  assert.equal(paths[4].moves.length, 8);
});

function raw(name) {
  const zip = readFileSync(
    new URL('../public/shade/' + name + '.bin.gz', import.meta.url),
  );
  return Uint8Array.from(gunzipSync(zip)).buffer;
}
const surfaces = raw('surfaces'),
  inventory = raw('inventory');
const city = decodeCity(surfaces, inventory);

test('the shipped layers match the current city frame and detect bad or mixed downloads', () => {
  assert.equal(city.buildings.count, 60426);
  assert.equal(city.water.count, 424);
  assert.equal(city.trees.count, 94637);
  assert.equal(city.seats.count, 11802);
  assert.throws(() => decodeCity(inventory, surfaces));
  assert.throws(() => decodeCity(surfaces.slice(0, 150), inventory));
  const corrupted = surfaces.slice(0);
  new DataView(corrupted).setFloat32(16, 1234, true);
  assert.throws(() => decodeCity(corrupted, inventory), /match/);
});

test('each shortcut accepts a new canopy and supports a shade comparison at its own coordinates', () => {
  for (const { point: p, name } of locations) {
    const panel = position(roof, p);
    assert.equal(city.ground(p), undefined, name);
    assert.equal(problem(panel, [], city), undefined, name);
    assert.ok(validLayout([panel], city), name);
    const study = studySpot(city, p);
    const { added: gain, periods } = study.timeline([panel]);
    assert.equal(periods[0].from, 0);
    assert.equal(periods.at(-1).to, 600);
    const add = periods
      .filter((piece) => piece.source === 'canopy')
      .reduce((n, p) => n + p.to - p.from, 0);
    assert.equal(add, gain);
    assert.ok(study.existing + gain <= 600 && gain > 0, name);
    assert.equal(study.timeline([panel, panel]).added, gain);
    assert.equal(study.timeline([]).added, 0);
    const pose = clearView(city, p, 'street');
    const horizontal = pose.range * Math.cos((pose.pitch * Math.PI) / 180);
    const heading = (pose.heading * Math.PI) / 180;
    const origin = {
      x: pose.point.x - horizontal * Math.sin(heading),
      y: pose.point.y - horizontal * Math.cos(heading),
      z: pose.point.z - pose.range * Math.sin((pose.pitch * Math.PI) / 180),
    };
    assert.equal(behindWall(city, { origin }, p, 1.4), false, name);
  }
  for (const [id, source, area] of [
    ['gotic', 'building', 0],
    ['arc', 'tree', 9.0625],
    ['poblenou', 'sun', 18],
  ]) {
    const p = locations.find((s) => s.id === id).point;
    const study = studySpot(city, p);
    const light = sun(660);
    assert.equal(study.now(light, []).source, source, id);
    assert.equal(extraGround(city, [position(roof, p)], light, p), area, id);
  }
});

test('arbitrary sites outside the shortcuts can be inspected and built on across the model', () => {
  const quadrants = new Set();
  for (let x = -3100; x <= 3100; x += 620) {
    for (let y = -2600; y <= 2600; y += 520) {
      const p = openSpot(city, sitePoint(x, y));
      if (!p) continue;
      assert.equal(city.ground(p), undefined);
      if (problem(position(roof, p), [], city)) continue;
      quadrants.add([Math.sign(x), Math.sign(y)].join('/'));
    }
  }
  for (const key of ['-1/-1', '1/1', '-1/1', '1/-1'])
    assert.ok(quadrants.has(key), key);
  assert.equal(openSpot(city, sitePoint(9000, 0)), undefined);
  assert.match(city.ground(sitePoint(3150, -2600)), /water/);
});

test('Universitat counts real late shade without double counting a proposed roof', () => {
  const nearby = candidates(city, { u: 4.75, v: 2.25 }, 21);
  const existing = day.map((s) => benchBaseline(nearby, s));
  assert.deepEqual(dailyShade([], 6, existing), {
    minutes: 4,
    periods: [{ from: 1166, to: 1170 }],
  });
  assert.equal(dailyShade(preset('staggered'), 6, existing).minutes, 450);
  assert.equal(dailyShade(preset('staggered'), 10, existing).minutes, 446);
  const light = sun(1169);
  const baseline = benchBaseline(nearby, light);
  const before = structuredClone(baseline);
  const initial = coverage([], light, baseline);
  const result = coverage(preset('wide'), light, baseline);
  assert.ok(initial.longest >= 6);
  assert.ok(result.total >= initial.total && result.total <= 33);
  assert.deepEqual(baseline, before);
});
