import earcut from 'earcut';
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
const source = JSON.parse(
  gunzipSync(
    await readFile(
      new URL('../models/source/merged-surfaces.json.gz', import.meta.url),
    ),
  ),
);
for (const f of source.features) {
  if (f.layer === 'road') continue;
  const vertices = [],
    holes = [];
  for (const ring of f.rings) {
    if (vertices.length) holes.push(vertices.length / 2);
    vertices.push(...ring.flat());
  }
  f.vertices = vertices;
  f.triangles = earcut(vertices, holes, 2);
}
await writeFile(
  new URL('../models/source/blender-input.json.gz', import.meta.url),
  gzipSync(JSON.stringify(source)),
);
console.log('Triangulated Blender input:', source.features.length, 'features');
