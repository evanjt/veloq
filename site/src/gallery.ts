/**
 * How a docs page shows a gallery fixture: `{{gallery ENTRY VARIANT}}` becomes the light and the
 * dark picture the gallery capture run drew for it. The pictures sit in `site/src/assets/gallery`
 * under one name per entry, variant and theme, and `site/src/gallery.json` maps each token name
 * (`ENTRY VARIANT`) to those two files and to the run that drew them.
 *
 * This file imports nothing, because a release's docs are built from its tag with the site's own
 * packages alone. The copy from a run is scripts/lib/docsGalleryPictures.ts.
 */

/** The index of copied pictures, from the repository root. */
export const GALLERY_FILE = 'site/src/gallery.json';

/** Where the copied pictures sit, from the repository root. */
export const GALLERY_PICTURES_DIR = 'site/src/assets/gallery';

export type GalleryTheme = 'light' | 'dark';

/** One variant's pictures, by file name in the pictures folder, and the run that drew them. */
export interface GalleryPicture {
  run: string;
  light: string;
  dark: string;
}

/** Each `ENTRY VARIANT` name mapped to its pictures. */
export type GalleryIndex = Record<string, GalleryPicture>;

/** The name a variant's picture of one theme is stored under. */
export function galleryPictureName(entry: string, variant: string, theme: GalleryTheme): string {
  return `${entry}--${variant}--${theme}.png`;
}

const TOKEN = /\{\{gallery ([^}\s]+) ([^}\s]+)\}\}/g;

/** A page body with each gallery token replaced by its two pictures; `base` is their URL folder. */
export function renderGallery(body: string, index: GalleryIndex, base: string): string {
  return body.replace(TOKEN, (_token, entry: string, variant: string) => {
    const name = `${entry} ${variant}`;
    const picture = Object.hasOwn(index, name) ? index[name] : undefined;
    if (!picture) throw new Error(`no gallery picture for ${name} in ${GALLERY_FILE}`);
    const alt = `${entry}, ${variant}`;
    return (
      `<span class="gallery" data-run="${picture.run}">` +
      `<img class="gallery-light" src="${base}/${picture.light}" alt="${alt}">` +
      `<img class="gallery-dark" src="${base}/${picture.dark}" alt="${alt}">` +
      `</span>`
    );
  });
}
