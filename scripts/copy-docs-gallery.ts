#!/usr/bin/env npx tsx
/**
 * Copies the gallery pictures the docs pages name from a capture run (`scripts/gallery.ts`) into
 * `site/src/assets/gallery` and writes `site/src/gallery.json`, which names the run.
 *
 *   npx tsx scripts/copy-docs-gallery.ts <run folder>
 *
 * The run folder holds the run's `manifest.json` and its pictures. A page naming a variant the run
 * lacks keeps the picture an earlier run drew for it, so a run of a few entries adds to the index.
 * A name the run lacks in either theme and the index does not hold fails the copy, and nothing is
 * written.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { GALLERY_FILE, GALLERY_PICTURES_DIR, type GalleryIndex } from '../site/src/gallery';
import { GALLERY_TOKEN } from './lib/docsGallery';
import { readPages } from './lib/docsLabels';
import { planGalleryPictures, type WantedVariant } from './lib/docsGalleryPictures';
import type { GalleryManifest } from './lib/gallerySheet';

const root = resolve(__dirname, '..');
const runDir = process.argv[2];
if (!runDir) {
  console.error('usage: copy-docs-gallery.ts <run folder>');
  process.exit(1);
}
const manifestFile = resolve(runDir, 'manifest.json');
if (!existsSync(manifestFile)) {
  console.error(`copy-docs-gallery: ${manifestFile} does not exist`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as GalleryManifest;

const names = new Set<string>();
for (const page of readPages(root)) {
  for (const [, entry = '', variant = ''] of page.body.matchAll(GALLERY_TOKEN)) {
    names.add(`${entry} ${variant}`);
  }
}
const wanted: WantedVariant[] = [...names].sort().map((name) => {
  const [entry = '', variant = ''] = name.split(' ');
  return { entry, variant };
});

const indexFile = resolve(root, GALLERY_FILE);
const earlier: GalleryIndex = existsSync(indexFile)
  ? (JSON.parse(readFileSync(indexFile, 'utf8')) as GalleryIndex)
  : {};
const plan = planGalleryPictures(manifest, wanted);
const kept = Object.fromEntries(Object.entries(earlier).filter(([name]) => names.has(name)));
const problems = plan.problems.filter(
  (problem) => !Object.keys(kept).some((name) => problem.startsWith(`${name}:`))
);
if (problems.length > 0) {
  for (const problem of problems) console.error(`copy-docs-gallery: ${problem}`);
  process.exit(1);
}
mkdirSync(resolve(root, GALLERY_PICTURES_DIR), { recursive: true });
for (const copy of plan.copies) {
  mkdirSync(dirname(resolve(root, copy.to)), { recursive: true });
  copyFileSync(resolve(runDir, copy.from), resolve(root, copy.to));
}
writeFileSync(indexFile, `${JSON.stringify({ ...kept, ...plan.index }, null, 2)}\n`);
console.log(`copied ${plan.copies.length} pictures from run ${manifest.run}`);
