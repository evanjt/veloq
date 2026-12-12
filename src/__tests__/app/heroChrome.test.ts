/**
 * Scenario: a hero header floats the back control and the header actions over a map, over the
 * strength diagrams, or over nothing. Glyphs that match the ground under them are an invisible
 * navigation control.
 *
 * Expected behaviour: one function answers the tint, the control ground, the bar and whether the
 * title is drawn, and the tint reads at 3:1 on whatever sits directly under the glyph.
 */

import { heroChrome } from '@/shared/app/screenHeaders';
import { colors, darkColors } from '@/theme';

import { contrastRatio } from '../__shared__/contrast';

const NON_TEXT_CONTRAST = 3;

describe('heroChrome', () => {
  for (const isDark of [false, true]) {
    const palette = isDark ? darkColors : colors;
    const theme = isDark ? 'dark' : 'light';

    it(`puts the ${theme} text ink on a raised chip over a map`, () => {
      const chrome = heroChrome({ ground: 'map', scrolledPastHero: false, isDark });
      expect(chrome.controlGround).toBe(palette.surfaceRaised);
      expect(chrome.headerBackgroundColor).toBe('transparent');
      expect(contrastRatio(chrome.tint, chrome.controlGround as string)).toBeGreaterThanOrEqual(
        NON_TEXT_CONTRAST
      );
      expect(chrome.titleDrawn).toBe(false);
    });

    it(`reads the ${theme} text ink on the diagrams' own ground, with no chip`, () => {
      const chrome = heroChrome({ ground: 'diagrams', scrolledPastHero: false, isDark });
      expect(chrome.controlGround).toBeNull();
      expect(chrome.headerBackgroundColor).toBe('transparent');
      expect(contrastRatio(chrome.tint, palette.surfaceRaised)).toBeGreaterThanOrEqual(
        NON_TEXT_CONTRAST
      );
      expect(chrome.titleDrawn).toBe(false);
    });

    it(`takes the opaque ${theme} bar past the hero and with no hero`, () => {
      for (const chrome of [
        heroChrome({ ground: 'map', scrolledPastHero: true, isDark }),
        heroChrome({ ground: 'diagrams', scrolledPastHero: true, isDark }),
        heroChrome({ ground: 'none', scrolledPastHero: false, isDark }),
      ]) {
        expect(chrome.headerBackgroundColor).toBe(palette.surface);
        expect(chrome.controlGround).toBeNull();
        expect(chrome.titleDrawn).toBe(true);
        expect(contrastRatio(chrome.tint, palette.surface)).toBeGreaterThanOrEqual(
          NON_TEXT_CONTRAST
        );
      }
    });
  }

  it('sets a status bar style that reads on the theme', () => {
    expect(
      heroChrome({ ground: 'map', scrolledPastHero: false, isDark: false }).statusBarStyle
    ).toBe('dark');
    expect(
      heroChrome({ ground: 'map', scrolledPastHero: false, isDark: true }).statusBarStyle
    ).toBe('light');
  });
});
