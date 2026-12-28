import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeCity } from '../features/shade-simulator/city.ts';
import {
  windows,
  summarize,
  sampled,
} from '../features/shade-simulator/exposure.ts';
import {
  averageRate,
  sunWeight,
  trafficWeights,
  totalWeight,
  routeLength,
} from '../features/shade-simulator/footfall.ts';
import { locations, distance } from '../features/shade-simulator/locations.ts';
import { ShadePlanner } from '../features/shade-simulator/planner.ts';
import {
  rankAreas,
  recommend,
  searchRadius,
} from '../features/shade-simulator/priorities.ts';
import { atPoint, candidates } from '../features/shade-simulator/shadows.ts';
import { shortlist } from '../features/shade-simulator/shortlist.ts';
import { day, start } from '../features/shade-simulator/simulation.ts';
import {
  decodeHeatmap,
  decodePedestrians,
} from '../features/shade-simulator/survey.ts';

const raw = (name) =>
  readFileSync(new URL('../public/shade/' + name + '.bin.gz', import.meta.url));
const unzip = (name) => Uint8Array.from(gunzipSync(raw(name))).buffer;
const city = decodeCity(unzip('surfaces'), unzip('inventory'));
const bytes = unzip('pedestrians');
const pedestrians = decodePedestrians(bytes, city);
const survey = { ...decodeHeatmap(unzip('heatmap'), city), pedestrians };
const [all, morning, midday, afternoon] = windows;
const walking = (period, near, roofs = []) =>
  recommend(survey, city, roofs, period, near, 'pedestrians');
const score = (s) => s.walk.added * s.walk.traffic;

test('walking layer shares the heatmap frame, rejects damaged data and distinguishes missing traffic from shade', () => {
  assert.equal(pedestrians.flow.length, survey.grid.cells.length);
  assert.equal(pedestrians.points.length, 12878 * routeLength);
  assert.equal(pedestrians.sites.length, 25727);
  assert.equal(pedestrians.flow.filter(Boolean).length, 434847);
  for (const offset of [0, 4, 8, 12, 16]) {
    const bad = bytes.slice(0);
    new Uint8Array(bad)[offset] ^= 1;
    assert.throws(() => decodePedestrians(bad, city));
  }
  assert.throws(() => decodePedestrians(bytes.slice(0, -8), city));
  const grid = {
    west: 0,
    north: 0,
    width: 4,
    height: 1,
    step: 3,
    cells: Uint32Array.of(sampled * 2 - 1, sampled, 1, sampled * 2 - 1),
  };
  assert.equal(
    summarize(grid, all, undefined, Infinity, Uint8Array.of(0, 0, 20, 0)),
    undefined,
  );
  const result = summarize(
    grid,
    all,
    undefined,
    Infinity,
    Uint8Array.of(60, 20, 20, 0),
  );
  assert.equal(result.count, 2);
  assert.deepEqual(result.walking, { traffic: 2, share: 75, exposure: 1.5 });
  assert.equal(averageRate, 20);
});

test('each 20-minute map reading gets the same weight as twenty one-minute observations', () => {
  for (const period of windows) {
    for (let j = 0; j < day.length; j += 20) {
      const n = trafficWeights.slice(j, j + 20).reduce((a, b) => a + b, 0);
      assert.equal(
        sunWeight(sampled | (1 << (j / 20)), period),
        j >= period.from && j < period.to ? n : 0,
      );
    }
    assert.equal(sunWeight(sampled * 2 - 1, period), totalWeight(period));
  }
  assert.ok(totalWeight(afternoon) > totalWeight(morning));
});

test('walking priority responds to both hourly volume and location, without changing ordinary sunlight rankings', () => {
  const first = walking(all);
  assert.match(first[0].street, /Rambla de Catalunya/);
  assert.equal(first[0].walk.added.toFixed(2), '4.73');
  assert.equal(first[0].walk.traffic, 6.55);
  assert.ok(first[1].walk.added > first[0].walk.added);
  assert.ok(first[3].walk.traffic > first[0].walk.traffic);
  const changed = walking(all, undefined, [first[0].roof]);
  assert.notEqual(changed[0].street, first[0].street);
  assert.ok(changed.every((s) => distance(s.roof, first[0].roof) > 2.9));
  const places = rankAreas(survey.grid, midday, pedestrians.flow);
  assert.equal(places.length, locations.length);
  places.forEach(({ stats, point }, i) => {
    assert.ok(stats.walking.traffic > 0);
    if (i)
      assert.ok(places[i - 1].stats.walking.exposure >= stats.walking.exposure);
    const nearby = walking(midday, point);
    assert.ok(nearby.length);
    for (const s of nearby) assert.ok(distance(point, s.roof) <= searchRadius);
  });
  assert.equal(rankAreas(survey.grid, midday)[0].stats.walking, undefined);
});

test('hourly demand and relative traffic both influence the walking shortlist', () => {
  // Compare an hour of morning shade with half an hour in the evening.
  const [a, b] = walking(all).map((s) =>
    pedestrians.sites.find(
      (p) => distance(s.roof, p.roof) < 0.001 && p.roof.angle === s.roof.angle,
    ),
  );
  const mock = (aRate, bRate) => ({
    pedestrians: {
      points: pedestrians.points,
      sites: [
        {
          ...a,
          walk: { ...a.walk, rate: aRate },
          intervals: [a.walk.first, 0, 60],
        },
        {
          ...b,
          walk: { ...b.walk, rate: bRate },
          intervals: [b.walk.first, 540, 570],
        },
      ],
    },
  });
  const ranked = (x, y) =>
    recommend(mock(x, y), city, [], all, undefined, 'pedestrians');
  // 30 late minutes carry more demand than 60 early ones.
  assert.equal(distance(ranked(20, 20)[0].roof, b.roof), 0);
  assert.equal(distance(ranked(24, 20)[0].roof, a.roof), 0);
  assert.equal(
    recommend(mock(10, 255), city, [], morning, undefined, 'pedestrians')
      .length,
    1,
  );
});

function verify(site, period, roofs) {
  let before = 0,
    added = 0;
  for (const p of site.walk.path) {
    const local = candidates(city, p, 0);
    assert.equal(city.ground(p), undefined);
    for (let i = period.from; i < period.to; i++) {
      if (atPoint(local, p, day[i], roofs) !== 'sun') continue;
      before += trafficWeights[i];
      if (atPoint(local, p, day[i], [site.roof]) === 'canopy')
        added += trafficWeights[i];
    }
  }
  assert.equal(site.walk.before, before / totalWeight(period));
  assert.equal(site.walk.added, added / totalWeight(period));
  const blockers = candidates(city, site.pin, 0);
  assert.equal(
    atPoint(blockers, site.pin, day[site.minute - start], roofs),
    'sun',
  );
  assert.equal(
    atPoint(blockers, site.pin, day[site.minute - start], [site.roof]),
    'canopy',
  );
}
test('fresh rays confirm all four shortlists and GeoJSON, including shade already added to the design', () => {
  const leaders = new Set();
  for (const period of windows) {
    const sites = walking(period);
    const collection = shortlist(sites, period);
    assert.equal(sites.length, 5);
    leaders.add(sites[0].street);
    for (const [i, site] of sites.entries()) {
      verify(site, period, []);
      for (const other of sites.slice(0, i)) {
        assert.ok(distance(other.roof, site.roof) >= 500);
        assert.ok(score(other) >= score(site));
      }
      const p = collection.features[i].properties;
      assert.equal(p.goal, 'pedestrians');
      assert.equal(p.traffic_weighted_gain_m, score(site));
      assert.equal(p.avg_added_shade_m, site.walk.added);
      assert.equal(p.avg_sun_after_m, site.walk.before - site.walk.added);
      assert.equal(p.walk_samples_lon_lat.length, routeLength);
      assert.equal(p.bench_points, undefined);
      assert.equal(p.play_area_m2, undefined);
    }
  }
  assert.equal(leaders.size, 4);
  const current = walking(all)[0].roof;
  for (const site of walking(all, current, [current]))
    verify(site, all, [current]);
});

test('optional traffic survey cancels cleanly, retries and follows changed filters without a duplicate request', async (t) => {
  let complete;
  const updates = [];
  let requests = 0;
  const planner = new ShadePlanner(city, () => updates.push(planner.state));
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url === './shade/heatmap.bin.gz') return new Response(unzip('heatmap'));
    assert.equal(url, './shade/pedestrians.bin.gz');
    requests++;
    return new Promise((resolve) => {
      complete = resolve;
      signal.addEventListener('abort', () => resolve(new Response(bytes)));
    });
  });
  await planner.open([]);
  assert.equal(requests, 0);
  planner.search(all, undefined, 'pedestrians');
  assert.equal(planner.state.trafficStatus, 'loading');
  planner.search(morning, undefined, 'playgrounds');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(planner.state.goal, 'playgrounds');
  assert.ok(planner.selected.plot);
  planner.search(all, undefined, 'pedestrians');
  complete(new Response('bad response'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(planner.state.trafficStatus, 'error');
  assert.equal(planner.selected, undefined);
  planner.search(all, undefined, 'pedestrians');
  planner.search(midday, locations[0].point);
  assert.equal(requests, 3);
  complete(new Response(bytes));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(planner.state.period, midday);
  assert.equal(planner.state.near, locations[0].point);
  assert.ok(planner.selected.walk);
  planner.close();
  await planner.open([]);
  assert.equal(requests, 3);
  assert.ok(planner.selected.walk);
  assert.ok(updates.length);
  planner.dispose();
  assert.equal(planner.state, undefined);
});
