/**
 * Scenario: the map tool bar draws its hint in a muted, warning or error text
 * tone on the raised surface, in the light and the dark theme.
 *
 * Expected behaviour: each tone clears the 4.5:1 text bar on that surface.
 */

import { themePalette } from '@/theme';

const AA_TEXT = 4.5;

function luminance(hex: string): number {
  const linear = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe.each([false, true])('the map tool bar hint tones, dark %s', (isDark) => {
  const palette = themePalette(isDark);

  it.each(['textSecondary', 'warningText', 'errorText'] as const)(
    'clears AA on the raised surface for %s',
    (tone) => {
      expect(contrastRatio(palette[tone], palette.surfaceRaised)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  );
});
