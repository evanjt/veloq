#!/usr/bin/env npx tsx
/**
 * Writes the Android launcher shortcut glyphs from the app's sport family list.
 *
 * Each family draws its glyph from the icon font the app's sport chips use, so a
 * family's glyph is named once, in `SPORT_FAMILY_ICONS`, and the seven drawables
 * are cut from the font outline of that name.
 *
 * Usage:
 *   npx tsx scripts/gen-shortcut-glyphs.ts
 *   npx tsx scripts/gen-shortcut-glyphs.ts --check   # exit 1 when a drawable differs
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { trackedText } from './lib/indexedSources.mjs';
import { shortcutDrawables } from './lib/shortcutGlyphs';

const ROOT = join(__dirname, '..');

if (require.main === module) {
  const check = process.argv.includes('--check');
  const stale: string[] = [];
  for (const [rel, contents] of shortcutDrawables()) {
    if (check) {
      if (trackedText(ROOT, rel) !== contents) stale.push(rel);
    } else {
      writeFileSync(join(ROOT, rel), contents);
      console.log(`  wrote ${rel}`);
    }
  }
  if (check) {
    if (stale.length > 0) {
      console.error(
        `${stale.length} launcher shortcut glyph(s) differ from the glyph the family list names.\n` +
          'Run `npm run gen:shortcut-glyphs` and commit what it writes.\n'
      );
      for (const rel of stale) console.error(`  ${rel}`);
      process.exit(1);
    }
    console.log('Shortcut glyph guard: every drawable matches the family list.');
  }
}
