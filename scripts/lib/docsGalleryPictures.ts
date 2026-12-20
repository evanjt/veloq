/**
 * The copy of a gallery capture run's pictures into the docs site. A page names a variant, and the
 * run holds its light and its dark picture; the plan lists the files to copy, the index entry that
 * names the run that drew them, and a problem for each theme the run has no usable picture of.
 *
 * Of a variant's records the English one at the largest scale is taken, so a page shows one
 * picture whatever locales and scales the run drew. Nothing here touches the disk.
 */

import {
  GALLERY_PICTURES_DIR,
  galleryPictureName,
  type GalleryIndex,
  type GalleryTheme,
} from '../../site/src/gallery';
import type { GalleryManifest, GalleryRecord } from './gallerySheet';

const THEMES: GalleryTheme[] = ['light', 'dark'];
/** The capture run's reference English, the first of its locales. */
const LOCALE = 'en-AU';

export interface WantedVariant {
  entry: string;
  variant: string;
}

export interface GalleryCopy {
  /** The file in the run's folder. */
  from: string;
  /** The destination, from the repository root. */
  to: string;
}

export interface GalleryPlan {
  copies: GalleryCopy[];
  index: GalleryIndex;
  problems: string[];
}

function pick(manifest: GalleryManifest, want: WantedVariant, theme: GalleryTheme) {
  const found = manifest.records.filter(
    (r: GalleryRecord) =>
      r.id === want.entry &&
      r.variant === want.variant &&
      r.theme === theme &&
      r.locale === LOCALE &&
      !r.error
  );
  return found.sort((a, b) => b.scale - a.scale)[0];
}

export function planGalleryPictures(
  manifest: GalleryManifest,
  wanted: WantedVariant[]
): GalleryPlan {
  const plan: GalleryPlan = { copies: [], index: {}, problems: [] };
  for (const want of wanted) {
    const name = `${want.entry} ${want.variant}`;
    const found = THEMES.map((theme) => ({ theme, record: pick(manifest, want, theme) }));
    const copies: GalleryCopy[] = [];
    for (const { theme, record } of found) {
      if (record) {
        copies.push({
          from: record.file,
          to: `${GALLERY_PICTURES_DIR}/${galleryPictureName(want.entry, want.variant, theme)}`,
        });
      } else {
        plan.problems.push(`${name}: the run ${manifest.run} has no ${theme} picture`);
      }
    }
    if (copies.length < THEMES.length) continue;
    plan.copies.push(...copies);
    plan.index[name] = {
      run: manifest.run,
      light: galleryPictureName(want.entry, want.variant, 'light'),
      dark: galleryPictureName(want.entry, want.variant, 'dark'),
    };
  }
  return plan;
}
