import type { Neighborhood } from './surface.ts';
import { trunkRadius } from './shadows.ts';
import type { ModelPart, ModelGroup } from '../../lib/experiences/types.ts';
import {
  benches,
  modelPoint,
  rowYaw,
  site,
  type Canopy,
  type coverage,
} from './simulation.ts';

function box(
  x: number,
  y: number,
  z: number,
  length: number,
  width: number,
  height: number,
  color: string,
): ModelPart {
  return {
    center: { x, y, z },
    size: { x: length, y: width, z: height },
    color,
  };
}

function group(
  id: string,
  u: number,
  v: number,
  z: number,
  parts: ModelPart[],
  yaw = rowYaw,
): ModelGroup {
  return { id, center: modelPoint(u, v, z), yaw, parts };
}

// Only materialise additional tree meshes near the viewer. Retain the
// existing GLB trees in the shadow field without duplicating their geometry.
export function planting({ center, local, size }: Neighborhood) {
  const parts: ModelPart[] = [];
  const greens = ['#627c45', '#708b4e', '#78974c', '#60845a', '#517455'];
  const distance = Math.min(120, size * 0.64);
  for (const tree of local.trees) {
    const x = tree.u - center.u,
      y = tree.v - center.v;
    if (tree.embedded || Math.hypot(x, y) > distance) continue;
    const h = tree.top - tree.halfHeight,
      r = tree.radius;
    const d = 2 * trunkRadius(tree);
    const i = Math.abs(Math.round(tree.u * 13 + tree.v * 3));
    parts.push(box(x, y, h / 2 - 0.08, d, d, h + 0.16, '#714d36'));
    if (!tree.palm) {
      parts.push({
        ...box(x, y, h, 2 * r, 2 * r, tree.halfHeight * 2, greens[i % 5]),
        shape: 'ellipsoid',
        yaw: i % 6,
      });
    } else {
      for (let j = 0; j < 7; j++) {
        const yaw = (Math.PI * 2 * j) / 7;
        parts.push({
          ...box(
            x + 0.44 * r * Math.cos(yaw),
            y + 0.44 * r * Math.sin(yaw),
            h + 0.12 * (j % 3),
            r * 1.12,
            r * 0.42,
            tree.halfHeight * 0.86,
            greens[(i + j) % 5],
          ),
          shape: 'ellipsoid',
          yaw,
        });
      }
    }
  }
  const normal = group('trees', center.u, center.v, 0, parts);
  // Fade foliage while positioning roofs. Visible trunks still mark
  // obstacles and the same opaque shadow field continues to be sampled.
  const faded = {
    ...normal,
    parts: parts.map((part) =>
      part.shape === 'ellipsoid' ? { ...part, color: part.color + '27' } : part,
    ),
  };
  return { normal, faded };
}

// A thin, removable paving course and stone modules above the mapped plaza.
// Small variations in slab tone keep the scale legible even in plan view.
function square() {
  const tiles = ['#a8a397', '#aaa599', '#ada99d', '#a7a295', '#aba79b'];
  const parts: ModelPart[] = [box(4.5, 5, -0.062, 61, 20, 0.14, '#968f83')];
  for (let j = 0; j < 20; j++) {
    for (let i = 0; i < 31; i++) {
      const left = site.left + Math.max(0, i * 2 - (j % 2));
      const right = Math.min(site.right, site.left + (i + 1) * 2 - (j % 2));
      parts.push(
        box(
          (left + right) / 2,
          site.bottom + j + 0.5,
          0.012,
          right - left - 0.01,
          0.99,
          0.01,
          tiles[(i * i + 17 * j + i * j) % tiles.length],
        ),
      );
    }
  }
  for (const { from, to, v } of benches) {
    const mid = (from + to) / 2;
    parts.push(box(mid, v, 0.18, to - from - 0.28, 0.58, 0.34, '#756e64'));
    for (let u = from; u < to; u += 1.5) {
      parts.push(box(u + 0.75, v, 0.398, 1.48, 0.84, 0.16, '#85827d'));
    }
    parts.push(box(mid, v, 0.49, to - from, 0.23, 0.028, '#f1ae42'));
  }
  return group('plaza', 0, 0, 0, parts);
}

const plaza = square();
export const labels = benches.map(({ id, from, to, v }) => ({
  text: id,
  position: modelPoint((from + to) / 2, v - 3.1, 0.32),
}));

function structure(canopy: Canopy, selected: boolean, invalid: boolean) {
  const { length, width, height: h } = canopy;
  const steel = '#26424a';
  const trim = invalid ? '#a3281e' : selected ? '#ffbe50' : '#f9f1d4';
  const fabric = invalid ? ['#ef7664', '#dc594a'] : ['#299e9e', '#48b8b2'];
  const panels = Math.round(length);
  const parts: ModelPart[] = [];
  for (let i = 0; i < panels; i++)
    parts.push(
      box(
        ((i + 0.5) * length) / panels - length / 2,
        0,
        h,
        length / panels,
        width,
        0.07,
        fabric[i % 2],
      ),
    );
  for (const sign of [-1, 1]) {
    parts.push(
      box(0, (sign * width) / 2, h, length + 0.12, 0.108, 0.125, trim),
    );
    parts.push(box((sign * length) / 2, 0, h, 0.108, width, 0.125, trim));
    parts.push(
      box(sign * (length / 2 - 0.32), 0, h - 0.11, 0.11, width, 0.14, steel),
    );
    for (const side of [-1, 1]) {
      const x = sign * (length / 2 - 0.32);
      const y = side * (width / 2 - 0.16);
      parts.push(box(x, y, (h - 0.1) / 2, 0.105, 0.105, h - 0.1, steel));
      parts.push(box(x, y, 0.07, 0.26, 0.26, 0.13, steel));
      if (selected)
        parts.push(
          box(
            sign * (length / 2 - 0.16),
            side * (width / 2 - 0.16),
            h + 0.072,
            0.38,
            0.38,
            0.06,
            trim,
          ),
        );
    }
  }
  return parts;
}

// These strips show the seated-height result independently of the ground mask.
const cool = [box(0, 0, 0, 1, 1, 0.036, '#0e8a88')];
export function groups(
  canopies: readonly Canopy[],
  selected: number | undefined,
  invalid: boolean,
  vegetation: ModelGroup | undefined,
  result: ReturnType<typeof coverage>,
  shadeOnly: boolean,
) {
  const out = [plaza];
  if (vegetation && !shadeOnly) out.push(vegetation);
  for (const row of result.rows) {
    row.spans.forEach(({ from, to }, i) => {
      if (to - from < 0.001) return;
      out.push({
        ...group(
          'seat-' + row.id + '-' + i,
          (from + to) / 2,
          row.v,
          0.526,
          cool,
        ),
        scale: { x: to - from, y: 0.36, z: 1 },
      });
    });
  }
  for (const canopy of canopies) {
    const { id, u, v } = canopy;
    const yaw = rowYaw + (canopy.angle * Math.PI) / 180;
    if (!shadeOnly) {
      const roof = structure(
        canopy,
        id === selected,
        id === selected && invalid,
      );
      out.push(group('roof-' + id, u, v, 0, roof, yaw));
    }
  }
  return out;
}
