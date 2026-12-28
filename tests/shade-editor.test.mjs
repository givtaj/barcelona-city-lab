import assert from 'node:assert/strict';
import test from 'node:test';
import { mount } from '../features/shade-simulator/index.ts';
import { ShadeCity } from '../features/shade-simulator/city.ts';
import { modelPoint } from '../features/shade-simulator/simulation.ts';

function harness(city = new ShadeCity()) {
  let input;
  const layer = {
    focused: false,
    setGroups(groups) {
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
        origin: modelPoint(0, 0, 50),
        direction: { x: 0, y: 0, z: -1 },
      });
    },
    setInput(handler) {
      input = handler;
    },
    focusInput() {
      layer.focused = true;
    },
    dispose() {},
  };
  const editor = mount(
    { onSceneReady: (ready) => ready(), createModelLayer: () => layer },
    city,
  ).controls;
  function send(type, u = 0, v = 0, extra = {}) {
    return input({
      type,
      ray: { origin: modelPoint(u, v, 21), direction: { x: 0, y: 0, z: -1 } },
      ...extra,
    });
  }
  function place(u, v) {
    send('down', u, v);
    send('up', u, v);
  }
  return { editor, layer, send, place, read: editor.getSnapshot };
}

test('ground gestures pass through, a roof drag retains the grab offset, cancel and undo are atomic', () => {
  const { send, read, editor } = harness();
  const first = read().selected;
  assert.equal(send('down', 0, 10), undefined);
  assert.equal(send('move', first.u, first.v), 'grab');
  assert.equal(send('down', first.u + 2, first.v), 'grabbing');
  send('move', first.u + 3, first.v + 2);
  assert.equal(read().selected.u, first.u + 1);
  assert.equal(read().selected.v, first.v + 2);
  send('cancel');
  assert.deepEqual(read().selected, first);
  assert.equal(read().canUndo, false);
  send('down', first.u, first.v);
  send('move', first.u + 1, first.v + 1);
  send('move', first.u + 2, first.v + 2);
  send('up', first.u + 3, first.v + 2);
  assert.equal(read().selected.u, first.u + 3);
  assert.equal(read().mode, undefined);
  editor.undo();
  assert.deepEqual(read().selected, first);
  editor.redo();
  assert.equal(read().selected.u, first.u + 3);
});

test('preview, tap to add, move, resize, rotate, delete and clear preserve the correct selection', () => {
  const { send, place, read, layer, editor } = harness();
  editor.begin('add');
  assert.equal(layer.focused, true);
  send('move', 22.75, 2.25);
  assert.equal(read().canopies.length, 3);
  send('leave');
  assert.equal(read().canopies.length, 2);
  place(22.75, 2.25);
  assert.equal(read().selected.id, 3);
  assert.equal(read().canopies.length, 3);
  assert.equal(read().layout, undefined);
  assert.ok(layer.groups.find((g) => g.id === 'roof-3'));
  editor.begin('move');
  place(22.76, 4.2);
  assert.equal(read().selected.u, 22.75);
  assert.equal(read().selected.v, 4.25);
  editor.startAdjustment();
  for (const length of [6.5, 7, 8, 9]) editor.adjust('length', length);
  editor.finishAdjustment();
  assert.equal(read().selected.length, 9);
  editor.undo();
  assert.equal(read().selected.length, 6);
  editor.adjust('angle', 45);
  editor.adjust('height', 5);
  assert.equal(read().selected.angle, 45);
  assert.equal(read().selected.height, 5);
  assert.equal(read().canRedo, false);
  editor.select(2);
  editor.remove();
  assert.deepEqual(
    read().canopies.map((c) => c.id),
    [1, 3],
  );
  editor.load('empty');
  assert.equal(read().selected, undefined);
  assert.equal(read().coverage.total, 0);
  assert.equal(read().daily.minutes, 0);
  assert.ok(!layer.groups.find((g) => g.id.startsWith('roof-')));
  editor.undo();
  assert.deepEqual(
    read().canopies.map((c) => c.id),
    [1, 3],
  );
});

test('invalid placement cannot overwrite a design and rejected drags snap back', () => {
  const { editor, read, place, send } = harness();
  const original = read().canopies;
  editor.begin('add');
  place(10, 2);
  assert.match(read().warning, /space/);
  assert.equal(read().mode, 'add');
  assert.deepEqual(read().canopies, original);
  place(10000, 4);
  assert.match(read().warning, /city model/);
  send('key', 0, 0, { key: 'Escape' });
  assert.equal(read().mode, undefined);
  send('down', -9, 3);
  send('up', 10, 1);
  assert.match(read().warning, /space/);
  assert.deepEqual(read().canopies, original);
  assert.equal(read().canUndo, false);
});

test('keyboard placement and quarter-metre adjustments work without stealing camera keys', () => {
  const { editor, read, send } = harness();
  editor.load('empty');
  editor.begin('add');
  function key(key, shift = false) {
    return send('key', 3, 4, { key, shift });
  }
  key('ArrowLeft', true);
  key('Enter');
  assert.equal(read().selected.u, 2.75);
  assert.equal(key('ArrowUp'), undefined);
  assert.equal(read().selected.v, 4);
  key('ArrowUp', true);
  assert.equal(read().selected.v, 4.25);
  key('Delete');
  assert.equal(read().canopies.length, 0);
});

test('one metre across the row extends the 10 m window while keeping both original roofs', () => {
  const { editor, read, send, place } = harness();
  editor.setTime(18 * 60 + 15);
  editor.setTarget(10);
  const initial = read();
  assert.equal(initial.daily.minutes, 446);
  assert.equal(initial.coverage.total, 0);
  place(initial.selected.u, initial.selected.v);
  for (let i = 0; i < 4; i++)
    send('key', 0, 0, { key: 'ArrowUp', shift: true });
  assert.deepEqual(read().selected, {
    ...initial.selected,
    v: initial.selected.v + 1,
  });
  assert.deepEqual(read().canopies[1], initial.canopies[1]);
  assert.equal(read().daily.minutes, 480);
  assert.equal(read().coverage.total.toFixed(1), '10.5');
});

test('moving around the city cancels previews and keeps the editor available', () => {
  const { editor, read, send } = harness();
  const initial = read().canopies;
  editor.begin('add');
  send('move', 22.75, 2.25);
  editor.go('poblenou');
  assert.equal(read().mode, undefined);
  assert.equal(read().atSquare, false);
  assert.deepEqual(read().canopies, initial);
  const { u, v } = read().pin;
  editor.begin('add');
  send('key', u, v, { key: 'Enter' });
  assert.equal(read().canopies.length, 3);
  assert.ok(Math.abs(read().selected.u - u) <= 0.125);
  assert.equal(read().addedArea, 18);
  editor.go('universitat');
  assert.equal(send('down', -9, 3), 'grabbing');
});

test('a saved layout can be reopened and undone, invalid or overlapping stored data is ignored', () => {
  const { editor, read } = harness();
  editor.adjust('angle', 15);
  const saved = structuredClone(read().canopies);
  editor.load('empty');
  const [a] = saved;
  for (const invalid of [
    null,
    {},
    [undefined],
    [a, a],
    [a, { ...a, id: 3 }],
    [{ ...a, u: 10000 }],
    [{ ...a, width: -5 }],
    [{ ...a, height: NaN }],
    [{ ...a, angle: 12 }],
    [{ ...a, v: '1' }],
    [{ ...a, length: 200 }],
  ]) {
    editor.loadSaved(invalid);
    assert.equal(read().canopies.length, 0);
  }
  editor.loadSaved(saved);
  assert.deepEqual(read().canopies, saved);
  assert.equal(read().selected.angle, 15);
  editor.undo();
  assert.equal(read().canopies.length, 0);
});

test('opening at a destination starts blank and moving the pin keeps other sites editable', () => {
  const { editor, read, send } = harness();
  editor.openAt('poblenou');
  assert.equal(read().canopies.length, 0);
  assert.equal(read().location, 'poblenou');
  const origin = read().pin;
  assert.equal(read().canUndo, false);
  editor.atPin();
  assert.equal(read().selected.id, 1);
  assert.equal(read().addedArea, 18);
  editor.go('port-vell');
  assert.equal(read().selected, undefined);
  assert.equal(read().addedArea, 0);
  send('key', 0, 0, { key: 'Delete' });
  assert.equal(read().canopies.length, 1);
  editor.atPin();
  assert.equal(read().canopies.length, 2);
  assert.equal(read().selected.id, 2);
  const saved = { canopies: read().canopies, pin: read().pin, selected: 2 };
  editor.select(1);
  assert.ok(Math.hypot(read().pin.u - origin.u, read().pin.v - origin.v) < 0.2);
  editor.load('empty');
  editor.loadSaved(saved);
  assert.equal(read().selected.id, 2);
  assert.deepEqual(read().pin, saved.pin);
  assert.deepEqual(read().canopies, saved.canopies);
});

test('an exact coordinate and ground tap change the pin independently of canopy placement', () => {
  const { editor, read, send } = harness();
  const original = read().canopies;
  assert.match(editor.locate(41, 2), /inside/);
  assert.equal(editor.locate(41.39, 2.184), undefined);
  assert.equal(read().location, 'custom');
  const p = modelPoint(read().pin.u, read().pin.v);
  assert.ok(Math.hypot(p.x, p.y) < 1e-6);
  send('tap', 800, -950);
  assert.ok(Math.abs(read().pin.u - 800) < 1e-6);
  assert.ok(Math.abs(read().pin.v + 950) < 1e-6);
  assert.deepEqual(read().canopies, original);
  assert.equal(read().canUndo, false);
});

test('fading foliage to place a roof keeps trunk geometry and shade calculations intact', () => {
  const city = new ShadeCity();
  city.addTree({
    u: 4,
    v: 0,
    top: 9,
    radius: 3,
    halfHeight: 3,
    embedded: false,
    palm: false,
    estimated: false,
  });
  const { editor, layer, read, send } = harness(city);
  editor.load('empty');
  const trees = () => layer.groups.find((g) => g.id === 'trees').parts;
  const trunk = trees()[0];
  const original = trees()[1].color;
  const baseline = read().existingMinutes;
  editor.begin('add');
  assert.equal(trees()[0], trunk);
  assert.equal(trees()[1].color, original + '27');
  assert.equal(read().existingMinutes, baseline);
  send('down', 0, 0);
  const { addedArea, extraMinutes } = read();
  send('up', 0, 0);
  assert.equal(trees()[1].color, original);
  assert.equal(read().addedArea, addedArea);
  assert.equal(read().extraMinutes, extraMinutes);
});

test('hiding roofs preserves the score and frees ground gestures until placement resumes', () => {
  const { editor, read, layer, send } = harness();
  const before = read();
  editor.toggleRoofs();
  assert.equal(read().shadeOnly, true);
  assert.deepEqual(read().daily, before.daily);
  assert.deepEqual(read().coverage, before.coverage);
  assert.equal(send('down', -9, 3), undefined);
  assert.ok(!layer.groups.some((g) => g.id.startsWith('roof-')));
  assert.ok(layer.surface);
  editor.begin('add');
  assert.equal(read().shadeOnly, false);
  editor.load('wide');
  editor.setTarget(10);
  assert.equal(read().daily.minutes, 0);
  editor.setTarget(6);
  assert.equal(read().daily.minutes, 508);
});
