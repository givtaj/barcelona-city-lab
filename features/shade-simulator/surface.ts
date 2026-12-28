import type {
  ModelSurface,
  SurfaceBrush,
} from '../../lib/experiences/types.ts';
import { type ShadeCity } from './city.ts';
import { color } from './exposure-colors.ts';
import {
  interval,
  sampleSun,
  shadeSample,
  sunMinutes,
  type TimeWindow,
} from './exposure.ts';
import type { Suggestion } from './priorities.ts';
import { candidates, project, trunkRadius } from './shadows.ts';
import {
  axes,
  modelPoint,
  rowYaw,
  sitePoint,
  shadow,
  type Canopy,
  type Point,
} from './simulation.ts';

export const ink = {
  building: '#1c2a4b',
  tree: '#17472f',
  canopy: '#008988',
  sun: '#eea233',
};

export function neighborhood(city: ShadeCity, center: Point, size: number) {
  const local = candidates(city, center, size / 2);
  return { center, size, local };
}
export type Neighborhood = ReturnType<typeof neighborhood>;

export const detailRadius = 12;
export const detailStep = 0.5;

// Resolve small changes around the highlighted point on a much finer grid
// than the city overview. Include every dry, open sample in the circle so
// a missing footway or a narrow piece of pavement cannot hide the effect.
export function localHours(
  city: ShadeCity,
  site: Suggestion,
  period: TimeWindow,
  roofs: readonly Canopy[],
) {
  const center = site.pin;
  const radius = detailRadius / detailStep;
  const n = 2 * radius + 1;
  const before = new Uint32Array(n * n);
  const after = new Uint32Array(n * n);
  for (let j = -radius; j <= radius; j++) {
    for (let i = -radius; i <= radius; i++) {
      if (i * i + j * j > radius * radius) continue;
      const p = { u: center.u + i * detailStep, v: center.v + j * detailStep };
      if (city.ground(p)) continue;
      const k = (j + radius) * n + i + radius;
      let bits = sampleSun(city, p);
      for (const roof of roofs) bits = shadeSample(bits, p, roof);
      before[k] = bits;
      after[k] = shadeSample(bits, p, site.roof);
    }
  }
  const count = (period.to - period.from) / interval;
  const palette = Array.from({ length: count + 1 }, (_, i) =>
    color(i / count).join(','),
  );
  function surface(cells: Uint32Array): ModelSurface {
    return {
      center: modelPoint(center.u, center.v, 0.043),
      yaw: rowYaw,
      size: n * detailStep,
      opacity: 0.8,
      paint(brush) {
        for (let j = 0; j < n; j++) {
          // Soften the outer two metres to distinguish the study boundary
          // from a sudden change in sunlight.
          const fade = (i: number) =>
            Math.min(
              1,
              (radius + 0.5 - Math.hypot(i - radius, j - radius)) / 4,
            );
          for (let i = 0; i < n; i++) {
            const bits = cells[j * n + i];
            if (!bits) continue;
            const alpha = fade(i);
            const u = (i - radius - 0.5) * detailStep;
            const v = (j - radius - 0.5) * detailStep;
            // Merge identical runs. Slight overlap prevents hairlines from
            // antialiasing between adjacent cells on the texture.
            while (
              i + 1 < n &&
              cells[j * n + i + 1] === bits &&
              fade(i + 1) === alpha
            )
              i++;
            const right = (i - radius + 0.5) * detailStep + 0.015;
            const top = v + detailStep + 0.015;
            brush.fillStyle =
              'rgba(' +
              palette[sunMinutes(bits, period)! / interval] +
              ',' +
              alpha +
              ')';
            brush.beginPath();
            brush.moveTo(u, v);
            brush.lineTo(right, v);
            brush.lineTo(right, top);
            brush.lineTo(u, top);
            brush.closePath();
            brush.fill();
          }
        }
        drawBoundary(brush, center, site.plot?.polygon, site.walk?.path);
      },
    };
  }
  return { period, before: surface(before), after: surface(after) };
}

// Composite opaque paths onto a single translucent plane. Drawing existing
// shadows last keeps overlaps the same colour as their original source.
export function groundSurface(
  area: Neighborhood,
  light: Point,
  roofs: readonly Canopy[],
  boundary?: [number, number][][],
  walk?: readonly Point[],
): ModelSurface {
  const { center, size, local } = area;
  return {
    center: modelPoint(center.u, center.v, 0.043),
    yaw: rowYaw,
    size,
    opacity: 0.57,
    paint(brush: SurfaceBrush) {
      brush.fillStyle = ink.canopy;
      for (const roof of roofs) {
        const at = shadow(roof, light);
        const { c, s } = axes(roof);
        const a = roof.length / 2,
          b = roof.width / 2;
        const u = at.u - center.u,
          v = at.v - center.v;
        brush.beginPath();
        brush.moveTo(u - a * c + b * s, v - a * s - b * c);
        brush.lineTo(u + a * c + b * s, v + a * s - b * c);
        brush.lineTo(u + a * c - b * s, v + a * s + b * c);
        brush.lineTo(u - a * c - b * s, v - a * s + b * c);
        brush.closePath();
        brush.fill();
      }
      const field = project(local, center, size / 2, light, 0);
      brush.fillStyle = ink.tree;
      const angle = Math.atan2(light.v, light.u);
      for (const { u, v, long, short, tree, c, s } of field.crowns) {
        const x = tree.u - center.u,
          y = tree.v - center.v;
        const r = trunkRadius(tree);
        brush.beginPath();
        brush.moveTo(x - r * s, y + r * c);
        brush.lineTo(x + r * s, y - r * c);
        brush.lineTo(u - center.u + r * s, v - center.v - r * c);
        brush.lineTo(u - center.u - r * s, v - center.v + r * c);
        brush.closePath();
        brush.fill();
        brush.beginPath();
        brush.ellipse(
          u - center.u,
          v - center.v,
          long,
          short,
          angle,
          0,
          Math.PI * 2,
        );
        brush.fill();
      }

      brush.fillStyle = ink.building;
      for (const body of field.buildings) {
        const x = center.u + light.u * body.top,
          y = center.v + light.v * body.top;
        brush.beginPath();
        for (const ring of body.rings) {
          brush.moveTo(ring[0] - x, ring[1] - y);
          for (let i = 2; i < ring.length; i += 2)
            brush.lineTo(ring[i] - x, ring[i + 1] - y);
          brush.closePath();
        }
        brush.fill('evenodd');
        // Extrude all wall edges down to the actual base, including those
        // inside courtyards. Use consistent winding where wall quads overlap.
        const du = light.u * (body.top - Math.max(body.base, 0));
        const dv = light.v * (body.top - Math.max(body.base, 0));
        brush.beginPath();
        for (const ring of body.rings) {
          for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
            const a = ring[j] - x,
              b = ring[j + 1] - y,
              c = ring[i] - x,
              d = ring[i + 1] - y;
            brush.moveTo(a, b);
            if ((c - a) * dv > (d - b) * du) {
              brush.lineTo(c, d);
              brush.lineTo(c + du, d + dv);
              brush.lineTo(a + du, b + dv);
            } else {
              brush.lineTo(a + du, b + dv);
              brush.lineTo(c + du, d + dv);
              brush.lineTo(c, d);
            }
            brush.closePath();
          }
        }
        brush.fill();
      }
      drawBoundary(brush, center, boundary, walk);
    },
  };
}

function drawBoundary(
  brush: SurfaceBrush,
  center: Point,
  boundary?: [number, number][][],
  walk?: readonly Point[],
) {
  function stroke(
    points: readonly Point[],
    closed: boolean,
    halfWidth: number,
  ) {
    let a = closed ? points.at(-1)! : points[0];
    for (const b of points) {
      const dx = b.u - a.u,
        dy = b.v - a.v;
      const n = Math.hypot(dx, dy);
      if (n < 0.001) continue;
      const u = (-halfWidth * dy) / n,
        v = (halfWidth * dx) / n;
      brush.beginPath();
      brush.moveTo(a.u - center.u + u, a.v - center.v + v);
      brush.lineTo(b.u - center.u + u, b.v - center.v + v);
      brush.lineTo(b.u - center.u - u, b.v - center.v - v);
      brush.lineTo(a.u - center.u - u, a.v - center.v - v);
      brush.closePath();
      brush.fill();
      a = b;
    }
  }
  if (boundary) {
    brush.fillStyle = '#ffeb99';
    for (const ring of boundary) {
      stroke(
        ring.map(([x, y]) => sitePoint(x, y)),
        true,
        0.13,
      );
    }
  }
  if (walk) {
    // Samples mark the centres of consecutive one-metre intervals.
    const tip = (p: Point, q: Point) => ({
      u: p.u + (p.u - q.u) * 0.5,
      v: p.v + (p.v - q.v) * 0.5,
    });
    const line = [
      tip(walk[0], walk[1]),
      ...walk,
      tip(walk.at(-1)!, walk.at(-2)!),
    ];
    brush.fillStyle = '#153645';
    stroke(line, false, 0.23);
    brush.fillStyle = '#ffffff';
    stroke(line, false, 0.105);
  }
}
