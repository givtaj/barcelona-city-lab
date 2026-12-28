import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import earcut from 'earcut';
import { clipMapTiles } from './clip-map-tiles.mjs';

// Phase-one extent includes every neighborhood focus, Port Vell, Port Olímpic and both beaches.
const bounds = [2.143, 41.365, 2.226, 41.416],
  z = 14;
const D = Math.PI / 180,
  origin = [2.184, 41.39],
  radius = 6378137;
const xy = ([lon, lat]) => [
  (lon - origin[0]) * D * radius * Math.cos(origin[1] * D),
  (lat - origin[1]) * D * radius,
];
const tx = (lon) => Math.floor(((lon + 180) / 360) * 2 ** z);
const ty = (lat) =>
  Math.floor(((1 - Math.asinh(Math.tan(lat * D)) / Math.PI) / 2) * 2 ** z);
const response = await fetch('https://tiles.openfreemap.org/planet', {
  signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error(`Tile metadata HTTP ${response.status}`);
const meta = await response.json(),
  tiles = [];
for (let x = tx(bounds[0]); x <= tx(bounds[2]); x++)
  for (let y = ty(bounds[3]); y <= ty(bounds[1]); y++) tiles.push([x, y]);
const features = [],
  sourceFeatures = [];
const supported = [
  'building',
  'water',
  'landcover',
  'landuse',
  'transportation',
];
const seen = new Set();
for (let batch = 0; batch < tiles.length; batch += 3) {
  const results = await Promise.all(
    tiles.slice(batch, batch + 3).map(async ([x, y]) => {
      const url = meta.tiles[0]
        .replace('{z}', String(z))
        .replace('{x}', String(x))
        .replace('{y}', String(y));
      const r = await fetch(url, { signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error(`Tile ${x}/${y} HTTP ${r.status}`);
      return {
        x,
        y,
        tile: new VectorTile(
          new PbfReader(new Uint8Array(await r.arrayBuffer())),
        ),
      };
    }),
  );
  for (const { x, y, tile } of results) {
    let buildings = 0;
    for (const name of supported) {
      const layer = tile.layers[name];
      if (!layer) continue;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i),
          p = f.properties;
        if (name === 'building' && (p.hide_3d === true || p.hide_3d === 1))
          continue;
        const g = f.toGeoJSON(x, y, z);
        if (!g.geometry) continue;
        if (
          g.geometry.type === 'Polygon' ||
          g.geometry.type === 'MultiPolygon'
        ) {
          const polygons =
            g.geometry.type === 'Polygon'
              ? [g.geometry.coordinates]
              : g.geometry.coordinates;
          for (const [part, rings] of polygons.entries()) {
            const outer = rings[0];
            if (!outer?.length) continue;
            // Clip to the owning tile below before removing cross-tile buffers.
            const key = `${name}:${x}:${y}:` + JSON.stringify(outer);
            if (seen.has(key)) continue;
            seen.add(key);
            const vertices = [],
              holes = [],
              normalizedRings = [];
            for (const [ri, raw] of rings.entries()) {
              let ring = raw.slice(0, -1).map(xy);
              if (ring.length < 3) continue;
              const area = ring.reduce((v, a, j) => {
                const b = ring[(j + 1) % ring.length];
                return v + a[0] * b[1] - b[0] * a[1];
              }, 0);
              if ((ri === 0 && area < 0) || (ri > 0 && area > 0))
                ring = ring.reverse();
              if (normalizedRings.length) holes.push(vertices.length / 2);
              normalizedRings.push(ring);
              vertices.push(...ring.flat());
            }
            if (!vertices.length) continue;
            const triangles = earcut(vertices, holes, 2);
            if (!triangles.length) continue;
            features.push({
              id: `${name}-${x}-${y}-${i}-${part}`,
              layer: name,
              properties: p,
              vertices,
              rings: normalizedRings,
              triangles,
            });
            if (name === 'building') buildings++;
          }
          sourceFeatures.push({
            ...g,
            properties: {
              ...p,
              source_layer: name,
              source_tile: `${z}/${x}/${y}`,
            },
          });
        } else if (
          name === 'transportation' &&
          ['LineString', 'MultiLineString'].includes(g.geometry.type)
        ) {
          const lines =
            g.geometry.type === 'LineString'
              ? [g.geometry.coordinates]
              : g.geometry.coordinates;
          for (const line of lines)
            if (
              line.some(
                (c) =>
                  c[0] >= bounds[0] &&
                  c[0] <= bounds[2] &&
                  c[1] >= bounds[1] &&
                  c[1] <= bounds[3],
              )
            )
              features.push({
                id: `${name}-${x}-${y}-${i}`,
                layer: 'road',
                properties: p,
                points: line.map(xy),
              });
        }
      }
    }
    console.log(`${z}/${x}/${y}: ${buildings} building footprint parts`);
  }
}
const source = clipMapTiles({
  generatedAt: new Date().toISOString(),
  origin,
  bounds,
  localBounds: [...xy([bounds[0], bounds[1]]), ...xy([bounds[2], bounds[3]])],
  projection:
    'Local equirectangular metres, origin WGS84; Z up; flat sea level',
  tileRelease: meta.tiles[0],
  attribution: meta.attribution,
  features,
});
await mkdir(new URL('../models/source/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../models/source/barcelona.json.gz', import.meta.url),
  gzipSync(JSON.stringify(source), { level: 9 }),
);
await writeFile(
  new URL('../models/source/footprints.geojson.gz', import.meta.url),
  gzipSync(
    JSON.stringify({ type: 'FeatureCollection', features: sourceFeatures }),
    { level: 9 },
  ),
);
console.log(
  JSON.stringify({
    features: source.features.length,
    buildings: source.features.filter((f) => f.layer === 'building').length,
    source: source.tileRelease,
  }),
);
