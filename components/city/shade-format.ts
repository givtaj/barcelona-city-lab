import type { TimeWindow } from '@/features/shade-simulator/exposure';
import type { Suggestion } from '@/features/shade-simulator/priorities';

export function clock(minute: number) {
  return [Math.floor(minute / 60), minute % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export function duration(minutes: number) {
  return (
    Math.floor(minutes / 60) +
    'h ' +
    String(minutes % 60).padStart(2, '0') +
    'm'
  );
}

export function extra(site: Suggestion, period: TimeWindow) {
  if (site.walk) return metres(site.walk.added);
  return site.plot
    ? (site.gain / (period.to - period.from)).toFixed(1) + ' m²'
    : duration(site.gain);
}
export function metres(value: number) {
  return value > 0 && value < 0.05 ? '<0.1 m' : value.toFixed(1) + ' m';
}

export function multiplier(traffic: number) {
  return (Math.round(traffic * 10) / 10).toFixed(1) + '×';
}
