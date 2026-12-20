import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import type { GalleryEntry } from './registry';

type CaptureTheme = 'light' | 'dark';

interface CaptureAxes {
  themes: readonly CaptureTheme[];
  /** System text scale multipliers. */
  scales: readonly number[];
  /** Locale codes; the first is the reference, the rest are long-text locales. */
  locales: readonly string[];
}

export const DEFAULT_CAPTURE_AXES: CaptureAxes = {
  themes: ['light', 'dark'],
  scales: [1, 1.3, DENSE_TEXT_SCALE],
  locales: ['en-AU', 'de'],
};

interface CaptureCoordinates {
  id: string;
  variant: string;
  theme: CaptureTheme;
  scale: number;
  locale: string;
}

export interface CaptureCell extends CaptureCoordinates {
  /** The PNG's name inside the run directory. */
  file: string;
  /** The entry's component file, copied from the registry. */
  source: string;
}

/** `1` becomes `x1`, `1.3` becomes `x1p3`, so a name never holds a dot before its extension. */
function scaleToken(scale: number): string {
  return `x${String(scale).replace('.', 'p')}`;
}

export function captureFileName(c: CaptureCoordinates): string {
  return `${c.id}__${c.variant}__${c.theme}__${scaleToken(c.scale)}__${c.locale}.png`;
}

/** The annotated twin of a cell's PNG, drawn only for the light theme at scale 1. */
export function annotatedFileName(file: string): string {
  return file.replace(/\.png$/, '__annotated.png');
}

export function isAnnotatedCell(c: Pick<CaptureCoordinates, 'theme' | 'scale'>): boolean {
  return c.theme === 'light' && c.scale === 1;
}

/** The entries a run is limited to, in registry order; every entry when none are named. */
export function selectEntries(
  registry: readonly GalleryEntry[],
  ids: readonly string[] | undefined
): readonly GalleryEntry[] {
  if (!ids || ids.length === 0) return registry;
  return registry.filter((entry) => ids.includes(entry.id));
}

/** Every cell of the capture run, in one order: entry, variant, theme, scale, locale. */
export function captureMatrix(
  registry: readonly GalleryEntry[],
  axes: CaptureAxes = DEFAULT_CAPTURE_AXES
): CaptureCell[] {
  const cells: CaptureCell[] = [];
  for (const entry of registry) {
    for (const variant of entry.variants) {
      for (const theme of axes.themes) {
        for (const scale of axes.scales) {
          for (const locale of axes.locales) {
            const coords = { id: entry.id, variant: variant.name, theme, scale, locale };
            cells.push({ ...coords, file: captureFileName(coords), source: entry.source });
          }
        }
      }
    }
  }
  return cells;
}
