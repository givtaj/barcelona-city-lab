import type { ShadeEditor } from '@/features/shade-simulator';

/** Only explicit heatmap links skip the normal waterfront landing. */
export function isHeatmapLink(search: string) {
  return new URLSearchParams(search).get('view') === 'heatmap';
}

/** Keep the same editor, selection and survey for the first 3D preview. */
export function openLinkedHeatmap(editor: ShadeEditor, startCity: () => void) {
  void editor.openHeatmap();
  const unsubscribe = editor.subscribe(() => {
    const { map, trial } = editor.getSnapshot();
    if (map && !trial) return;
    unsubscribe();
    startCity();
  });
  return unsubscribe;
}
