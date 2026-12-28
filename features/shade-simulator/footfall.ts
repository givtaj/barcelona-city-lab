import type { TimeWindow } from './exposure.ts';
import { day } from './simulation.ts';

// Relative weights, rounded from the mean hourly pedestrian intensities
// of the four Eixample streets on p. 17 of the Barcelona Regional chart
// cited in docs/shade-data.md. Centre each hour on 10:00, …, 19:00 CEST.
const hourly = [15, 16, 14, 15, 14, 12, 14, 23, 27, 33];
export const trafficWeights = day.map((_, i) => hourly[Math.floor(i / 60)]);
export const cumulative = new Uint16Array(day.length + 1);
for (let i = 0; i < day.length; i++)
  cumulative[i + 1] = cumulative[i] + trafficWeights[i];

export const totalWeight = (period: TimeWindow) =>
  cumulative[period.to] - cumulative[period.from];

export const routeLength = 10;
export const averageRate = 20;

// Each sun bit represents one 20-minute interval. Hour boundaries line
// up with every third bit. Use the same weights as the one-minute ranking.
export function sunWeight(bits: number, period: TimeWindow) {
  let weight = 0;
  for (let i = period.from; i < period.to; i += 20) {
    if (bits & (1 << (i / 20))) weight += 20 * trafficWeights[i];
  }
  return weight;
}

export type MapLayer = 'priority' | 'traffic' | 'sun';
