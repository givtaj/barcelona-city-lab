import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  linkedView,
  openLinkedHeatmap,
} from '../components/city/heatmap-entry.ts';
import {
  decodeCity,
  ShadeCity,
  footprint,
} from '../features/shade-simulator/city.ts';
import {
  cellCenter,
  gridFrame,
  pixel,
  sampled,
  sampleSun,
  summarize,
  sunMinutes,
  windows,
  withRoofs,
} from '../features/shade-simulator/exposure.ts';
import { ShadeEditor } from '../features/shade-simulator/index.ts';
import { color } from '../features/shade-simulator/exposure-colors.ts';
import { localHours } from '../features/shade-simulator/surface.ts';
import { locations, distance } from '../features/shade-simulator/locations.ts';
import {
  newCanopy,
  problem,
  validLayout,
  limit,
} from '../features/shade-simulator/placement.ts';
import {
  decodeHeatmap,
  rankAreas,
  recommend,
  searchRadius,
} from '../features/shade-simulator/priorities.ts';
import {
  atPoint,
  candidates,
  studySpot,
  underRoof,
} from '../features/shade-simulator/shadows.ts';
import { shortlist } from '../features/shade-simulator/shortlist.ts';
import {
  atLocation,
  day,
  modelPoint,
  seatLevel,
  sitePoint,
  start,
  sun,
} from '../features/shade-simulator/simulation.ts';

const raw = (name) =>
  readFileSync(new URL('../public/shade/' + name + '.bin.gz', import.meta.url));
const decode = (zip) => Uint8Array.from(gunzipSync(zip)).buffer;
const city = decodeCity(decode(raw('surfaces')), decode(raw('inventory')));
const zip = raw('heatmap');
const bytes = decode(zip);
const survey = decodeHeatmap(bytes, city);
const [all, morning, midday, afternoon] = windows;

test('the heatmap occupies the same metre frame as the city and loads only compatible data', () => {
  const { grid, benches, playgrounds } = survey;
  assert.equal(benches.points.length, 11453);
  assert.equal(playgrounds.points.length, 55411);
  assert.equal(survey.plots.length, 221);
  assert.equal(benches.sites.length, 15758);
  assert.equal(playgrounds.sites.length, 456);
  assert.equal(new Set(playgrounds.sites.map((s) => s.plot)).size, 188);
  assert.deepEqual(summarize(grid, all), {
    count: 822722,
    average: 329,
    share: 36,
  });
  for (const [x, y] of [
    [1, 1],
    [1650, 1270],
    [grid.width - 1, grid.height - 1],
  ]) {
    const p = pixel(grid, cellCenter(grid, x, y));
    assert.ok(Math.abs(p.x - x - 0.5) < 1e-8 && Math.abs(p.y - y - 0.5) < 1e-8);
  }
  assert.throws(() => decodeHeatmap(bytes.slice(0, 200), city));
  assert.throws(() => decodeHeatmap(decode(raw('inventory')), city));
  const corrupt = bytes.slice(0);
  new DataView(corrupt).setUint32(12, 2, true);
  assert.throws(() => decodeHeatmap(corrupt, city));
  new DataView(corrupt).setUint32(12, 3, true);
  new DataView(corrupt).setUint32(20, 99, true);
  assert.throws(() => decodeHeatmap(corrupt, city));
});

test('missing samples, complete shade and direct sun remain distinct across time filters', () => {
  for (const n of [0, 1, 2, 3]) assert.equal(sunMinutes(n, all), undefined);
  assert.equal(sunMinutes(sampled, all), 0);
  const flags = sampled | 1 | (1 << 8) | (1 << 9) | (1 << 20) | (1 << 29);
  assert.deepEqual(
    windows.map((w) => sunMinutes(flags, w)),
    [100, 40, 40, 20],
  );
  const bright = sampled * 2 - 1;
  assert.deepEqual(
    windows.map((w) => sunMinutes(bright, w)),
    [600, 180, 240, 180],
  );
  const grid = {
    ...gridFrame([-6, -3, 6, 3], 3),
    cells: Uint32Array.from([bright, 0, 1, 2, 3, flags, sampled, 0]),
  };
  assert.deepEqual(summarize(grid, all), { count: 3, average: 233, share: 33 });
  assert.equal(summarize(grid, all, cellCenter(grid, 1, 0), 1), undefined);
  assert.deepEqual(summarize(grid, all, cellCenter(grid, 0, 0), 2), {
    count: 1,
    average: 600,
    share: 100,
  });
});

test('buildings, tree crowns and edited roofs change sun samples without double counting', () => {
  const bare = new ShadeCity();
  const origin = { u: 0, v: 0 };
  const exposed = sampleSun(bare, origin);
  assert.equal(sunMinutes(exposed, all), 600);
  bare.addBody(footprint([Float32Array.of(1, -8, 2, -8, 2, 8, 1, 8)], 0, 20));
  const wall = sampleSun(bare, origin);
  assert.ok(sunMinutes(wall, all) < 600 && sunMinutes(wall, all) > 0);
  bare.addTree({
    ...origin,
    top: 8,
    halfHeight: 3,
    radius: 5,
    palm: false,
    embedded: false,
    estimated: false,
  });
  assert.ok(sunMinutes(sampleSun(bare, origin), all) < sunMinutes(wall, all));
  const frame = gridFrame([-18, -18, 18, 18], 1.5);
  const grid = { ...frame, cells: new Uint32Array(24 * 24).fill(exposed) };
  grid.cells[12 * 24 + 12] = 1;
  const roof = { ...newCanopy([]), ...sitePoint(0, 0), angle: -40, height: 6 };
  const after = withRoofs(grid, [roof]);
  assert.deepEqual(withRoofs(grid, [roof, roof]), after);
  assert.equal(after.cells[12 * 24 + 12], 1);
  assert.equal(grid.cells[10 * 24 + 12], exposed);
  for (let i = 0; i < grid.cells.length; i++) {
    if (grid.cells[i] === 1) continue;
    const p = cellCenter(grid, i % 24, Math.floor(i / 24));
    let expected = 600;
    for (let j = 10; j < 600; j += 20)
      if (underRoof(roof, p, sun(start + j), seatLevel)) expected -= 20;
    assert.equal(sunMinutes(after.cells[i], all), expected);
  }
});

test('raster sample times agree with building and tree rays at distributed pedestrian locations', () => {
  const { grid } = survey;
  let points = 0;
  for (let i = 9; i < grid.cells.length; i += 2029) {
    const value = grid.cells[i];
    if (!(value & sampled)) continue;
    const p = cellCenter(grid, i % grid.width, Math.floor(i / grid.width));
    assert.equal(city.ground(p), undefined);
    assert.equal(sampleSun(city, p), value);
    points++;
  }
  assert.ok(points > 300);
});

test('shortlists use new shade only, honor the chosen period, and spread suggestions across the search area', () => {
  for (const w of windows) {
    for (const goal of ['benches', 'playgrounds']) {
      const sites = recommend(survey, city, [], w, undefined, goal);
      assert.equal(sites.length, 5);
      for (const [i, s] of sites.entries()) {
        assert.equal(problem(s.roof, [], city), undefined);
        assert.ok(validLayout([s.roof], city));
        assert.ok(
          sites.slice(0, i).every((q) => distance(q.roof, s.roof) >= 500),
        );
        assert.ok(s.gain > 0 && s.gain <= s.exposed && s.pinGain <= s.pinSun);
        assert.ok(s.minute >= start + w.from && s.minute < start + w.to);
        if (s.plot) assert.ok(s.gain <= 18 * (w.to - w.from));
        const spot = studySpot(city, s.pin);
        const after = spot.timeline([s.roof]);
        const shade = after.periods
          .filter((t) => t.source === 'canopy')
          .reduce(
            (sum, t) =>
              sum +
              Math.max(0, Math.min(w.to, t.to) - Math.max(w.from, t.from)),
            0,
          );
        assert.equal(shade, s.pinGain);
        assert.equal(spot.now(sun(s.minute), [s.roof]).source, 'canopy');
      }
    }
  }
  const first = recommend(survey, city, [], all)[0];
  assert.equal(first.street, 'Platja de la Barceloneta');
  assert.equal(first.gain, 1855);
  assert.equal(first.points, 11);
  assert.equal(
    recommend(survey, city, [], morning)[0].street,
    'Avinguda de la Catedral',
  );
  assert.equal(
    recommend(survey, city, [], midday)[0].street,
    'Jardins del Príncep de Girona',
  );
  assert.equal(
    recommend(survey, city, [], afternoon)[0].street,
    'Carrer de Lepant',
  );
  const next = recommend(survey, city, [first.roof], all);
  assert.equal(next[0].street, 'Carrer de Josep Pla');
  assert.ok(next.every((s) => validLayout([first.roof, s.roof], city)));
  for (const { point } of locations) {
    const sites = recommend(survey, city, [], midday, point);
    assert.ok(sites.length > 0);
    for (const [i, s] of sites.entries()) {
      assert.ok(distance(point, s.roof) <= searchRadius);
      assert.ok(sites.slice(0, i).every((q) => distance(q.roof, s.roof) >= 50));
    }
  }
  assert.deepEqual(
    recommend(survey, city, [], all, sitePoint(3110, -2450)),
    [],
  );
});

test('location comparisons cover equal-radius circles and change by time of day', () => {
  const ranked = rankAreas(survey.grid, all);
  assert.equal(ranked.length, locations.length);
  assert.equal(ranked[0].id, 'port-olimpic');
  assert.deepEqual(ranked[0].stats, { count: 8135, share: 86, average: 540 });
  assert.equal(rankAreas(survey.grid, afternoon)[0].id, 'port-vell');
  for (const [i, p] of ranked.entries()) {
    assert.deepEqual(
      p.stats,
      summarize(survey.grid, all, p.point, searchRadius),
    );
    if (i > 0) assert.ok(p.stats.share <= ranked[i - 1].stats.share);
  }
});

test('playground priority considers exposure first, then the share of the whole play area improved', () => {
  const sites = recommend(survey, city, [], all, undefined, 'playgrounds');
  assert.equal(sites[0].street, 'Near Avinguda del Bogatell');
  assert.equal(sites[0].points, 72);
  assert.equal(sites[0].gain, 9622);
  assert.equal(new Set(sites.map((s) => s.plot)).size, sites.length);
  for (const [i, s] of sites.entries()) {
    assert.ok(s.exposed >= s.points * 600 * 0.75);
    if (i > 0)
      assert.ok(s.gain / s.points <= sites[i - 1].gain / sites[i - 1].points);
  }
});

test('independent before/after minute counts include only the incremental benefit of a second canopy', () => {
  for (const goal of ['benches', 'playgrounds']) {
    const first = recommend(survey, city, [], all, undefined, goal)[0].roof;
    const chosen = recommend(survey, city, [first], midday, first, goal)[0];
    assert.ok(chosen);
    const surveyPoints = survey[goal].points;
    const receivers = chosen.plot
      ? surveyPoints.slice(
          chosen.plot.first,
          chosen.plot.first + chosen.plot.count,
        )
      : surveyPoints.filter((p) => distance(p, chosen.roof) < 12);
    let minutes = 0;
    for (const p of receivers) {
      const blockers = candidates(city, p, 0);
      for (let i = midday.from; i < midday.to; i++) {
        const light = day[i];
        if (
          underRoof(chosen.roof, p, light, seatLevel) &&
          atPoint(blockers, p, light, [first]) === 'sun'
        )
          minutes++;
      }
    }
    assert.equal(minutes, chosen.gain);
  }
});
test('downloaded footprints retain rank, orientation, location and the correct units for each goal', () => {
  for (const goal of ['benches', 'playgrounds']) {
    const sites = recommend(survey, city, [], midday, undefined, goal);
    const collection = JSON.parse(JSON.stringify(shortlist(sites, midday)));
    assert.equal(collection.type, 'FeatureCollection');
    assert.equal(collection.features.length, 5);
    for (const [
      i,
      { properties: p, geometry },
    ] of collection.features.entries()) {
      const { roof, gain, points } = sites[i];
      assert.equal(p.rank, i + 1);
      assert.equal(p.goal, goal);
      assert.equal(p.from, '2026-07-15T12:30:00+02:00');
      assert.equal(p.to, '2026-07-15T16:30:00+02:00');
      assert.ok(p.from <= p.preview && p.preview < p.to);
      assert.ok(distance(atLocation(p.center_lon, p.center_lat), roof) < 1e-6);
      assert.equal(geometry.type, 'Polygon');
      const ring = geometry.coordinates[0].map(([lon, lat]) =>
        atLocation(lon, lat),
      );
      assert.equal(ring.length, 5);
      assert.deepEqual(ring[0], ring[4]);
      assert.ok(Math.abs(distance(ring[0], ring[1]) - roof.length) < 1e-6);
      assert.ok(Math.abs(distance(ring[1], ring[2]) - roof.width) < 1e-6);
      let doubleArea = 0;
      for (let k = 0; k < 4; k++) {
        doubleArea += ring[k].u * ring[k + 1].v - ring[k].v * ring[k + 1].u;
        assert.ok(
          Math.abs(distance(ring[k], roof) - Math.hypot(3, 1.5)) < 1e-6,
        );
      }
      assert.ok(Math.abs(doubleArea / 2 - 18) < 1e-6);
      if (goal === 'playgrounds') {
        assert.equal(p.play_area_m2, points);
        assert.equal(p.avg_added_shade_m2, gain / 240);
        assert.equal(p.added_shade_point_minutes, undefined);
      } else {
        assert.equal(p.bench_points, points);
        assert.equal(p.added_shade_point_minutes, gain);
        assert.equal(p.avg_added_shade_m2, undefined);
      }
    }
  }
});

function createEditor(onSceneReady = (ready) => ready()) {
  let input;
  const layer = {
    setInput(handle) {
      input = handle;
    },
    watchView(handler) {
      handler({
        origin: modelPoint(0, 0, 45),
        direction: { x: 0, y: 0, z: -1 },
      });
    },
    setGroups(groups) {
      layer.groups = groups;
    },
    setLabels() {},
    setSurface(surface) {
      layer.surface = surface;
    },
    focusInput() {},
    dispose() {},
  };
  const editor = new ShadeEditor(
    {
      onSceneReady,
      createModelLayer: () => layer,
      onFrame: () => () => {},
    },
    city,
  );
  return {
    editor,
    layer,
    read: editor.getSnapshot,
    key: (key) => input({ type: 'key', key }),
  };
}

test('only the three README shade views change the waterfront landing', () => {
  for (const view of ['heatmap', 'pedestrians', 'passeig-de-gracia']) {
    assert.equal(linkedView('?view=' + view), view);
    assert.equal(linkedView('?from=readme&view=' + view), view);
  }
  for (const search of ['', '?view=', '?view=city', '?other=heatmap'])
    assert.equal(linkedView(search), undefined);
});

test('the linked map matches the README without a renderer and keeps the selected site on first preview', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(zip),
  );
  let attach;
  const { editor, layer, read } = createEditor((ready) => {
    attach = ready;
  });
  const open = t.mock.method(editor, 'openHeatmap');
  const startCity = t.mock.fn();
  const showMap = t.mock.fn();
  openLinkedHeatmap(editor, 'heatmap', showMap, startCity);
  assert.equal(read().map.status, 'loading');
  await open.mock.calls[0].result;
  const { map } = read();
  assert.equal(showMap.mock.callCount(), 1);
  assert.equal(map.status, 'ready');
  assert.equal(map.goal, 'benches');
  assert.equal(map.period, all);
  assert.equal(map.near, undefined);
  assert.equal(map.suggestions.length, 5);
  assert.equal(map.selected, 0);
  assert.equal(editor.planner.selected.street, 'Platja de la Barceloneta');
  assert.equal(editor.planner.selected.points, 11);
  assert.equal(editor.planner.selected.gain, 1855);

  editor.planner.choose(1);
  assert.equal(startCity.mock.callCount(), 0);
  assert.equal(layer.groups, undefined);
  editor.previewSite();
  assert.equal(startCity.mock.callCount(), 1);
  attach();
  assert.equal(read().trial.street, 'Carrer de Josep Pla');
  assert.ok(layer.groups.some((g) => g.id === 'roof-' + read().selected.id));
  editor.returnToMap();
  assert.equal(read().map.selected, 1);
  editor.closeHeatmap();
  assert.equal(startCity.mock.callCount(), 1);
  assert.equal(fetch.mock.callCount(), 1);
  editor.dispose();
});

test('the linked map can switch to the 3D editor during a pending download', (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const { editor, read } = createEditor(() => {});
  const startCity = t.mock.fn();
  openLinkedHeatmap(editor, 'heatmap', t.mock.fn(), startCity);
  editor.closeHeatmap();
  assert.equal(startCity.mock.callCount(), 1);
  assert.ok(fetch.mock.calls[0].arguments[1].signal.aborted);
  assert.equal(read().map, undefined);
  editor.dispose();
});

function startWalkingLink(
  t,
  view,
  traffic = () => new Response(raw('pedestrians')),
) {
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === './shade/heatmap.bin.gz') return new Response(zip);
    assert.equal(url, './shade/pedestrians.bin.gz');
    return traffic();
  });
  let attach;
  const { editor, layer, read } = createEditor((ready) => {
    attach = ready;
  });
  t.after(() => editor.dispose());
  const map = Promise.withResolvers();
  const city = Promise.withResolvers();
  const showMap = t.mock.fn(map.resolve);
  const startCity = t.mock.fn(city.resolve);
  const goals = new Set();
  editor.subscribe(() => {
    if (read().map?.status === 'ready') goals.add(read().map.goal);
  });
  openLinkedHeatmap(editor, view, showMap, startCity);
  return {
    editor,
    layer,
    read,
    attach,
    fetch,
    goals,
    showMap,
    startCity,
    mapReady: map.promise,
    sceneRequested: city.promise,
  };
}

test('the pedestrian screenshot opens the citywide midday ranking without showing benches or loading 3D', async (t) => {
  const link = startWalkingLink(t, 'pedestrians');
  await link.mapReady;
  const { map, trial } = link.read();
  assert.deepEqual([...link.goals], ['pedestrians']);
  assert.equal(map.period, midday);
  assert.equal(map.near, undefined);
  assert.ok(map.flow);
  assert.equal(map.suggestions.length, 5);
  assert.equal(map.selected, 0);
  assert.equal(map.suggestions[0].pin.street, 'Passeig de Gràcia');
  assert.equal(map.suggestions[0].walk.added.toFixed(1), '6.1');
  assert.equal(trial, undefined);
  assert.equal(link.startCity.mock.callCount(), 0);
  link.editor.planner.choose(1);
  link.editor.previewSite();
  assert.equal(link.read().trial, map.suggestions[1]);
  assert.equal(link.startCity.mock.callCount(), 1);
  assert.equal(link.fetch.mock.callCount(), 2);
});

test('the canopy link opens the pictured site once, using the normal trial and camera', async (t) => {
  const link = startWalkingLink(t, 'passeig-de-gracia');
  await link.sceneRequested;
  const { editor, read } = link;
  assert.equal(link.showMap.mock.callCount(), 0);
  assert.equal(link.layer.groups, undefined);
  link.attach();
  const preview = read();
  assert.equal(preview.trial.pin.street, 'Passeig de Gràcia');
  assert.ok(distance(preview.pin, atLocation(2.17048, 41.38823)) < 1);
  assert.equal(preview.minute, 14 * 60 + 29);
  assert.equal(preview.withTrial, true);
  assert.equal(preview.heatPeriod, undefined);
  assert.equal(preview.canUndo, false);
  assert.equal(preview.map.period, midday);
  assert.equal(preview.map.goal, 'pedestrians');
  assert.ok(
    link.layer.groups.some((g) => g.id === 'roof-' + preview.selected.id),
  );
  editor.returnToMap();
  assert.equal(read().trial, undefined);
  assert.equal(read().canopies.length, 2);
  assert.equal(editor.planner.selected, preview.trial);
  editor.previewSite();
  assert.deepEqual(read().camera, preview.camera);
  editor.returnToMap();
  editor.planner.choose(1);
  editor.previewSite({ latitude: 41.38, longitude: 2.18 });
  assert.equal(read().trial, undefined, 'an unmatched pin leaves the map open');
  assert.equal(read().map.selected, 1);
  editor.previewSite({ latitude: 41.38823, longitude: 2.17048 });
  assert.equal(
    read().trial,
    preview.trial,
    'the pin takes precedence over rank',
  );
  assert.equal(link.startCity.mock.callCount(), 1);
  assert.equal(link.fetch.mock.callCount(), 2);
});

test('the linked preview retries missing traffic data without reloading the sun map', async (t) => {
  let failed = false;
  const link = startWalkingLink(t, 'passeig-de-gracia', () => {
    if (failed) return new Response(raw('pedestrians'));
    failed = true;
    return new Response(null, { status: 503 });
  });
  await link.mapReady;
  assert.equal(link.read().map.trafficStatus, 'error');
  assert.equal(link.startCity.mock.callCount(), 0);
  link.editor.planner.search(midday);
  await link.sceneRequested;
  assert.equal(link.read().trial.pin.street, 'Passeig de Gràcia');
  assert.equal(link.fetch.mock.callCount(), 3);
});

test('a different time chosen during a slow download cancels the automatic preview', async (t) => {
  const pending = Promise.withResolvers();
  const link = startWalkingLink(t, 'passeig-de-gracia', () => pending.promise);
  const requested = Promise.withResolvers();
  link.editor.subscribe(() => {
    if (link.read().map?.trafficStatus === 'loading') requested.resolve();
  });
  await requested.promise;
  link.editor.planner.search(morning);
  pending.resolve(new Response(raw('pedestrians')));
  await link.mapReady;
  assert.equal(link.read().map.period, morning);
  link.editor.planner.search(midday);
  assert.equal(link.read().trial, undefined);
  assert.equal(link.startCity.mock.callCount(), 0);
  assert.equal(link.fetch.mock.callCount(), 2);
});

test('the 3D hours overlay agrees with fresh rays on both sides of the comparison', () => {
  const site = recommend(survey, city, [], midday, undefined, 'playgrounds')[0];
  const nearby = { ...site.roof, id: 2, u: site.pin.u - 7, v: site.pin.v };
  const field = localHours(city, site, midday, [nearby]);
  // Recover the colour of the pixel beneath each chosen point from the
  // actual vector instructions delivered to the city renderer.
  function read(surface, u, v) {
    let path, value;
    surface.paint({
      beginPath() {
        path = [];
      },
      moveTo(x, y) {
        path.push([x, y]);
      },
      lineTo(x, y) {
        path.push([x, y]);
      },
      closePath() {},
      fill() {
        if (
          this.fillStyle.startsWith('rgba(') &&
          u >= path[0][0] &&
          u < path[2][0] &&
          v >= path[0][1] &&
          v < path[2][1]
        )
          value = this.fillStyle;
      },
    });
    return value;
  }
  assert.deepEqual(
    field.after.center,
    modelPoint(site.pin.u, site.pin.v, 0.043),
  );
  assert.notEqual(read(field.before, 0, 0), read(field.after, 0, 0));
  assert.equal(read(field.after, 12, 12), undefined);
  for (const [surface, roofs] of [
    [field.before, [nearby]],
    [field.after, [nearby, site.roof]],
  ]) {
    for (const [u, v] of [
      [0, 0],
      [1, 0.5],
      [-3, 1],
      [0, 6],
      [-7, -1],
      [-1, -5],
      [4.5, 4.5],
    ]) {
      const p = { u: site.pin.u + u, v: site.pin.v + v };
      const actual = read(surface, u, v);
      if (city.ground(p)) {
        assert.equal(actual, undefined);
        continue;
      }
      const near = candidates(city, p, 0);
      let total = 0;
      for (let minute = midday.from + 10; minute < midday.to; minute += 20) {
        if (atPoint(near, p, sun(start + minute), roofs) === 'sun') total++;
      }
      assert.equal(actual, 'rgba(' + color(total / 12).join(',') + ',1)');
    }
  }
});

test('a sun hours preview pauses the clock, reuses both fields and leaves no state on exit', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(zip));
  const { editor, layer, read } = createEditor();
  editor.toggleHours();
  assert.equal(read().heatPeriod, undefined);
  await editor.openHeatmap();
  editor.planner.search(afternoon);
  editor.previewSite();
  editor.play();
  assert.equal(read().playing, true);
  editor.toggleHours();
  assert.equal(read().playing, false);
  assert.equal(read().heatPeriod, afternoon);
  const after = layer.surface;
  editor.compareSite();
  assert.notEqual(layer.surface, after);
  editor.compareSite();
  assert.equal(layer.surface, after);
  editor.setTime(1020);
  assert.equal(read().heatPeriod, undefined);
  editor.toggleHours();
  assert.equal(layer.surface, after);
  editor.returnToMap();
  assert.equal(read().heatPeriod, undefined);
  editor.previewSite();
  assert.equal(read().heatPeriod, undefined);
  editor.toggleHours();
  editor.acceptSite();
  assert.equal(read().heatPeriod, undefined);
  assert.equal(read().canopies.length, 3);
  editor.dispose();
});

test('map and 3D trial are reversible, applying makes a single undoable edit, and no data is fetched on activation', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, './shade/heatmap.bin.gz');
    return new Response(zip);
  });
  const { editor, layer, read, key } = createEditor();
  assert.equal(fetch.mock.callCount(), 0);
  editor.go('poblenou');
  editor.atPin();
  editor.setTime(790);
  editor.toggleRoofs();
  const original = read();
  editor.play();
  await editor.openHeatmap();
  assert.equal(read().map.status, 'ready');
  assert.equal(read().playing, false);
  editor.planner.choose(1);
  editor.previewSite();
  const trial = read();
  assert.equal(trial.trial.street, 'Carrer de Josep Pla');
  assert.equal(trial.withTrial, true);
  assert.equal(trial.study.source, 'canopy');
  assert.equal(trial.canopies.length, original.canopies.length + 1);
  assert.ok(layer.groups.some((g) => g.id === 'roof-' + trial.selected.id));
  key('Delete');
  editor.compareSite();
  assert.equal(read().study.source, 'sun');
  assert.deepEqual(read().canopies, original.canopies);
  editor.setTime(600);
  key('Escape');
  assert.equal(read().trial, undefined);
  assert.equal(read().map.selected, 1);
  editor.closeHeatmap();
  assert.equal(read().map, undefined);
  for (const k of [
    'minute',
    'camera',
    'shadeOnly',
    'location',
    'selected',
    'pin',
    'canopies',
    'canUndo',
    'canRedo',
  ])
    assert.deepEqual(read()[k], original[k], k);
  await editor.openHeatmap();
  assert.equal(fetch.mock.callCount(), 1);
  editor.planner.search(midday, undefined, 'playgrounds');
  editor.previewSite();
  const proposed = read();
  assert.ok(proposed.trial.plot);
  assert.ok(proposed.extraMinutes >= proposed.trial.pinGain);
  editor.acceptSite();
  assert.equal(read().map, undefined);
  assert.equal(read().trial, undefined);
  assert.deepEqual(read().canopies, proposed.canopies);
  assert.deepEqual(read().selected, proposed.trial.roof);
  editor.undo();
  assert.deepEqual(read().canopies, original.canopies);
  editor.redo();
  assert.deepEqual(read().canopies, proposed.canopies);
  assert.ok(
    editor.validate({
      canopies: read().canopies,
      pin: read().pin,
      selected: read().selected.id,
    }),
  );
  await editor.openHeatmap();
  assert.ok(
    read().map.suggestions.every((s) =>
      validLayout([...read().canopies, s.roof], city),
    ),
  );
  editor.dispose();
});

test('an aborted or failed optional map can be retried without losing the design or reviving a disposed session', async (t) => {
  const pending = [];
  t.mock.method(
    globalThis,
    'fetch',
    (_url, { signal }) =>
      new Promise((resolve) => pending.push({ resolve, signal })),
  );
  const { editor, read } = createEditor();
  const original = read().canopies;
  const stale = editor.openHeatmap();
  assert.equal(read().map.status, 'loading');
  editor.closeHeatmap();
  assert.ok(pending[0].signal.aborted);
  const retry = editor.openHeatmap();
  pending[1].resolve(new Response('', { status: 404 }));
  await retry;
  assert.equal(read().map.status, 'error');
  pending[0].resolve(new Response(bytes));
  await stale;
  assert.equal(read().map.status, 'error');
  assert.deepEqual(read().canopies, original);
  const success = editor.openHeatmap();
  pending[2].resolve(new Response(bytes));
  await success;
  assert.equal(read().map.status, 'ready');
  editor.go('poblenou');
  assert.equal(
    read().map.near,
    locations.find((l) => l.id === 'poblenou').point,
  );
  assert.ok(editor.studyArea(read().map.near));
  assert.equal(read().map, undefined);
  assert.deepEqual(read().canopies, original);
  editor.dispose();

  const another = createEditor().editor;
  const cancelled = another.openHeatmap();
  another.dispose();
  assert.equal(pending[3].signal.aborted, true);
  pending[3].resolve(new Response(zip));
  await cancelled;
  assert.equal(another.planner.state, undefined);
});

test('a full layout never admits a ninth roof through suggestions', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(bytes));
  const { editor, read } = createEditor();
  editor.load('empty');
  for (const p of locations.slice(0, limit)) {
    editor.go(p.id);
    editor.atPin();
  }
  assert.equal(read().canopies.length, limit);
  const original = read().canopies;
  await editor.openHeatmap();
  editor.previewSite();
  editor.acceptSite();
  assert.equal(read().trial, undefined);
  assert.deepEqual(read().canopies, original);
  editor.dispose();
});
