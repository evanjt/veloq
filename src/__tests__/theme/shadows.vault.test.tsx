import { StyleSheet } from 'react-native';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { colors, darkColors } from '@/theme/colors';
import { raised, shadows } from '@/theme/shadows';
import { stroke } from '@/theme/stroke';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { stroke as strokeStroke } from '@/theme';

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

const SHADOW_KEYS = ['shadowColor', 'shadowOffset', 'shadowOpacity', 'shadowRadius', 'elevation'];

const FLOATING = ['elevated', 'modal', 'pill', 'mapOverlay', 'fab'] as const;

function drawsShadow(style: object): boolean {
  const s = style as Record<string, unknown>;
  return (
    (typeof s.shadowOpacity === 'number' && s.shadowOpacity > 0) ||
    (typeof s.elevation === 'number' && s.elevation > 0)
  );
}

const ROOT = join(__dirname, '../../..');

function lint(source: string, filename = 'src/elevationLintFixture.ts'): string {
  try {
    execFileSync(
      'npx',
      ['eslint', '--stdin', '--stdin-filename', filename, '--no-warn-ignored', '--format', 'json'],
      { input: source, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], cwd: ROOT }
    );
    return '';
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
}

afterAll(settleVariants);

describe('elevation', () => {
  afterAll(() => {
    jest.restoreAllMocks();
  });

  vaultDescribe('elevation', () => {
    /**
     * Scenario: a raised surface spreads a shadow preset in both themes, and on the
     * near-black dark ground the shadow does not read, so the surface sits flat.
     *
     * Expected behaviour: in dark a card swaps its shadow for a 1px card edge, and
     * anything that floats keeps its shadow and adds the same edge. Light keeps the
     * preset and a 1px edge that is transparent, so both themes lay out the same
     * size. The lint refuses a preset spread outside the theme, so the dark branch
     * cannot be left out again.
     */

    describe('raised', () => {
      it('gives a light card the card preset and a transparent 1px edge', () => {
        const style = raised('card', false);
        expect(style).toMatchObject(shadows.card);
        expect(style).toMatchObject({ borderWidth: stroke.one, borderColor: 'rgba(0, 0, 0, 0)' });
      });

      it('gives a dark card no shadow and a 1px card edge', () => {
        const style = raised('card', true);
        expect(drawsShadow(style)).toBe(false);
        for (const key of SHADOW_KEYS) {
          const value = (style as Record<string, unknown>)[key];
          if (value !== undefined)
            expect([0, 'transparent']).toContain(typeof value === 'object' ? 0 : value);
        }
        expect(style).toMatchObject({ borderWidth: stroke.one, borderColor: darkColors.cardEdge });
      });

      it.each(FLOATING)('gives a light %s its preset and a transparent 1px edge', (level) => {
        const style = raised(level, false);
        expect(style).toMatchObject(shadows[level]);
        expect(style).toMatchObject({ borderWidth: stroke.one, borderColor: 'rgba(0, 0, 0, 0)' });
      });

      it.each(['card', ...FLOATING] as const)(
        'gives a %s the same edge width in both themes, so a theme changes colour and never size',
        (level) => {
          expect(raised(level, true).borderWidth).toBe(stroke.one);
          expect(raised(level, false).borderWidth).toBe(raised(level, true).borderWidth);
        }
      );

      it.each(FLOATING)('gives a dark %s its shadow and the card edge', (level) => {
        const style = raised(level, true);
        expect(style).toMatchObject(shadows[level]);
        expect(drawsShadow(style)).toBe(true);
        expect(style).toMatchObject({ borderWidth: stroke.one, borderColor: darkColors.cardEdge });
      });

      it('keeps the iOS opacity boost on the presets it hands out', () => {
        // Elevation 2 at the default 1.5 boost: (0.03 + 2 * 0.02) * 1.5.
        expect(raised('card', false).shadowOpacity).toBeCloseTo(0.105);
        // Elevation 1 at its own 2x boost: (0.03 + 1 * 0.02) * 2.
        expect(raised('pill', true).shadowOpacity).toBeCloseTo(0.1);
      });

      it('reads the dark edge from the card-edge role, which holds 3:1, not the row divider', () => {
        expect(darkColors.cardEdge).toBeDefined();
        expect(darkColors.cardEdge).not.toBe(darkColors.border);
        expect(colors.cardEdge).toBe(colors.border);
      });

      it('hands out one object per level and theme, so a style array does not churn', () => {
        expect(raised('card', true)).toBe(raised('card', true));
        expect(raised('pill', true)).toBe(raised('pill', true));
      });
    });

    describe('the raised-surface lint', () => {
      it('refuses a shadow preset spread outside the theme', () => {
        const source =
          "import { shadows } from '@/theme';\nexport const s = { menu: { ...shadows.elevated } };\n";
        expect(lint(source)).toContain('Shadow preset');
      });

      it('refuses one placed in a style array', () => {
        const source = "import { shadows } from '@/theme';\nexport const s = [{}, shadows.card];\n";
        expect(lint(source)).toContain('Shadow preset');
      });

      it('accepts raised and the explicit none', () => {
        const source =
          "import { raised, shadows } from '@/theme';\nexport const s = [raised('card', true), shadows.none];\n";
        expect(lint(source)).not.toContain('Shadow preset');
      });
    });
  });
});

vaultDescribe('stroke', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
  });

  /**
   * Scenario: border and rule widths were written as 1, 1.5, 2, 3, a doubled
   * hairline and a dozen local constants, so two edges of one kind drew at two
   * weights.
   *
   * Expected behaviour: the stroke token holds the four widths and no others,
   * the hairline being the platform's own value rather than a fixed fraction.
   */

  describe('the stroke token', () => {
    it('holds the platform hairline and the three whole widths', () => {
      expect(strokeStroke).toEqual({
        hairline: StyleSheet.hairlineWidth,
        one: 1,
        two: 2,
        three: 3,
      });
    });

    it('draws the hairline thinner than the one-point edge', () => {
      expect(strokeStroke.hairline).toBeGreaterThan(0);
      expect(strokeStroke.hairline).toBeLessThanOrEqual(strokeStroke.one);
    });
  });
});
