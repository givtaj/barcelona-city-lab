/** Check the real GLB against the viewer's configured Cesium axis transform. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { Axis, Cartesian3, Matrix4, Quaternion } from 'cesium';
import ModelUtility from '../node_modules/@cesium/engine/Source/Scene/Model/ModelUtility.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const parse = async (path) =>
  ts.createSourceFile(
    path,
    await readFile(resolve(root, path), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
// An optional source path supports regression fixtures without editing the app.
const scene = await parse(process.argv[2] ?? 'lib/city/scene.ts');
const calls = [];
function walk(node) {
  if (
    ts.isCallExpression(node) &&
    node.expression.getText(scene) === 'Model.fromGltfAsync'
  )
    calls.push(node);
  ts.forEachChild(node, walk);
}
walk(scene);
assert.equal(calls.length, 1, 'Expected one viewer GLB-loading configuration');
const options = calls[0].arguments[0];
assert.ok(
  ts.isObjectLiteralExpression(options),
  'Cannot inspect the actual viewer axis configuration',
);
function configuredAxis(name, fallback) {
  const property = options.properties.find(
    (p) => p.name?.getText(scene) === name,
  );
  if (!property) return fallback; // Match Cesium defaults if a regression removes the option.
  assert.ok(
    ts.isPropertyAssignment(property) &&
      ts.isPropertyAccessExpression(property.initializer),
  );
  const value = property.initializer;
  assert.equal(value.expression.getText(scene), 'Axis');
  assert.ok(['X', 'Y', 'Z'].includes(value.name.text));
  return Axis[value.name.text];
}
const upAxis = configuredAxis('upAxis', Axis.Y);
const forwardAxis = configuredAxis('forwardAxis', Axis.Z);
const correction = ModelUtility.getAxisCorrectionMatrix(
  upAxis,
  forwardAxis,
  new Matrix4(),
);

// Read the approved marina viewpoints, independently of the model generator's
// boat placements; a rotated export must still land near the actual marinas.
const places = await parse('lib/city/neighborhoods.ts');
let waterfront;
function locate(node) {
  if (
    ts.isVariableDeclaration(node) &&
    node.name.getText(places) === 'waterfront'
  )
    waterfront = node.initializer;
  ts.forEachChild(node, locate);
}
locate(places);
assert.ok(waterfront && ts.isArrayLiteralExpression(waterfront));
const marinas = {};
for (const element of waterfront.elements) {
  assert.ok(ts.isObjectLiteralExpression(element));
  const entry = {};
  for (const property of element.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const value = property.initializer;
    if (ts.isStringLiteral(value))
      entry[property.name.getText(places)] = value.text;
    if (ts.isNumericLiteral(value))
      entry[property.name.getText(places)] = Number(value.text);
  }
  if (entry.id === 'port-vell') marinas['Port Vell'] = entry;
  if (entry.id === 'port-olimpic') marinas['Port Olimpic'] = entry;
}
assert.equal(Object.keys(marinas).length, 2);

const manifest = JSON.parse(
  await readFile(
    resolve(root, 'public/models/barcelona/manifest.json'),
    'utf8',
  ),
);
const bytes = await readFile(
  resolve(root, 'public/models/barcelona/phase-one.glb'),
);
assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
assert.equal(bytes.readUInt32LE(4), 2);
assert.equal(bytes.readUInt32LE(8), bytes.length);
assert.equal(bytes.readUInt32LE(16), 0x4e4f534a);
const gltf = JSON.parse(
  bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString(),
);
const activeScene = gltf.scenes[gltf.scene ?? 0];
assert.deepEqual(
  activeScene.extras.origin_wgs84,
  manifest.origin,
  'GLB origin differs from viewer manifest',
);
const radius = 6378137;
const radians = Math.PI / 180;
const cosLatitude = Math.cos(manifest.origin[1] * radians);
function llToLocal(longitude, latitude) {
  return [
    (longitude - manifest.origin[0]) * radians * radius * cosLatitude,
    (latitude - manifest.origin[1]) * radians * radius,
  ];
}
function localToLl(x, y) {
  return [
    manifest.origin[0] + x / (radians * radius * cosLatitude),
    manifest.origin[1] + y / (radians * radius),
  ];
}
const bounds = {
  min: [Infinity, Infinity, Infinity],
  max: [-Infinity, -Infinity, -Infinity],
};
const boatNodes = [];
let buildingPrimitives = 0;
function visit(index, parent) {
  const node = gltf.nodes[index];
  const local = node.matrix
    ? Matrix4.fromColumnMajorArray(node.matrix)
    : Matrix4.fromTranslationQuaternionRotationScale(
        Cartesian3.fromArray(node.translation ?? [0, 0, 0]),
        new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
        Cartesian3.fromArray(node.scale ?? [1, 1, 1]),
      );
  const transform = Matrix4.multiplyTransformation(
    parent,
    local,
    new Matrix4(),
  );
  const corrected = Matrix4.multiplyTransformation(
    correction,
    transform,
    new Matrix4(),
  );
  if (node.name?.includes(' illustrative boat ')) {
    const marina = Object.keys(marinas).find((name) =>
      node.name.startsWith(name + ' illustrative boat '),
    );
    assert.ok(marina, `Unrecognized marina boat: ${node.name}`);
    const p = Matrix4.getTranslation(corrected, new Cartesian3());
    const anchor = llToLocal(
      marinas[marina].longitude,
      marinas[marina].latitude,
    );
    const distance = Math.hypot(p.x - anchor[0], p.y - anchor[1]);
    assert.ok(
      distance < 450,
      `${node.name} is ${distance.toFixed(1)}m from its marina after the viewer axis transform`,
    );
    assert.ok(Math.abs(p.z) < 0.1, `Boat is not at sea level: ${node.name}`);
    boatNodes.push({
      name: node.name,
      marina,
      local_enu: [p.x, p.y, p.z],
      longitude_latitude: localToLl(p.x, p.y),
      distance_to_marina_m: distance,
    });
  }
  if (node.name?.startsWith('Buildings ') && node.mesh !== undefined) {
    for (const primitive of gltf.meshes[node.mesh].primitives) {
      const accessor = gltf.accessors[primitive.attributes.POSITION];
      assert.ok(
        accessor.min?.length === 3 && accessor.max?.length === 3,
        'No exported building POSITION bounds',
      );
      for (let mask = 0; mask < 8; mask++) {
        const corner = new Cartesian3(
          ...[0, 1, 2].map(
            (axis) => (mask & (1 << axis) ? accessor.max : accessor.min)[axis],
          ),
        );
        const p = Matrix4.multiplyByPoint(corrected, corner, new Cartesian3());
        [p.x, p.y, p.z].forEach((value, axis) => {
          bounds.min[axis] = Math.min(bounds.min[axis], value);
          bounds.max[axis] = Math.max(bounds.max[axis], value);
        });
      }
      buildingPrimitives++;
    }
  }
  for (const child of node.children ?? []) visit(child, transform);
}
for (const node of activeScene.nodes) visit(node, Matrix4.IDENTITY);
assert.equal(
  boatNodes.length,
  48,
  'Expected all 48 marina boats in runtime GLB',
);
for (const marina of Object.keys(marinas))
  assert.equal(boatNodes.filter((node) => node.marina === marina).length, 24);
assert.ok(buildingPrimitives > 0);
// Mapped underground building parts can extend a few metres below sea level.
assert.ok(
  bounds.min[2] > -30 && bounds.max[2] > 50 && bounds.max[2] < 400,
  'GLB building height axis is not vertical in viewer convention',
);
assert.ok(
  bounds.max[0] - bounds.min[0] > 2000 && bounds.max[1] - bounds.min[1] > 2000,
  'GLB geographic footprint is not horizontal',
);
console.log(
  JSON.stringify(
    {
      viewer_axes: {
        up: ['X', 'Y', 'Z'][upAxis],
        forward: ['X', 'Y', 'Z'][forwardAxis],
      },
      cesium_axis_correction_verified: true,
      origin_wgs84: manifest.origin,
      glb_building_bounds_enu_m: bounds,
      building_primitives_checked: buildingPrimitives,
      boat_positions_in_viewer: boatNodes,
    },
    null,
    2,
  ),
);
