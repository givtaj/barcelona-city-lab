/**
 * Illustrative movement preview, independent of the viewer and its clock.
 * These are authored loops, not observed traffic or a berth scheduling model.
 * Routes use the northern part of Port Vell's eastern basin. Their segments
 * were checked against the ocean/dock rings in models/source/blender-input.json.gz,
 * the same mapped water source used by scripts/build-barcelona-blender.py.
 */
export type HarborBoat = Readonly<{
  id: string;
  longitude: number;
  latitude: number;
  height: number;
  phase: 'arriving' | 'docked' | 'departing';
}>;

export type HarborBerth = Readonly<{
  id: string;
  longitude: number;
  latitude: number;
  height: number;
}>;

type Coordinate = readonly [
  longitude: number,
  latitude: number,
  height: number,
];

const route = (points: Coordinate[]): readonly Coordinate[] =>
  Object.freeze(points.map((point) => Object.freeze(point)));

// Index 2 is each illustrative berth; the last point closes the loop.
// Positions sit above the water mesh so the optional overlay remains visible.
export const harborRoutes: readonly (readonly Coordinate[])[] = Object.freeze([
  route([
    [2.1853, 41.37875, 2],
    [2.18475, 41.3792, 2],
    [2.18435, 41.37975, 2],
    [2.1848, 41.3796, 2],
    [2.18555, 41.379, 2],
    [2.1853, 41.37875, 2],
  ]),
  route([
    [2.1858, 41.3789, 2],
    [2.18525, 41.37935, 2],
    [2.1848, 41.37995, 2],
    [2.1853, 41.37972, 2],
    [2.186, 41.3792, 2],
    [2.1858, 41.3789, 2],
  ]),
  route([
    [2.18635, 41.379, 2],
    [2.18575, 41.37955, 2],
    [2.1852, 41.38015, 2],
    [2.1858, 41.3799, 2],
    [2.1864, 41.3794, 2],
    [2.18635, 41.379, 2],
  ]),
]);

export const berths: readonly HarborBerth[] = Object.freeze(
  harborRoutes.map((points, index) => {
    const [longitude, latitude, height] = points[2];
    return Object.freeze({
      id: `berth-${index + 1}`,
      longitude,
      latitude,
      height,
    });
  }),
);

export const harborCycleSeconds = 96;
const arrivalSeconds = 40;
const departureStartsAt = 48;
const longitudeScale = Math.cos((41.379 * Math.PI) / 180);

function alongPath(
  points: readonly Coordinate[],
  progress: number,
): Coordinate {
  // Smooth the ends, and distribute progress by approximate local distance.
  // This gives continuous positions and a gentle stop at the illustrative berth.
  const eased = progress * progress * (3 - 2 * progress);
  const lengths = points
    .slice(1)
    .map((point, index) =>
      Math.hypot(
        (point[0] - points[index][0]) * longitudeScale,
        point[1] - points[index][1],
      ),
    );
  let remaining = eased * lengths.reduce((sum, length) => sum + length, 0);
  for (let index = 0; index < lengths.length; index++) {
    const length = lengths[index];
    if (remaining <= length || index === lengths.length - 1) {
      const amount = Math.min(1, Math.max(0, remaining / length));
      const start = points[index];
      const end = points[index + 1];
      return [
        start[0] + (end[0] - start[0]) * amount,
        start[1] + (end[1] - start[1]) * amount,
        start[2] + (end[2] - start[2]) * amount,
      ];
    }
    remaining -= length;
  }
  return points[points.length - 1];
}

/**
 * Sample any logical time directly; no accumulated animation state or wall clock.
 * Negative times clamp to zero. Non-finite times throw instead of poisoning the scene.
 * Each of 12 stable boats repeats a 96-second arriving → docked → departing loop.
 * Four staggered boats share each route; collision avoidance is not simulated.
 */
export function sampleHarbor(elapsedSeconds: number): readonly HarborBoat[] {
  if (!Number.isFinite(elapsedSeconds)) {
    throw new RangeError('Harbor elapsedSeconds must be finite.');
  }
  const time = Math.max(0, elapsedSeconds) % harborCycleSeconds;
  return Object.freeze(
    Array.from({ length: 12 }, (_, index) => {
      const routeIndex = index % harborRoutes.length;
      const points = harborRoutes[routeIndex];
      const offset =
        Math.floor(index / harborRoutes.length) * 24 + routeIndex * 8;
      const localTime = (time + offset) % harborCycleSeconds;
      let position: Coordinate;
      let phase: HarborBoat['phase'];
      if (localTime < arrivalSeconds) {
        phase = 'arriving';
        position = alongPath(points.slice(0, 3), localTime / arrivalSeconds);
      } else if (localTime < departureStartsAt) {
        phase = 'docked';
        position = points[2];
      } else {
        phase = 'departing';
        position = alongPath(
          points.slice(2),
          (localTime - departureStartsAt) /
            (harborCycleSeconds - departureStartsAt),
        );
      }
      const [longitude, latitude, height] = position;
      return Object.freeze({
        id: `boat-${String(index + 1).padStart(2, '0')}`,
        longitude,
        latitude,
        height,
        phase,
      });
    }),
  );
}
