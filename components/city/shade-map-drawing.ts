import {
  interval,
  sampled,
  sunMinutes,
  type Grid,
  type TimeWindow,
} from '@/features/shade-simulator/exposure';

import { stops, color } from '@/features/shade-simulator/exposure-colors';
import {
  averageRate,
  sunWeight,
  totalWeight,
  type MapLayer,
} from '@/features/shade-simulator/footfall';

export const ramp =
  'linear-gradient(90deg, ' +
  stops.map((rgb) => 'rgb(' + rgb.join(',') + ')').join(',') +
  ')';
const base = [
  [37, 57, 69], // unscored land
  [12, 47, 63], // water
  [17, 34, 48], // buildings
  [56, 76, 88], // roads and other exclusions
];

// At city scale a path can be thinner than a screen pixel. Add a soft
// halo from the local mean around the measured cells, preserving the
// street plan. Water remains masked and zooming in reveals raw samples.
function overview(grid: Grid, minutes: Uint8Array, max: number) {
  const block = 8;
  const cols = Math.ceil(grid.width / block),
    rows = Math.ceil(grid.height / block);
  const count = new Uint16Array(cols * rows);
  const sum = new Uint16Array(cols * rows);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const n = minutes[y * grid.width + x];
      if (n === 255) continue;
      const i = Math.floor(y / block) * cols + Math.floor(x / block);
      count[i]++;
      sum[i] += n;
    }
  }
  const layer = document.createElement('canvas');
  layer.width = cols;
  layer.height = rows;
  const ctx = layer.getContext('2d')!;
  const image = ctx.createImageData(cols, rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      let total = 0,
        weight = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(rows - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(cols - 1, x + 1); i++) {
          const k = (i === x ? 2 : 1) * (j === y ? 2 : 1);
          total += sum[j * cols + i] * k;
          weight += count[j * cols + i] * k;
        }
      }
      if (weight)
        image.data.set(
          [...color(total / (max * weight)), Math.min(255, weight * 1.6)],
          (y * cols + x) * 4,
        );
    }
  }
  ctx.putImageData(image, 0, 0);
  return layer;
}

export function paintHeatmap(
  canvas: HTMLCanvasElement,
  grid: Grid,
  period: TimeWindow,
  detailed: boolean,
  layer: MapLayer = 'sun',
  flow?: Uint8Array,
) {
  const { width, height, cells } = grid;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const image = ctx.createImageData(width, height);
  const rates = layer === 'sun' ? undefined : flow;
  const weight = totalWeight(period);
  const max = rates ? 100 : (period.to - period.from) / interval;
  const palette = Array.from({ length: max + 1 }, (_, i) => color(i / max));
  const values = new Uint8Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const sample = cells[i];
    let n = 255;
    if (sample & sampled) {
      if (!rates) n = sunMinutes(sample, period)! / interval;
      else if (rates[i]) {
        // A square-root colour scale keeps quieter streets readable. Only
        // the display saturates. Ranking always uses the full flow value.
        const ratio = rates[i] / averageRate;
        const impact =
          layer === 'traffic'
            ? ratio / 4
            : (ratio * sunWeight(sample, period)) / weight / 2.5;
        n = Math.round(max * Math.sqrt(Math.min(1, impact)));
      }
    }
    values[i] = n;
    const c = n === 255 ? base[sample & sampled ? 0 : sample] : palette[n];
    const k = 4 * i;
    image.data[k] = c[0];
    image.data[k + 1] = c[1];
    image.data[k + 2] = c[2];
    image.data[k + 3] = 255;
  }
  if (!detailed) {
    const halo = overview(grid, values, max);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(halo, 0, 0, halo.width * 8, halo.height * 8);
    const shade = ctx.getImageData(0, 0, width, height).data;
    const factors = [0.48, 0, 0.24, 0.31];
    for (let i = 0; i < cells.length; i++) {
      const amount =
        ((values[i] === 255
          ? factors[cells[i] & sampled ? 0 : cells[i]]
          : 0.5) *
          shade[i * 4 + 3]) /
        255;
      if (!amount) continue;
      for (let k = i * 4; k < i * 4 + 3; k++)
        image.data[k] += (shade[k] - image.data[k]) * amount;
    }
  }
  ctx.putImageData(image, 0, 0);
}
