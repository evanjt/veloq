#!/usr/bin/env npx tsx
/**
 * Checks that every app label a docs page names by key, `{{label KEY}}`, resolves in the bundles
 * of the page's language or the locales it falls back to, and that every walk a page names,
 * `{{walk ID}}`, still reaches its screen through testIDs and labels the app's source carries, and
 * that every `{{gallery ENTRY VARIANT}}` names an entry and variant the gallery catalogue holds,
 * that every `{{diagram ID}}` names a chart whose strings and figures all resolve, and that a basic
 * page naming an app label shows a walk or gallery picture.
 * The checks are in scripts/lib/docsLabels.ts and scripts/lib/docsWalks.ts.
 *
 * Usage:
 *   npx tsx scripts/check-docs-labels.ts    exit 1 naming each page and the key or walk that broke
 */

import { join } from 'node:path';

import { checkDocDiagrams } from './lib/docsDiagrams';
import { checkDocGallery } from './lib/docsGallery';
import { checkDocLabels } from './lib/docsLabels';
import { ROUTES } from './connect-screenshots';
import { checkDocPictures, checkDocWalks } from './lib/docsWalks';

const ROOT = join(__dirname, '..');

const problems = [
  ...checkDocLabels(ROOT),
  ...checkDocGallery(ROOT),
  ...checkDocDiagrams(ROOT),
  ...checkDocWalks(ROOT, Object.keys(ROUTES)),
  ...checkDocPictures(ROOT),
];
for (const problem of problems) console.error(`docs-labels: ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
