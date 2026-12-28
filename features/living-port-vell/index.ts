import type {
  ExperienceContext,
  ExperienceInstance,
} from '../../lib/experiences/types';
import { berths, harborRoutes, sampleHarbor } from './simulation.ts';

const colors = { arriving: '#65f0c5', docked: '#ffd17d', departing: '#77baff' };

/** Connects pure harbor state to a scoped overlay, without knowing the renderer. */
export function mount(context: ExperienceContext): ExperienceInstance {
  const layer = context.createLayer();
  layer.setPaths(
    harborRoutes.map((route, index) => ({
      id: `route-${index + 1}`,
      positions: route.map(([longitude, latitude, height]) => ({
        longitude,
        latitude,
        height,
      })),
      color: '#b5f9e877',
      width: 2,
    })),
  );
  let elapsed = 0;
  function render() {
    layer.setMarkers([
      ...berths.map((berth, index) => ({
        ...berth,
        color: '#ffd17d',
        size: 12,
        label: `B${index + 1}`,
      })),
      ...sampleHarbor(elapsed).map((boat) => ({
        ...boat,
        color: colors[boat.phase],
        size: 8,
      })),
    ]);
  }
  render();
  const stop = context.onFrame((deltaSeconds) => {
    elapsed += deltaSeconds;
    render();
  });
  return {
    dispose() {
      stop();
      layer.dispose();
    },
  };
}
