import type { ShadeEditor } from '@/features/shade-simulator';

const views = ['heatmap', 'pedestrians', 'passeig-de-gracia'] as const;
type LinkedView = (typeof views)[number];
const middayWalks = { goal: 'pedestrians', period: 'Midday' } as const;

/** Other URLs keep the waterfront landing and load no shade data. */
export function linkedView(search: string): LinkedView | undefined {
  const view = new URLSearchParams(search).get('view');
  return views.find((name) => name === view);
}

/** Keep the same editor, selection and survey for the first 3D preview. */
export function openLinkedHeatmap(
  editor: ShadeEditor,
  view: LinkedView,
  showMap: () => void,
  startCity: () => void,
) {
  let preview = view === 'passeig-de-gracia';
  let shown = false;
  const unsubscribe = editor.subscribe(() => {
    const { map, trial } = editor.getSnapshot();
    if (!map || trial) {
      unsubscribe();
      startCity();
      return;
    }
    if ((shown && !preview) || map.status === 'loading') return;
    if (map.status === 'ready') {
      // A retry can still fulfil the link. A visitor changing the search
      // takes precedence over a delayed preview.
      if (
        map.near ||
        map.goal !== middayWalks.goal ||
        map.period.title !== middayWalks.period
      )
        preview = false;
      if (map.trafficStatus === 'loading') return;
      if (preview && !map.trafficStatus) {
        preview = false;
        editor.previewSite({ latitude: 41.38823, longitude: 2.17048 });
        if (editor.getSnapshot().trial) return;
      }
    }
    // Reveal the normal retry controls on failure. Successful preview links
    // go straight to 3D without briefly displaying a different map.
    if (!shown) showMap();
    shown = true;
  });
  void editor.openHeatmap(view === 'heatmap' ? undefined : middayWalks);
  return unsubscribe;
}
