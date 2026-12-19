#!/usr/bin/env npx tsx
/**
 * Checks that every link a docs page writes reaches a page the site serves. A link to another docs
 * page is relative to its page, so it keeps the docs' base; a root-absolute link to a docs page is
 * refused. The rule is in scripts/lib/docsLinks.ts.
 *
 * Usage:
 *   npx tsx scripts/check-docs-links.ts    exit 1 naming each page and the link that names no page
 */

import { join } from 'node:path';

import { checkDocLinks } from './lib/docsLinks';

const ROOT = join(__dirname, '..');

const problems = checkDocLinks(ROOT);
for (const problem of problems) console.error(`docs-links: ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
