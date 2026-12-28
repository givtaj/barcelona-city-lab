import assert from 'node:assert/strict';
import test from 'node:test';
import {
  coverage,
  dailyShade,
  end,
  hitTest,
  intersect,
  modelPoint,
  preset,
  seatLevel,
  shadow,
  start,
  sun,
} from '../features/shade-simulator/simulation.ts';
import { problem } from '../features/shade-simulator/placement.ts';
import { ShadeCity } from '../features/shade-simulator/city.ts';

const city = new ShadeCity();

function close(value, expected, tolerance = 0.000001) {
  assert.ok(
    Math.abs(value - expected) < tolerance,
    value + ' differs from ' + expected,
  );
}

const overhead = { u: 0, v: 0 };
const roof = preset('centred')[0];

test('the three 72 m² examples reproduce the independent July study at one-minute resolution', () => {
  for (const [layout, from, to, ten] of [
    ['centred', 741, 1026, 285],
    ['staggered', 627, 1073, 446],
    ['wide', 583, 1091, 0],
  ]) {
    const panels = preset(layout);
    assert.equal(
      panels.reduce((s, p) => s + p.length * p.width, 0),
      72,
    );
    assert.deepEqual(dailyShade(panels, 6), {
      minutes: to - from,
      periods: [{ from, to }],
    });
    assert.equal(dailyShade(panels, 10).minutes, ten);
    for (const panel of panels)
      assert.equal(problem(panel, panels, city), undefined);
  }
  close(coverage(preset('centred'), sun(840)).total, 23.255354);
  close(coverage(preset('staggered'), sun(660)).total, 10.719792);
  assert.deepEqual(
    coverage(preset('wide'), sun(840)).rows.map((r) => r.shaded),
    [9, 9, 0],
  );
  assert.deepEqual(dailyShade([], 6), { minutes: 0, periods: [] });
});

test('projected footprints shift toward the west in the morning and east in the evening', () => {
  const base = modelPoint(roof.u, roof.v);
  for (const minute of [start, 840, end]) {
    const light = sun(minute);
    const ground = shadow(roof, light);
    const head = shadow(roof, light, seatLevel);
    const at = modelPoint(ground.u, ground.v);
    close((head.u - roof.u) / (ground.u - roof.u), 0.7);
    close((head.v - roof.v) / (ground.v - roof.v), 0.7);
    if (minute === start) assert.ok(at.x < base.x);
    if (minute === end) assert.ok(at.x > base.x);
    if (minute === 840) assert.ok(at.y > base.y);
  }
});

test('rotated rectangles clip analytically and never add disjoint shade to reach the target', () => {
  close(coverage([{ ...roof, angle: 90 }], overhead).longest, 3);
  close(coverage([{ ...roof, angle: -45 }], overhead).longest, 3 * Math.SQRT2);
  const a = { ...roof, u: -13, length: 4 };
  const b = { ...roof, u: -4, length: 4 };
  const apart = coverage([b, a], overhead);
  assert.equal(apart.total, 8);
  assert.equal(apart.longest, 4);
  assert.equal(apart.rows[0].spans.length, 2);
  const adjacent = coverage([a, { ...b, u: -9 }], overhead);
  assert.equal(adjacent.longest, 8);
  const overlap = coverage([a, { ...b, u: -11 }, a], overhead);
  assert.equal(overlap.total, 6);
  assert.equal(overlap.longest, 6);
  assert.equal(
    coverage([{ ...roof, u: -17, length: 4 }], overhead).total,
    1.25,
  );
});

test('the same model frame serves oblique cursor rays, elevated roof picks and rotated hit boxes', () => {
  const from = modelPoint(3, -10, 20);
  const at = modelPoint(roof.u + 3, roof.v, 4);
  const ray = {
    origin: from,
    direction: { x: at.x - from.x, y: at.y - from.y, z: at.z - from.z },
  };
  close(intersect(ray, 4).u, roof.u + 3);
  close(intersect(ray, 4).v, roof.v);
  assert.notEqual(intersect(ray).u, intersect(ray, 4).u);
  assert.equal(hitTest(ray, [roof]), roof);
  assert.equal(hitTest(ray, [{ ...roof, angle: 90 }]), undefined);
  assert.equal(
    intersect({ ...ray, direction: { x: 1, y: 0, z: 0 } }),
    undefined,
  );
  assert.equal(intersect({ ...ray, origin: modelPoint(1, 1, -1) }), undefined);
});

test('placement validates all four corners and separates rotated roof footprints', () => {
  const other = { ...roof, id: 2, u: 1, v: 5, angle: 45 };
  assert.match(problem(other, [roof], city), /space/);
  assert.equal(problem({ ...other, u: 5 }, [roof], city), undefined);
  assert.equal(problem({ ...other, v: 500 }, [], city), undefined);
  assert.equal(problem(roof, [roof], city), undefined);
  const edge = new ShadeCity();
  edge.bounds[2] = modelPoint(0, 0).x + 5.8;
  assert.match(
    problem({ ...other, u: 0, v: 0, angle: -45 }, [], edge),
    /city model/,
  );
  assert.equal(
    problem({ ...other, u: 0, v: 0, angle: 0 }, [], edge),
    undefined,
  );
});
