import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { glyphPathData } from '../../../scripts/lib/ttfGlyphPath';
import { shortcutDrawables } from '../../../scripts/lib/shortcutGlyphs';

const FONT_DIR = 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons';
const root = join(__dirname, '../../..');
const font = readFileSync(join(root, FONT_DIR, 'Fonts/MaterialCommunityIcons.ttf'));
const glyphMap: Record<string, number> = JSON.parse(
  readFileSync(join(root, FONT_DIR, 'glyphmaps/MaterialCommunityIcons.json'), 'utf8')
);

describe('glyph outline reader', () => {
  it('starts the run glyph on the head of the runner, scaled to a 24 unit box', () => {
    expect(glyphPathData(font, glyphMap.run).startsWith('M13.5 5.484Q')).toBe(true);
  });

  it('closes every contour and keeps every coordinate inside the box', () => {
    const path = glyphPathData(font, glyphMap.dumbbell);
    expect(path.split('M').length - 1).toBe(path.split('Z').length - 1);
    for (const n of path.match(/-?\d+(\.\d+)?/g) ?? []) {
      expect(Number(n)).toBeGreaterThanOrEqual(-1);
      expect(Number(n)).toBeLessThanOrEqual(25);
    }
  });

  it('refuses a code point the font has no glyph for', () => {
    expect(() => glyphPathData(font, 0x10fffe)).toThrow('no glyph');
  });
});

describe('launcher shortcut glyphs', () => {
  it('writes one drawable per sport family, each with its own outline', () => {
    const drawables = shortcutDrawables();
    expect(drawables.size).toBe(7);
    const paths = new Set(
      [...drawables.values()].map((xml) => /pathData="([^"]+)"/.exec(xml)?.[1])
    );
    expect(paths.size).toBe(7);
  });
});
