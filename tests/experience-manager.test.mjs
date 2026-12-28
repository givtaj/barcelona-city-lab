import assert from 'node:assert/strict';
import test from 'node:test';
import { ExperienceManager } from '../lib/experiences/manager.ts';
import { ShadeCity } from '../features/shade-simulator/city.ts';
import { mount as mountShade } from '../features/shade-simulator/index.ts';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function definition(id, load) {
  return { id, title: id, description: 'Lifecycle test fixture', load };
}

function fakeServices() {
  const layers = new Set();
  const frames = new Map();
  const counts = { created: 0, disposed: 0, requested: 0, cancelled: 0 };
  let nextHandle = 1;
  return {
    layers,
    frames,
    counts,
    createModelLayer() {
      counts.created++;
      const layer = {
        groups: [],
        labels: [],
        setInput(handler) {
          layer.input = handler;
        },
        focusInput() {},
        setGroups(groups) {
          assert.ok(layers.has(layer), 'cannot render after disposal');
          layer.groups = groups;
        },
        setLabels(labels) {
          layer.labels = labels;
        },
        setSurface(surface) {
          layer.surface = surface;
        },
        watchView(handler) {
          handler({
            origin: { x: -1660, y: -485, z: 55 },
            direction: { x: 0, y: 0, z: -1 },
          });
        },
        dispose() {
          if (!layers.delete(layer)) return;
          layer.input = undefined;
          layer.groups = [];
          layer.labels = [];
          layer.surface = undefined;
          counts.disposed++;
        },
      };
      layers.add(layer);
      return layer;
    },
    createLayer() {
      counts.created++;
      let disposed = false;
      const layer = {
        markers: [],
        paths: [],
        markerUpdates: 0,
        setMarkers(markers) {
          assert.equal(disposed, false, 'cannot draw to a disposed layer');
          layer.markers = structuredClone(markers);
          layer.markerUpdates++;
        },
        setPaths(paths) {
          assert.equal(disposed, false, 'cannot draw to a disposed layer');
          layer.paths = structuredClone(paths);
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          counts.disposed++;
          layer.markers = [];
          layer.paths = [];
          layers.delete(layer);
        },
      };
      layers.add(layer);
      return layer;
    },
    requestFrame(callback) {
      const handle = nextHandle++;
      counts.requested++;
      frames.set(handle, callback);
      return handle;
    },
    cancelFrame(handle) {
      counts.cancelled++;
      frames.delete(handle);
    },
    step(timestamp) {
      // Call only this frame's pending callbacks, respecting cancellations.
      const pendingFrames = [...frames];
      for (const [handle, callback] of pendingFrames) {
        if (!frames.has(handle)) continue;
        frames.delete(handle);
        callback(timestamp);
      }
    },
  };
}

function trackedModule({ onFrame, dispose } = {}) {
  const calls = { mounted: 0, disposed: 0, deltas: [], context: undefined };
  const featureModule = {
    mount(context) {
      calls.mounted++;
      calls.context = context;
      const layer = context.createLayer();
      layer.setMarkers([]);
      context.onFrame((delta) => {
        calls.deltas.push(delta);
        layer.setMarkers([]);
        onFrame?.(delta);
      });
      return {
        dispose() {
          calls.disposed++;
          dispose?.();
        },
      };
    },
  };
  return { module: featureModule, calls };
}

function harness(definitions) {
  const services = fakeServices();
  const changes = [];
  const manager = new ExperienceManager(definitions, services, (states) => {
    changes.push(states);
  });
  return { manager, services, changes };
}

function status(manager, id = 'harbor') {
  return manager.states.find((entry) => entry.id === id)?.status;
}

function assertEmpty(services) {
  assert.equal(services.layers.size, 0, 'all owned layers must be removed');
  assert.equal(services.frames.size, 0, 'no animation work may remain');
}

test('a late scene only attaches to live experiences, once per mount', async () => {
  const services = fakeServices();
  const shade = definition('shade', async () => ({
    mount: (context) => mountShade(context, new ShadeCity()),
  }));
  const manager = new ExperienceManager([shade], undefined, () => {});
  await manager.setEnabled('shade', true);
  await manager.setEnabled('shade', false);
  await manager.setEnabled('shade', true);
  const editor = manager.states[0].controls;
  assert.equal(services.counts.created, 0);
  manager.attachScene(services);
  manager.attachScene(services);
  assert.equal(manager.states[0].controls, editor);
  assert.equal(services.counts.created, 1);
  assert.equal(services.layers.size, 1);
  manager.dispose();
  assertEmpty(services);
});

test('a late scene failure frees partial layers and leaves other experiences available', async () => {
  const services = fakeServices();
  const broken = definition('broken', async () => ({
    mount(context) {
      context.onSceneReady(() => {
        context.createModelLayer();
        throw new Error('Failed to attach');
      });
      return { dispose() {} };
    },
  }));
  const healthy = definition('harbor', async () => trackedModule().module);
  const manager = new ExperienceManager([broken, healthy], undefined, () => {});
  await manager.setEnabled('broken', true);
  manager.attachScene(services);
  assert.equal(status(manager, 'broken'), 'error');
  assertEmpty(services);
  await manager.setEnabled('harbor', true);
  assert.equal(status(manager), 'on');
  manager.dispose();
  assertEmpty(services);
});

test('shade and harbor run independently, release input and only animate when needed', async () => {
  const { manager, services } = harness([
    definition('shade', async () => ({
      mount: (context) => mountShade(context, new ShadeCity()),
    })),
    definition('harbor', () => import('../features/living-port-vell/index.ts')),
  ]);
  assertEmpty(services);
  await manager.setEnabled('shade', true);
  const [layer] = services.layers;
  const editor = manager.states[0].controls;
  assert.equal(services.frames.size, 0);
  assert.deepEqual(
    layer.labels.filter((label) => label.text).map((label) => label.text),
    ['A', 'B', 'C'],
  );
  const firstShadow = layer.surface;
  editor.play();
  services.step(1000);
  services.step(1100);
  assert.equal(editor.getSnapshot().minute, 663);
  assert.notEqual(layer.surface, firstShadow);
  editor.setTime(1169);
  assert.equal(services.frames.size, 0);
  editor.play();
  services.step(1170);
  services.step(1270);
  assert.equal(editor.getSnapshot().minute, 1170);
  assert.equal(services.frames.size, 0);
  editor.play();
  assert.equal(editor.getSnapshot().minute, 570);
  await manager.setEnabled('harbor', true);
  assert.equal(services.frames.size, 2);
  editor.load('empty');
  editor.begin('add');
  const staleInput = layer.input;
  await manager.setEnabled('shade', false);
  assert.equal(manager.states[0].controls, undefined);
  assert.equal(layer.input, undefined);
  assert.equal(layer.groups.length, 0);
  assert.equal(layer.labels.length, 0);
  assert.equal(layer.surface, undefined);
  assert.equal(staleInput({ type: 'down' }), undefined);
  editor.play();
  assert.equal(services.frames.size, 1);
  assert.equal(services.layers.size, 1);
  assert.equal(status(manager, 'harbor'), 'on');
  await manager.setEnabled('shade', true);
  const fresh = manager.states[0].controls;
  assert.notEqual(fresh, editor);
  assert.equal(fresh.getSnapshot().canopies.length, 2);
  assert.equal(fresh.getSnapshot().minute, 660);
  manager.dispose();
  assertEmpty(services);
  assert.equal(services.counts.created, services.counts.disposed);
});

test('input errors release the offending model layer without stopping another experience', async () => {
  const { manager, services } = harness([
    definition('faulty', async () => ({
      mount(context) {
        context.createModelLayer().setInput(() => {
          throw new Error('input');
        });
        return { dispose() {} };
      },
    })),
    definition('harbor', () => import('../features/living-port-vell/index.ts')),
  ]);
  await manager.setEnabled('faulty', true);
  await manager.setEnabled('harbor', true);
  const [layer] = services.layers;
  layer.input({ type: 'cancel' });
  assert.equal(status(manager, 'faulty'), 'error');
  assert.equal(layer.input, undefined);
  assert.equal(status(manager, 'harbor'), 'on');
  assert.equal(services.layers.size, 1);
  manager.dispose();
  assertEmpty(services);
});

test('the real Living Port Vell feature animates scoped overlays and resets after re-enabling', async () => {
  const { manager, services } = harness([
    definition('harbor', () => import('../features/living-port-vell/index.ts')),
  ]);
  assertEmpty(services);
  await manager.setEnabled('harbor', true);
  assert.equal(status(manager), 'on');
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  const firstLayer = [...services.layers][0];
  const initialMarkers = structuredClone(firstLayer.markers);
  const initialPaths = structuredClone(firstLayer.paths);
  assert.equal(initialMarkers.length, 15);
  assert.equal(new Set(initialMarkers.map((marker) => marker.id)).size, 15);
  assert.equal(
    initialMarkers.filter((marker) => marker.id.startsWith('boat-')).length,
    12,
  );
  assert.equal(
    initialMarkers.filter((marker) => marker.id.startsWith('berth-')).length,
    3,
  );
  assert.equal(initialPaths.length, 3);
  services.step(1000);
  services.step(1100);
  assert.notDeepEqual(
    firstLayer.markers,
    initialMarkers,
    'boat positions must advance with frames',
  );
  assert.deepEqual(
    firstLayer.markers.filter((marker) => marker.id.startsWith('berth-')),
    initialMarkers.filter((marker) => marker.id.startsWith('berth-')),
    'berths remain fixed while boats move',
  );
  assert.deepEqual(firstLayer.paths, initialPaths);
  const queuedCallback = [...services.frames.values()][0];
  const updatesBeforeDisable = firstLayer.markerUpdates;
  await manager.setEnabled('harbor', false);
  assert.equal(status(manager), 'off');
  assertEmpty(services);
  assert.deepEqual(firstLayer.markers, []);
  assert.deepEqual(firstLayer.paths, []);
  services.step(1200);
  queuedCallback(1200);
  assert.equal(firstLayer.markerUpdates, updatesBeforeDisable);
  assertEmpty(services);
  await manager.setEnabled('harbor', true);
  assert.equal(status(manager), 'on');
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  const secondLayer = [...services.layers][0];
  assert.notEqual(secondLayer, firstLayer);
  assert.deepEqual(
    secondLayer.markers,
    initialMarkers,
    'new mounts restart at logical time zero',
  );
  assert.deepEqual(secondLayer.paths, initialPaths);
  services.step(100000);
  assert.deepEqual(
    secondLayer.markers,
    initialMarkers,
    'first frame does not inherit the old clock',
  );
  manager.dispose();
  assertEmpty(services);
  assert.equal(services.counts.created, 2);
  assert.equal(services.counts.disposed, 2);
});

test('all experiences start off without importing or allocating resources', () => {
  let loads = 0;
  const { manager, services, changes } = harness([
    definition('harbor', async () => {
      loads++;
      return trackedModule().module;
    }),
    definition('places', async () => {
      loads++;
      return trackedModule().module;
    }),
  ]);
  assert.deepEqual(manager.states, [
    { id: 'harbor', status: 'off' },
    { id: 'places', status: 'off' },
  ]);
  assert.equal(loads, 0);
  assert.equal(changes.length, 0);
  assertEmpty(services);
  manager.dispose();
  assert.equal(loads, 0);
});

test('enable loads lazily, repeated enable does not duplicate, disable stops owned work', async () => {
  let loads = 0;
  const pending = deferred();
  const feature = trackedModule();
  const { manager, services, changes } = harness([
    definition('harbor', () => {
      loads++;
      return pending.promise;
    }),
  ]);
  const enabling = manager.setEnabled('harbor', true);
  assert.equal(status(manager), 'loading');
  assert.equal(loads, 1);
  await manager.setEnabled('harbor', true);
  assert.equal(loads, 1);
  assertEmpty(services);
  pending.resolve(feature.module);
  await enabling;
  assert.equal(status(manager), 'on');
  assert.equal(feature.calls.mounted, 1);
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  await manager.setEnabled('harbor', true);
  assert.equal(loads, 1);
  services.step(1000);
  services.step(1016);
  assert.deepEqual(feature.calls.deltas, [0, 0.016]);
  const queuedCallback = [...services.frames.values()][0];
  await manager.setEnabled('harbor', false);
  assert.equal(status(manager), 'off');
  assert.equal(feature.calls.disposed, 1);
  assertEmpty(services);
  queuedCallback(1032);
  assert.deepEqual(
    feature.calls.deltas,
    [0, 0.016],
    'already queued callbacks are inert after disable',
  );
  assertEmpty(services);
  assert.deepEqual(
    changes.map((states) => states[0].status),
    ['loading', 'on', 'off'],
  );
  manager.dispose();
});

test('disable before import resolves prevents any late mounting', async () => {
  const pending = deferred();
  const feature = trackedModule();
  const { manager, services, changes } = harness([
    definition('harbor', () => pending.promise),
  ]);
  const enabling = manager.setEnabled('harbor', true);
  await manager.setEnabled('harbor', false);
  pending.resolve(feature.module);
  await enabling;
  assert.equal(status(manager), 'off');
  assert.equal(feature.calls.mounted, 0);
  assertEmpty(services);
  assert.deepEqual(
    changes.map((states) => states[0].status),
    ['loading', 'off'],
  );
  manager.dispose();
});

test('switching off or disposing aborts pending experience data reads', async () => {
  const signals = [];
  const { manager, services } = harness([
    definition(
      'data',
      (signal) =>
        new Promise((resolve, reject) => {
          signals.push(signal);
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }),
    ),
  ]);
  const first = manager.setEnabled('data', true);
  assert.equal(signals[0].aborted, false);
  await manager.setEnabled('data', false);
  await first;
  assert.equal(signals[0].aborted, true);
  assert.equal(status(manager, 'data'), 'off');
  const second = manager.setEnabled('data', true);
  assert.equal(signals[1].aborted, false);
  manager.dispose();
  await second;
  assert.equal(signals[1].aborted, true);
  assertEmpty(services);
});

test('out-of-order imports mount only the latest enable generation', async () => {
  const firstImport = deferred();
  const secondImport = deferred();
  const oldFeature = trackedModule();
  const currentFeature = trackedModule();
  let loads = 0;
  const { manager, services } = harness([
    definition('harbor', () =>
      ++loads === 1 ? firstImport.promise : secondImport.promise,
    ),
  ]);
  const firstEnable = manager.setEnabled('harbor', true);
  await manager.setEnabled('harbor', false);
  const secondEnable = manager.setEnabled('harbor', true);
  secondImport.resolve(currentFeature.module);
  await secondEnable;
  firstImport.resolve(oldFeature.module);
  await firstEnable;
  assert.equal(status(manager), 'on');
  assert.equal(oldFeature.calls.mounted, 0);
  assert.equal(currentFeature.calls.mounted, 1);
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  manager.dispose();
  assert.equal(currentFeature.calls.disposed, 1);
  assertEmpty(services);
});

test('a stale rejected import cannot fail a newer active generation', async () => {
  const firstImport = deferred();
  const feature = trackedModule();
  let loads = 0;
  const { manager, services } = harness([
    definition('harbor', () =>
      ++loads === 1 ? firstImport.promise : Promise.resolve(feature.module),
    ),
  ]);
  const firstEnable = manager.setEnabled('harbor', true);
  await manager.setEnabled('harbor', false);
  await manager.setEnabled('harbor', true);
  firstImport.reject(new Error('superseded import failed'));
  await firstEnable;
  assert.equal(status(manager), 'on');
  assert.equal(feature.calls.disposed, 0);
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  manager.dispose();
});

test('a partially failed mount releases every allocated layer and frame', async () => {
  let retainedContext;
  let frames = 0;
  const { manager, services } = harness([
    definition('harbor', async () => ({
      mount(context) {
        retainedContext = context;
        context.createLayer();
        context.createLayer();
        context.onFrame(() => {
          frames++;
        });
        throw new Error('failure after allocation');
      },
    })),
  ]);
  await manager.setEnabled('harbor', true);
  assert.equal(status(manager), 'error');
  assert.equal(services.counts.created, 2);
  assert.equal(services.counts.disposed, 2);
  assert.equal(services.counts.cancelled, 1);
  assertEmpty(services);
  services.step(1000);
  assert.equal(frames, 0);
  assert.throws(() => retainedContext.createLayer(), /disabled/);
  assert.throws(() => retainedContext.onFrame(() => {}), /disabled/);
  manager.dispose();
});

test('import failure is local and can be retried without disturbing another experience', async () => {
  const feature = trackedModule();
  const other = trackedModule();
  let loads = 0;
  const { manager, services } = harness([
    definition('harbor', async () => {
      if (++loads === 1) throw new Error('network unavailable');
      return feature.module;
    }),
    definition('places', async () => other.module),
  ]);
  await manager.setEnabled('places', true);
  await manager.setEnabled('harbor', true);
  assert.equal(status(manager), 'error');
  assert.equal(status(manager, 'places'), 'on');
  assert.equal(other.calls.disposed, 0);
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  await manager.setEnabled('harbor', true);
  assert.equal(status(manager), 'on');
  assert.equal(services.layers.size, 2);
  assert.equal(services.frames.size, 2);
  manager.dispose();
  assertEmpty(services);
});

test('frame failure stops only the failing experience and leaves others animating', async () => {
  const broken = trackedModule({
    onFrame() {
      throw new Error('simulation failed');
    },
  });
  const healthy = trackedModule();
  const { manager, services } = harness([
    definition('harbor', async () => broken.module),
    definition('places', async () => healthy.module),
  ]);
  await manager.setEnabled('harbor', true);
  await manager.setEnabled('places', true);
  assert.doesNotThrow(() => services.step(1000));
  assert.equal(status(manager), 'error');
  assert.equal(status(manager, 'places'), 'on');
  assert.equal(broken.calls.disposed, 1);
  assert.equal(healthy.calls.disposed, 0);
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  services.step(1016);
  assert.deepEqual(broken.calls.deltas, [0]);
  assert.deepEqual(healthy.calls.deltas, [0, 0.016]);
  manager.dispose();
  assertEmpty(services);
});

test('disabling one experience preserves another layer and its animation subscription', async () => {
  const harbor = trackedModule();
  const places = trackedModule();
  const { manager, services } = harness([
    definition('harbor', async () => harbor.module),
    definition('places', async () => places.module),
  ]);
  await manager.setEnabled('harbor', true);
  await manager.setEnabled('places', true);
  services.step(1000);
  await manager.setEnabled('harbor', false);
  assert.equal(status(manager), 'off');
  assert.equal(status(manager, 'places'), 'on');
  assert.equal(harbor.calls.disposed, 1);
  assert.equal(places.calls.disposed, 0);
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  services.step(1020);
  assert.deepEqual(harbor.calls.deltas, [0]);
  assert.deepEqual(places.calls.deltas, [0, 0.02]);
  manager.dispose();
  assertEmpty(services);
});

test('repeated enable/disable and repeated manager disposal return resources to zero', async () => {
  const feature = trackedModule();
  const { manager, services } = harness([
    definition('harbor', async () => feature.module),
  ]);
  for (let index = 0; index < 5; index++) {
    await manager.setEnabled('harbor', true);
    assert.equal(services.layers.size, 1);
    assert.equal(services.frames.size, 1);
    await manager.setEnabled('harbor', false);
    await manager.setEnabled('harbor', false);
    assertEmpty(services);
  }
  await manager.setEnabled('harbor', true);
  manager.dispose();
  manager.dispose();
  await manager.setEnabled('harbor', true);
  await manager.setEnabled('harbor', false);
  assert.equal(feature.calls.mounted, 6);
  assert.equal(feature.calls.disposed, 6);
  assert.equal(services.counts.created, 6);
  assert.equal(services.counts.disposed, 6);
  assert.equal(status(manager), 'off');
  assertEmpty(services);
});

test('destroying the manager while an import is pending prevents work and notifications', async () => {
  const pending = deferred();
  const feature = trackedModule();
  const { manager, services, changes } = harness([
    definition('harbor', () => pending.promise),
  ]);
  const enabling = manager.setEnabled('harbor', true);
  manager.dispose();
  manager.dispose();
  const before = changes.length;
  pending.resolve(feature.module);
  await enabling;
  assert.equal(feature.calls.mounted, 0);
  assert.equal(status(manager), 'off');
  assert.equal(changes.length, before);
  assertEmpty(services);
});

test('frame deltas start at zero and clamp long pauses and backward timestamps', async () => {
  const feature = trackedModule();
  const { manager, services } = harness([
    definition('harbor', async () => feature.module),
  ]);
  await manager.setEnabled('harbor', true);
  for (const timestamp of [1000, 1016, 2016, 2000, 2032])
    services.step(timestamp);
  assert.deepEqual(feature.calls.deltas, [0, 0.016, 0.1, 0, 0.032]);
  await manager.setEnabled('harbor', false);
  await manager.setEnabled('harbor', true);
  services.step(100000);
  assert.equal(
    feature.calls.deltas.at(-1),
    0,
    'new mounts do not inherit prior elapsed time',
  );
  manager.dispose();
  assertEmpty(services);
});

test('unsubscribing the last frame pauses scheduling and resubscribing resets elapsed time', async () => {
  let context;
  let stop;
  const deltas = [];
  const { manager, services } = harness([
    definition('harbor', async () => ({
      mount(scope) {
        context = scope;
        stop = scope.onFrame((delta) => deltas.push(delta));
        return { dispose() {} };
      },
    })),
  ]);
  await manager.setEnabled('harbor', true);
  services.step(1000);
  services.step(1020);
  stop();
  stop();
  assert.equal(services.frames.size, 0);
  assert.equal(status(manager), 'on');
  context.onFrame((delta) => deltas.push(delta));
  services.step(100000);
  assert.deepEqual(deltas, [0, 0.02, 0]);
  manager.dispose();
  assertEmpty(services);
});

test('feature-specific cleanup failure still releases managed resources and isolates other features', async () => {
  const broken = trackedModule({
    dispose() {
      throw new Error('cleanup failed');
    },
  });
  const healthy = trackedModule();
  const { manager, services } = harness([
    definition('harbor', async () => broken.module),
    definition('places', async () => healthy.module),
  ]);
  await manager.setEnabled('harbor', true);
  await manager.setEnabled('places', true);
  await manager.setEnabled('harbor', false);
  assert.equal(status(manager), 'error');
  assert.match(manager.states[0].message, /clean up/);
  assert.equal(status(manager, 'places'), 'on');
  assert.equal(services.layers.size, 1);
  assert.equal(services.frames.size, 1);
  assert.doesNotThrow(() => manager.dispose());
  assert.equal(broken.calls.disposed, 1);
  assert.equal(healthy.calls.disposed, 1);
  assertEmpty(services);
});
