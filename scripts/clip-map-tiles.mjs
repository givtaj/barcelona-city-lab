import polygonClipping from 'polygon-clipping';
import earcut from 'earcut';

// MVT tiles contain a buffer outside their geographic cell. Clip to cell ownership
// before meshing; otherwise neighboring tiles create overlapping coplanar faces.
export function clipMapTiles(source) {
  const d = Math.PI / 180,
    r = 6378137,
    z = 14;
  const xy = (lon, lat) => [
    (lon - source.origin[0]) * d * r * Math.cos(source.origin[1] * d),
    (lat - source.origin[1]) * d * r,
  ];
  const lat = (y) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / d;
  const cells = new Map();
  const out = [];
  for (const f of source.features) {
    const [, xs, ys] = f.id.split('-');
    const x = Number(xs),
      y = Number(ys),
      key = `${x}/${y}`;
    if (!cells.has(key)) {
      const a = xy((x / 2 ** z) * 360 - 180, lat(y + 1));
      const b = xy(((x + 1) / 2 ** z) * 360 - 180, lat(y));
      cells.set(key, [
        Math.max(a[0], source.localBounds[0]),
        Math.max(a[1], source.localBounds[1]),
        Math.min(b[0], source.localBounds[2]),
        Math.min(b[1], source.localBounds[3]),
      ]);
    }
    const [xmin, ymin, xmax, ymax] = cells.get(key);
    if (xmin >= xmax || ymin >= ymax) continue;
    if (f.layer === 'road') {
      for (let i = 1; i < f.points.length; i++) {
        const a = f.points[i - 1],
          b = f.points[i],
          dx = b[0] - a[0],
          dy = b[1] - a[1];
        let lo = 0,
          hi = 1,
          reject = false;
        const p = [-dx, dx, -dy, dy],
          q = [a[0] - xmin, xmax - a[0], a[1] - ymin, ymax - a[1]];
        for (let j = 0; j < 4; j++) {
          if (p[j] === 0) {
            if (q[j] < 0) reject = true;
          } else if (p[j] < 0) lo = Math.max(lo, q[j] / p[j]);
          else hi = Math.min(hi, q[j] / p[j]);
        }
        if (!reject && lo < hi)
          out.push({
            ...f,
            id: `${f.id}-segment-${i}`,
            points: [
              [a[0] + lo * dx, a[1] + lo * dy],
              [a[0] + hi * dx, a[1] + hi * dy],
            ],
          });
      }
      continue;
    }
    const clip = [
      [
        [xmin, ymin],
        [xmax, ymin],
        [xmax, ymax],
        [xmin, ymax],
        [xmin, ymin],
      ],
    ];
    const polygons = polygonClipping.intersection(f.rings, clip);
    for (const [part, polygon] of polygons.entries()) {
      const rings = polygon.map((ring) => ring.slice(0, -1));
      const vertices = [],
        holes = [];
      for (const ring of rings) {
        if (vertices.length) holes.push(vertices.length / 2);
        vertices.push(...ring.flat());
      }
      const triangles = earcut(vertices, holes, 2);
      if (triangles.length)
        out.push({
          ...f,
          id: `${f.id}-cell-${part}`,
          rings,
          vertices,
          triangles,
        });
    }
  }
  return { ...source, tileBuffersClipped: true, features: out };
}
