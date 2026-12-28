import assert from 'node:assert/strict';
import test from 'node:test';
import {
  berths,
  harborCycleSeconds,
  harborRoutes,
  sampleHarbor,
} from '../features/living-port-vell/simulation.ts';

function distance(a, b) {
  return Math.hypot(a.longitude - b.longitude, a.latitude - b.latitude);
}

test('sampling depends on logical time, including after seeking backward', () => {
  const expected = sampleHarbor(17.25);
  sampleHarbor(1000);
  sampleHarbor(0);
  assert.deepEqual(sampleHarbor(17.25), expected);
  assert.deepEqual(sampleHarbor(17.25 + harborCycleSeconds * 10), expected);
});

test('all 12 boats keep unique stable IDs across phases and cycles', () => {
  const ids = sampleHarbor(0).map((boat) => boat.id);
  assert.equal(ids.length, 12);
  assert.equal(new Set(ids).size, 12);
  for (const time of [1, 40, 48, 95, 96, 1000]) {
    assert.deepEqual(
      sampleHarbor(time).map((boat) => boat.id),
      ids,
    );
  }
});

test('the preview has three immutable routes and three distinct berths', () => {
  assert.equal(harborRoutes.length, 3);
  assert.equal(berths.length, 3);
  assert.equal(new Set(berths.map((berth) => berth.id)).size, 3);
  assert.equal(
    new Set(berths.map((berth) => `${berth.longitude},${berth.latitude}`)).size,
    3,
  );
  assert.ok(Object.isFrozen(berths));
  assert.ok(Object.isFrozen(harborRoutes));
  for (const route of harborRoutes) {
    assert.deepEqual(route[0], route.at(-1));
    assert.ok(Object.isFrozen(route));
    assert.ok(route.every(Object.isFrozen));
  }
});

test('boat positions remain finite inside the authored Port Vell extent', () => {
  for (const time of [
    ...Array.from({ length: 769 }, (_, i) => i / 4),
    Number.MAX_VALUE,
  ]) {
    for (const boat of sampleHarbor(time)) {
      assert.ok(Number.isFinite(boat.longitude));
      assert.ok(Number.isFinite(boat.latitude));
      assert.ok(Number.isFinite(boat.height));
      assert.ok(boat.longitude >= 2.18435 && boat.longitude <= 2.1864);
      assert.ok(boat.latitude >= 41.37875 && boat.latitude <= 41.38015);
      assert.equal(boat.height, 2);
    }
  }
});

test('boats move toward a berth, dwell, then leave before repeating', () => {
  const start = sampleHarbor(0)[0];
  const approach = sampleHarbor(20)[0];
  const docked = sampleHarbor(40)[0];
  const stillDocked = sampleHarbor(47.99)[0];
  const departing = sampleHarbor(72)[0];
  assert.equal(approach.phase, 'arriving');
  assert.ok(distance(start, approach) > 0.0001);
  assert.ok(distance(approach, berths[0]) < distance(start, berths[0]));
  assert.equal(docked.phase, 'docked');
  assert.equal(distance(docked, berths[0]), 0);
  assert.deepEqual(docked, stillDocked);
  assert.equal(departing.phase, 'departing');
  assert.ok(distance(departing, berths[0]) > 0.0001);
  assert.deepEqual(sampleHarbor(harborCycleSeconds)[0], start);
});

test('position stays continuous at phase boundaries and every staggered loop wrap', () => {
  const epsilon = 0.0001;
  for (let time = 8; time <= harborCycleSeconds * 2; time += 8) {
    const before = sampleHarbor(time - epsilon);
    const after = sampleHarbor(time + epsilon);
    for (let index = 0; index < before.length; index++) {
      assert.ok(distance(before[index], after[index]) < 0.0000001);
    }
  }
});

test('invalid times fail clearly and negative times clamp to the start', () => {
  assert.deepEqual(sampleHarbor(-1), sampleHarbor(0));
  assert.deepEqual(sampleHarbor(-Number.MAX_VALUE), sampleHarbor(0));
  for (const time of [NaN, Infinity, -Infinity]) {
    assert.throws(() => sampleHarbor(time), {
      name: 'RangeError',
      message: 'Harbor elapsedSeconds must be finite.',
    });
  }
});
