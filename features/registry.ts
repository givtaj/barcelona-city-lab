import type { ExperienceDefinition } from '../lib/experiences/types';

/** The city shell requests activation. Registration alone loads no code. */
export const experiences: readonly ExperienceDefinition[] = [
  {
    id: 'living-port-vell',
    title: 'Living Port Vell',
    description: 'Simulated boat movement · preview',
    load: () => import('./living-port-vell'),
  },
  {
    id: 'shade-simulator',
    title: 'Shade simulator',
    description: 'Find sunny areas and try canopy suggestions',
    load: async (signal) => (await import('./shade-simulator')).load(signal),
  },
];
