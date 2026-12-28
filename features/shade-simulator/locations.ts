import type { ModelRay } from '../../lib/experiences/types.ts';
import {
  atLocation,
  modelPoint,
  paving,
  sitePoint,
  type Point,
} from './simulation.ts';
import { type ShadeCity } from './city.ts';
import { newCanopy, position, problem } from './placement.ts';
import { buildingShade, candidates, crownShadow, inCrown } from './shadows.ts';

export const square = { u: 4.5, v: 2.5 };
// Each shortcut lands on usable ground. Several of the base viewer's
// panoramic camera targets sit over rooftops or in the harbour.
export const locations = [
  {
    id: 'universitat',
    name: 'Plaça de la Universitat',
    point: { u: -8.75, v: 2.25 },
  },
  {
    id: 'eixample',
    name: 'Eixample',
    point: atLocation(2.1632672, 41.3937662),
  },
  {
    id: 'gotic',
    name: 'Plaça de Sant Jaume',
    point: atLocation(2.1771, 41.3825),
  },
  { id: 'arc', name: 'Arc de Triomf', point: atLocation(2.1818, 41.3907) },
  {
    id: 'ciutadella',
    name: 'Parc de la Ciutadella',
    point: atLocation(2.1866, 41.3881),
  },
  {
    id: 'poblenou',
    name: 'El Poblenou',
    point: atLocation(2.200747, 41.4038026),
  },
  {
    id: 'barceloneta',
    name: 'La Barceloneta',
    point: atLocation(2.1896996, 41.3790001),
  },
  {
    id: 'port-vell',
    name: 'Port Vell',
    point: atLocation(2.1839326, 41.3791775),
  },
  {
    id: 'port-olimpic',
    name: 'Port Olímpic',
    point: atLocation(2.1996933, 41.3852445),
  },
  {
    id: 'barceloneta-beach',
    name: 'Platja de la Barceloneta',
    point: atLocation(2.193, 41.3798),
  },
  {
    id: 'bogatell',
    name: 'Platja del Bogatell',
    point: atLocation(2.207, 41.394),
  },
];

export function distance(a: Point, b: Point) {
  return Math.hypot(a.u - b.u, a.v - b.v);
}

export type View = 'city' | 'top' | 'street' | 'close';
export function camera(p: Point, view: View) {
  switch (view) {
    case 'city':
      return {
        point: { x: 42, y: 55, z: 0 },
        heading: 0,
        pitch: -89.98,
        range: 8650,
      };
    case 'top':
      return {
        point: modelPoint(p.u, p.v),
        heading: 315,
        pitch: -89.98,
        range: 72,
      };
    case 'street':
      return {
        point: modelPoint(p.u, p.v, 1.4),
        heading: 332,
        pitch: -40,
        range: 53,
      };
    case 'close':
      return {
        point: modelPoint(p.u, p.v, 2),
        heading: 337,
        pitch: -46,
        range: 26,
      };
  }
}

/** Look down a street or across a plaza, avoiding foreground roofs. */
export function clearView(
  city: ShadeCity,
  target: Point,
  view: View,
  selected?: Point,
) {
  const pose = camera(target, view);
  if (view === 'city' || view === 'top') return pose;
  const near = candidates(city, target, 20);
  const level = pose.point.z - paving;
  const rad = Math.PI / 180;
  const points = [
    [0, 0],
    [4, 0],
    [-4, 0],
    [0, 4],
    [0, -4],
  ];
  if (selected && view === 'street' && distance(target, selected) < 20)
    points.push([selected.u - target.u, selected.v - target.v, 1]);
  let best = pose,
    cost = Infinity;
  for (const pitch of [pose.pitch, -55, -68, -80, -88]) {
    const height = pose.range * Math.sin(-pitch * rad);
    const range = pose.range * Math.cos(pitch * rad);
    for (const delta of [0, -17, 28, 73, -62, 118, -107, 163, -152]) {
      const heading = (pose.heading + delta + 360) % 360;
      const eye = sitePoint(
        pose.point.x - range * Math.sin(heading * rad),
        pose.point.y - range * Math.cos(heading * rad),
      );
      let penalty =
        Math.abs(pose.pitch - pitch) * 0.1 + Math.abs(delta) * 0.002;
      for (const [x, y, roof] of points) {
        const u = target.u + x,
          v = target.v + y;
        const light = { u: (eye.u - u) / height, v: (eye.v - v) / height };
        const center = !x && !y;
        if (
          near.buildings.some((b) =>
            buildingShade(b, u, v, light, level, height + level),
          )
        )
          penalty += center ? 100 : roof ? 32 : 4;
        else if (
          near.trees.some((t) => inCrown(crownShadow(t, light, level), u, v))
        )
          penalty += center || roof ? 8 : 1;
        if (penalty >= cost) break;
      }
      if (penalty < cost) {
        cost = penalty;
        best = { ...pose, heading, pitch };
      }
      if (!cost) return best;
    }
  }
  return best;
}

// Test a sloping pointer ray against intervening walls before accepting
// a hidden point behind the building as the intended click.
export function behindWall(
  city: ShadeCity,
  ray: ModelRay,
  point: Point,
  level = 0,
) {
  const height = ray.origin.z - paving;
  if (height <= level) return true;
  const eye = sitePoint(ray.origin.x, ray.origin.y);
  const light = {
    u: (eye.u - point.u) / (height - level),
    v: (eye.v - point.v) / (height - level),
  };
  const slope = Math.hypot(light.u, light.v);
  const radius = Math.min(1000, Math.max(0, slope - 3) * Math.min(height, 185));
  return city.buildings
    .around(point, radius)
    .some((body) =>
      buildingShade(body, point.u, point.v, light, level, height),
    );
}

// At city scale a pixel can cover a whole street. Find nearby ground for
// inspection only. A roof is always placed at the user's exact snapped point.
export function openSpot(city: ShadeCity, p: Point) {
  if (!city.inside(p)) return;
  const roof = newCanopy([]);
  function usable(q: Point) {
    return !city.ground(q) && !problem(position(roof, q), [], city);
  }
  if (usable(p)) return p;
  for (let r = 3; r <= 60; r += 3) {
    for (let i = 0; i < 24; i++) {
      const angle = (Math.PI * i) / 12;
      const q = { u: p.u + r * Math.cos(angle), v: p.v + r * Math.sin(angle) };
      if (usable(q)) return q;
    }
  }
  // Keep the intended spot for inspection if the street is too narrow.
  if (!city.ground(p)) return p;
}
