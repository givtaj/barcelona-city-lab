// Cool shadows through to long exposure. Share the stops with the legend.
export const stops = [
  [54, 123, 185],
  [66, 196, 192],
  [254, 221, 125],
  [255, 134, 60],
  [250, 56, 70],
];

export function color(t: number) {
  const x = t * (stops.length - 1);
  const a = Math.min(stops.length - 2, Math.floor(x));
  return stops[a].map((v, i) =>
    Math.round(v + (stops[a + 1][i] - v) * (x - a)),
  );
}
