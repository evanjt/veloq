/**
 * The one key for the preview map. It lists the diff strip's four categories,
 * each in the colour the map draws it in, and a category appears only while the
 * run holds sections of it. Before a run the key is the current catalogue and
 * the area box.
 */

import type { MapPalette } from '@/theme';
import type { PreviewResult } from 'veloqrs';
import { buildPreviewLayers } from './previewMapLayerSpecs';

type PreviewKeyCounts = Pick<PreviewResult['counts'], 'unchanged' | 'changed' | 'new' | 'gone'>;

type PreviewKeyId = 'current' | 'unchanged' | 'changed' | 'new' | 'gone' | 'area';

export interface PreviewKeyEntry {
  id: PreviewKeyId;
  swatch: string;
  dashed: boolean;
}

const DIFF_CATEGORIES = ['unchanged', 'changed', 'new', 'gone'] as const;

/** The colour the map draws a category in, read off the layer specs so the two cannot drift. */
function categoryColour(id: (typeof DIFF_CATEGORIES)[number], palette: MapPalette): string {
  const layers = buildPreviewLayers(palette, false, true);
  if (id === 'gone')
    return layers.find((l) => l.id === 'gone-line')?.paint?.['line-color'] as string;
  const match = layers.find((l) => l.id === 'proposed-line')?.paint?.['line-color'] as unknown[];
  const at = match.indexOf(id);
  return (at === -1 ? match[match.length - 1] : match[at + 1]) as string;
}

type PreviewKeyLabelKey =
  | 'settings.previewCurrentLayer'
  | 'settings.previewAreaLayer'
  | 'settings.previewKeyUnchanged'
  | 'settings.previewKeyChanged'
  | 'settings.previewKeyNew'
  | 'settings.previewKeyGone';

/** The label a key entry reads. The key names colours only; the sheet holds the numbers. */
const KEY_LABELS: Record<PreviewKeyId, PreviewKeyLabelKey> = {
  current: 'settings.previewCurrentLayer',
  area: 'settings.previewAreaLayer',
  unchanged: 'settings.previewKeyUnchanged',
  changed: 'settings.previewKeyChanged',
  new: 'settings.previewKeyNew',
  gone: 'settings.previewKeyGone',
};

export function previewKeyLabelKey(id: PreviewKeyId): PreviewKeyLabelKey {
  return KEY_LABELS[id];
}

export function buildPreviewKey(
  counts: PreviewKeyCounts | null,
  palette: MapPalette,
  hasArea: boolean
): PreviewKeyEntry[] {
  const entries: PreviewKeyEntry[] = [];
  if (!counts) {
    entries.push({
      id: 'current',
      swatch: palette.layer.sections[0] ?? palette.layer.current,
      dashed: false,
    });
  } else {
    entries.push({ id: 'current', swatch: palette.layer.current, dashed: true });
    for (const id of DIFF_CATEGORIES) {
      if (counts[id] > 0) {
        entries.push({
          id,
          swatch: categoryColour(id, palette),
          dashed: id === 'gone',
        });
      }
    }
  }
  if (hasArea) entries.push({ id: 'area', swatch: palette.casing, dashed: true });
  return entries;
}
