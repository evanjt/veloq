/**
 * The gallery entries and variants a docs page names, and the check that each one exists.
 *
 * A docs page names a component's fixture by its gallery entry and variant, `{{gallery ENTRY
 * VARIANT}}`, so the picture it shows is the one the gallery drew from the code. A name the
 * catalogue does not hold is a problem naming the page, so a renamed or removed variant fails
 * the check rather than leaving a picture of a fixture that no longer exists.
 *
 * The catalogue is the registry's own list of entries, each with its variant names. The registry
 * imports react-native, which a script cannot load, so the list is committed beside this file and
 * a Jest test holds it equal to the registry. `galleryProblems` takes it as an argument.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readPages, type DocPage } from './docsLabels';

/** How a page names a gallery variant. The entry and the variant are parted by a space. */
export const GALLERY_TOKEN = /\{\{gallery ([^}\s]+) ([^}\s]+)\}\}/g;

/** Where the committed catalogue sits, from the repository root. */
export const CATALOGUE_PATH = 'scripts/lib/galleryCatalogue.json';

/** Each entry id mapped to the names of its variants. */
export type GalleryCatalogue = Record<string, readonly string[]>;

/** Every problem between the gallery names the pages use and the catalogue, once per name. */
export function galleryProblems(pages: DocPage[], catalogue: GalleryCatalogue): string[] {
  const problems: string[] = [];
  for (const page of pages) {
    const names = new Set(
      [...page.body.matchAll(GALLERY_TOKEN)].map(
        ([, entry = '', variant = '']) => `${entry} ${variant}`
      )
    );
    for (const name of names) {
      const [entry = '', variant = ''] = name.split(' ');
      const variants = Object.hasOwn(catalogue, entry) ? catalogue[entry] : undefined;
      if (variants === undefined) {
        problems.push(`${page.path}: {{gallery ${name}}} names no gallery entry ${entry}`);
      } else if (!variants.includes(variant)) {
        problems.push(
          `${page.path}: {{gallery ${name}}} names no variant ${variant} of entry ${entry}`
        );
      }
    }
  }
  return problems;
}

/** Everything wrong between the gallery names the docs pages use and the committed catalogue. */
export function checkDocGallery(root: string): string[] {
  const pages = readPages(root);
  if (!pages.some((page) => new RegExp(GALLERY_TOKEN.source).test(page.body))) return [];
  const file = join(root, CATALOGUE_PATH);
  if (!existsSync(file)) return [`${CATALOGUE_PATH}: the committed catalogue is missing`];
  return galleryProblems(pages, JSON.parse(readFileSync(file, 'utf8')) as GalleryCatalogue);
}
