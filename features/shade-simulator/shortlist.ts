import type { TimeWindow } from './exposure.ts';
import type { Suggestion } from './priorities.ts';
import {
  axes,
  geographic,
  rowYaw,
  seatLevel,
  start,
  type Canopy,
} from './simulation.ts';

// Use roof footprints as the GIS geometry. The best shaded point can be
// several metres away from the centre of its roof, especially late in the day.
function outline(roof: Canopy) {
  const { c, s } = axes(roof);
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, y]) => {
    const { longitude, latitude } = geographic({
      u: roof.u + (x * roof.length * c - y * roof.width * s) / 2,
      v: roof.v + (x * roof.length * s + y * roof.width * c) / 2,
    });
    return [longitude, latitude];
  });
  return [...corners, corners[0]];
}

function localTime(minute: number) {
  const time = [Math.floor(minute / 60), minute % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return '2026-07-15T' + time + ':00+02:00';
}

export function shortlist(sites: readonly Suggestion[], period: TimeWindow) {
  const length = period.to - period.from;
  return {
    type: 'FeatureCollection',
    name: 'Barcelona canopy suggestions',
    attribution:
      '© OpenStreetMap contributors via OpenFreeMap / OpenMapTiles (https://opendatacommons.org/licenses/odbl/1-0/), Ajuntament de Barcelona – Open Data BCN and ICGC (https://creativecommons.org/licenses/by/4.0/). Adapted for Barcelona City Lab. https://github.com/givtaj/barcelona-city-lab/blob/main/docs/shade-data.md',
    features: sites.map(
      (
        {
          roof,
          street,
          area,
          points,
          gain,
          exposed,
          pinGain,
          minute,
          plot,
          walk,
        },
        i,
      ) => {
        const center = geographic(roof);
        const bearing =
          (90 - (rowYaw * 180) / Math.PI - roof.angle + 180) % 180;
        return {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [outline(roof)] },
          properties: {
            rank: i + 1,
            site: street,
            neighbourhood: area,
            goal: walk ? 'pedestrians' : plot ? 'playgrounds' : 'benches',
            status: 'Model estimate. Site review required.',
            from: localTime(start + period.from),
            to: localTime(start + period.to),
            preview: localTime(minute),
            center_lon: center.longitude,
            center_lat: center.latitude,
            length_m: roof.length,
            width_m: roof.width,
            height_m: roof.height,
            long_axis_deg_from_north: Number(bearing.toFixed(2)),
            receiver_height_m: seatLevel,
            best_point_added_minutes: pinGain,
            ...(walk
              ? {
                  traffic_model:
                    'Modelled walking trips. Relative to the network mean. Hourly pattern from four Eixample streets, Barcelona Regional.',
                  foot_traffic_ratio: walk.traffic,
                  walk_length_m: points,
                  avg_sun_before_m: walk.before,
                  avg_sun_after_m: walk.before - walk.added,
                  avg_added_shade_m: walk.added,
                  traffic_weighted_gain_m: walk.added * walk.traffic,
                  walk_samples_lon_lat: walk.path.map((p) => {
                    const { longitude, latitude } = geographic(p);
                    return [longitude, latitude];
                  }),
                }
              : plot
                ? {
                    play_area_m2: points,
                    avg_sun_before_m2: exposed / length,
                    avg_sun_after_m2: (exposed - gain) / length,
                    avg_added_shade_m2: gain / length,
                    added_share_pct: (100 * gain) / (points * length),
                  }
                : {
                    bench_points: points,
                    sun_before_point_minutes: exposed,
                    sun_after_point_minutes: exposed - gain,
                    added_shade_point_minutes: gain,
                  }),
          },
        };
      },
    ),
  };
}
