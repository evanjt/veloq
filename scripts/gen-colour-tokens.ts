#!/usr/bin/env npx tsx
/**
 * Write every generated theme table, colours and the rest, from the committed token file.
 *
 * Usage:
 *   npx tsx scripts/gen-colour-tokens.ts
 *   npx tsx scripts/gen-colour-tokens.ts --check   # exit 1 on drift or a gap
 *
 * `--check` reads the token file, the role map and the outputs out of the
 * index, so it judges what a commit would carry.
 */

import * as fs from 'fs';
import * as path from 'path';

import { trackedText } from './lib/indexedSources.mjs';
import {
  checkColourRoles,
  resolveColourTokens,
  staleOutputs,
  type RoleMap,
} from './lib/colourTokens';
import {
  APP_COLOURS,
  BRAND_TOKENS,
  HEAT_PALETTES,
  SECTION_TOKENS,
  renderOutputs,
} from './lib/tokenOutputs';
import { legacyTokenFile, type DesignTokens } from '../src/theme/tokenFile';

const REPO = path.resolve(__dirname, '..');
const TOKENS = 'src/theme/tokens.json';
const ROLES = 'src/theme/colourRoles.json';

const CHECK = process.argv.includes('--check');
const read = (rel: string) =>
  CHECK ? (trackedText(REPO, rel) ?? null) : fs.readFileSync(path.join(REPO, rel), 'utf-8');

function load<T>(rel: string): T {
  const text = read(rel);
  if (text === null) {
    console.error(`${rel} is not committed.`);
    process.exit(1);
  }
  return JSON.parse(text) as T;
}

async function main() {
  const map = load<RoleMap>(ROLES);

  let file: ReturnType<typeof legacyTokenFile>;
  let outputs: Record<string, string>;
  try {
    file = legacyTokenFile(load<DesignTokens>(TOKENS));
    outputs = renderOutputs(file, map);
  } catch (error) {
    console.error(`${TOKENS}: ${(error as Error).message}`);
    process.exit(1);
  }

  if (CHECK) {
    const stale = staleOutputs(outputs, (rel) => trackedText(REPO, rel) ?? null);
    if (stale.length > 0) {
      for (const rel of stale) console.error(`${rel} is behind ${TOKENS}.`);
      console.error('Run: npm run gen:colour-tokens');
      process.exit(1);
    }
  } else {
    for (const [rel, text] of Object.entries(outputs)) {
      fs.writeFileSync(path.join(REPO, rel), text);
      console.log(`Wrote ${rel}`);
    }
  }

  // The palette is read after the tables are written, since it is built from them.
  const { colors, darkColors } = await import('../src/theme/colors');
  const resolved = resolveColourTokens(file);
  const problems = checkColourRoles(file, resolved, map, { light: colors, dark: darkColors }, [
    ...HEAT_PALETTES.flatMap((p) => [...p.steps, ...(p.halo ? [p.halo] : [])]),
    ...Object.values(APP_COLOURS),
    ...BRAND_TOKENS,
    ...SECTION_TOKENS,
  ]);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`${ROLES}: ${problem}`);
    process.exit(1);
  }
  if (CHECK)
    console.log('Every colour table matches the token file, and every palette key is mapped.');
}

main();
