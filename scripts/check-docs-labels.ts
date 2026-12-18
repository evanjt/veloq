#!/usr/bin/env npx tsx
/**
 * Checks that every app label a docs page names by key, `{{label KEY}}`, resolves in the bundles
 * of the page's language or the locales it falls back to. The check is in scripts/lib/docsLabels.ts.
 *
 * Usage:
 *   npx tsx scripts/check-docs-labels.ts    exit 1 naming each page and key that resolves nowhere
 */

import { join } from 'node:path';

import { checkDocLabels } from './lib/docsLabels';

const ROOT = join(__dirname, '..');

const problems = checkDocLabels(ROOT);
for (const problem of problems) console.error(`docs-labels: ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
