import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import type { Insight } from '@/features/insights/types';
import type { ActivityInterval } from '@/types';
import { FfiIntervalKind } from 'veloqrs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { typography } from '@/theme/typography';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { StyleSheet, type TextStyle } from 'react-native';
import { Txt } from '@/shared/ui/Txt';
import { TextScaleOverride } from '@/shared/ui/TextScaleOverride';
import { typography as typographyTextScaleOverride } from '@/theme';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub'),
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => jest.requireActual('@/shared/app'),
  ])
);

const NUMERIC_ROLES = [
  'statsHero',
  'heroNumber',
  'headlineNumber',
  'statsValueLarge',
  'statsValue',
  'metricValue',
  'tableValue',
] as const;

const SHIPPED_WEIGHTS = ['400', '600', '700'];

type Scale = Record<string, TextStyle>;

function scaleOn(os: 'ios' | 'android'): Scale {
  let scale: Scale = {};
  jest.isolateModules(() => {
    const { Platform } = require('react-native') as typeof import('react-native');
    const select = jest
      .spyOn(Platform, 'select')
      .mockImplementation(((spec: Record<string, unknown>) =>
        os in spec ? spec[os] : spec.default) as typeof Platform.select);
    scale = require('@/theme/typography').typography;
    select.mockRestore();
  });
  return scale;
}

function flatStyle(node: { props: { style?: unknown } }): TextStyle {
  return Object.assign({}, ...([node.props.style].flat(Infinity).filter(Boolean) as TextStyle[]));
}

const ROOT = join(__dirname, '../../..');

type Spec = [fontSize: number, lineHeight: number, fontWeight: string, letterSpacing?: number];

const GUIDE: Record<string, Spec> = {
  screenTitle: [28, 34, '700', -0.5],
  sectionTitle: [22, 28, '700', -0.3],
  cardTitle: [16, 22, '600', -0.2],
  body: [16, 22, '400'],
  bodyBold: [16, 22, '600'],
  bodyMedium: [15, 21, '400'],
  bodySmall: [14, 20, '400'],
  bodySmallBold: [14, 20, '600'],
  bodyCompact: [13, 18, '400'],
  bodyCompactBold: [13, 18, '600'],
  heroNumber: [48, 56, '700', -1],
  statsHero: [44, 50, '700', -0.5],
  headlineNumber: [32, 38, '700', -0.6],
  statsValueLarge: [24, 30, '700', -0.4],
  statsValue: [20, 26, '700', -0.3],
  metricValue: [16, 22, '700'],
  tableValue: [14, 20, '400'],
  pillValue: [14, 18, '700'],
  sectionHeader: [12, 16, '600', 0.3],
  caption: [12, 16, '400'],
  captionBold: [12, 16, '600'],
  label: [11, 14, '600', 0.4],
  badge: [11, 14, '600'],
  tabLabel: [11, 14, '400'],
  tabLabelSelected: [11, 14, '700'],
  micro: [10, 12, '400', 0.2],
  code: [13, 20, '400'],
};

const drawn = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);

type Typography = typeof import('@/theme/typography');

type ModuleLookup = (name: string) => unknown;

function loadWith(lookup: ModuleLookup): Typography {
  let loaded: Typography | undefined;
  jest.isolateModules(() => {
    const core = require('expo-modules-core') as { requireOptionalNativeModule: ModuleLookup };
    const lookupSpy = jest.spyOn(core, 'requireOptionalNativeModule').mockImplementation(lookup);
    loaded = require('@/theme/typography');
    lookupSpy.mockRestore();
  });
  return loaded!;
}

const scaleWith = (lookup: ModuleLookup): Record<string, TextStyle> => loadWith(lookup).typography;

const reporting =
  (boldText: boolean): ModuleLookup =>
  (name) =>
    name === 'VeloqAccessibility' ? { boldText: () => boldText } : null;

afterAll(settleVariants);

vaultDescribe('typeScaleFaces', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  describe('typeScaleFaces', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/app', 0);
    });

    /**
     * Scenario: a numeric role draws proportional figures, so a column of lap
     * times or a live readout shifts as its digits change; a role, a Paper control
     * or a header title draws the platform's sans while the rest of the screen
     * draws the app's face; or a style asks for a weight the embedded face does not
     * ship, so each platform synthesises or substitutes a different one.
     * Expected behaviour: every role but `code` names Manrope on both platforms at
     * 400, 600 or 700, every numeric role carries tabular figures, the only
     * monospaced face is the `code` role, which asks each platform for its system
     * mono, Paper's typescale and the navigator's title fonts name the same face at
     * those weights, and the formula box and the intervals table draw through the
     * roles.
     */

    /** The scale as it is built on `os`, with `Platform.select` answering for it. */

    describe('the type scale', () => {
      it.each(NUMERIC_ROLES)('draws %s with tabular figures', (role) => {
        const { typography } = require('@/theme/typography');
        expect(typography[role].fontVariant).toContain('tabular-nums');
      });

      it.each(['ios', 'android'] as const)('draws every role but code in Manrope on %s', (os) => {
        const families = Object.entries(scaleOn(os))
          .filter(([role]) => role !== 'code')
          .map(([role, style]) => [role, style.fontFamily]);
        expect(families.length).toBeGreaterThan(0);
        for (const [role, family] of families) expect([role, family]).toEqual([role, 'Manrope']);
      });

      it.each(['ios', 'android'] as const)('asks only for a weight the face ships on %s', (os) => {
        for (const [role, style] of Object.entries(scaleOn(os))) {
          expect([role, SHIPPED_WEIGHTS.includes(String(style.fontWeight))]).toEqual([role, true]);
        }
      });

      it.each(['ios', 'android'] as const)(
        'keeps the monospaced face to the code role on %s',
        (os) => {
          const scale = scaleOn(os);
          const mono = os === 'ios' ? 'ui-monospace' : 'monospace';
          expect(scale.code.fontFamily).toBe(mono);
          expect(scale.code.lineHeight).toEqual(expect.any(Number));
          const others = Object.entries(scale)
            .filter(([role, style]) => role !== 'code' && style.fontFamily === mono)
            .map(([role]) => role);
          expect(others).toEqual([]);
        }
      );
    });

    describe('the face beyond the scale', () => {
      it('maps any requested weight to the nearest the face ships', () => {
        const { faceWeight } = require('@/theme/typography');
        const cases: [unknown, string][] = [
          [undefined, '400'],
          ['normal', '400'],
          ['100', '400'],
          ['400', '400'],
          ['500', '600'],
          ['600', '600'],
          ['650', '700'],
          ['bold', '700'],
          ['800', '700'],
          [900, '700'],
        ];
        expect(cases.map(([weight]) => [weight, faceWeight(weight)])).toEqual(cases);
      });

      it.each(['lightTheme', 'darkTheme'] as const)(
        'gives every Paper variant in %s the face at a shipped weight',
        (name) => {
          const theme = require('@/theme')[name] as { fonts: Record<string, TextStyle> };
          const variants = Object.entries(theme.fonts);
          expect(variants.map(([variant]) => variant)).toEqual(
            expect.arrayContaining(['default', 'bodyLarge', 'labelLarge', 'titleMedium'])
          );
          for (const [variant, style] of variants) {
            expect([variant, style.fontFamily]).toEqual([variant, 'Manrope']);
            if (variant !== 'default') {
              expect([variant, SHIPPED_WEIGHTS.includes(String(style.fontWeight))]).toEqual([
                variant,
                true,
              ]);
            }
          }
          expect(theme.fonts.labelLarge.fontWeight).toBe('600');
        }
      );

      it.each(['light', 'dark'] as const)(
        'gives the navigator the face for header titles in %s',
        (scheme) => {
          const { navigationTheme } = require('@/theme/navigationTheme');
          const fonts = navigationTheme(scheme).fonts as Record<string, TextStyle>;
          expect(Object.keys(fonts).sort()).toEqual(['bold', 'heavy', 'medium', 'regular']);
          expect(fonts).toEqual({
            regular: { fontFamily: 'Manrope', fontWeight: '400' },
            medium: { fontFamily: 'Manrope', fontWeight: '600' },
            bold: { fontFamily: 'Manrope', fontWeight: '700' },
            heavy: { fontFamily: 'Manrope', fontWeight: '700' },
          });
        }
      );
    });

    describe('surfaces drawing through the scale', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      it('draws the method formula in the code role', async () => {
        const { typography } = require('@/theme/typography');
        const { MethodologySection } = require('@/features/insights/components/MethodologySection');
        const insight = {
          id: 'formula-probe',
          methodology: { description: 'Probe', formula: 'k = a / b' },
        } as unknown as Insight;
        await render(<MethodologySection insight={insight} />);
        await fireEvent.press(screen.getByTestId('methodology-toggle'));
        const style = flatStyle(screen.getByText('k = a / b'));
        expect(style.fontFamily).toBe(typography.code.fontFamily);
        expect(style.lineHeight).toBe(typography.code.lineHeight);
      });

      it('draws every intervals table cell with tabular figures', async () => {
        const { IntervalsTable } = require('@/features/activity/components/IntervalsTable');
        const interval = {
          id: 1,
          kind: FfiIntervalKind.Work,
          startIndex: 0,
          endIndex: 100,
          distance: 1200,
          movingTime: 181,
          averageSpeed: 6.7,
          averageHeartrate: 151,
          averageWatts: 248,
          zone: 4,
        } as ActivityInterval;
        await render(
          <IntervalsTable intervals={[interval]} activityType="Ride" isMetric isDark={false} />
        );
        for (const text of ['1', '248']) {
          const cell = screen.getAllByText(new RegExp(`^${text}`))[0];
          expect(flatStyle(cell).fontVariant).toContain('tabular-nums');
        }
      });
    });
  });

  describe('typeScale', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/app', 1);
    });

    /**
     * Scenario: a raw font size in a stylesheet module bypasses the type scale.
     *
     * Expected behaviour: the lint that keeps a new literal off the scale actually fires.
     */

    describe('the font size lint', () => {
      // Through stdin, under a name the rule's `src/**` glob matches. A real file
      // written into `src/` is what a whole-tree gate in another worker then
      // catches half-there, and it fails on the ENOENT rather than on what it
      // measures.
      function lint(source: string): string {
        try {
          execFileSync(
            'npx',
            [
              'eslint',
              '--stdin',
              '--stdin-filename',
              'src/typeLintFixture.ts',
              '--no-warn-ignored',
              '--format',
              'json',
            ],
            {
              input: source,
              encoding: 'utf8',
              stdio: ['pipe', 'pipe', 'pipe'],
              cwd: ROOT,
            }
          );
          return '';
        } catch (error) {
          const e = error as { stdout?: string; stderr?: string };
          return `${e.stdout ?? ''}${e.stderr ?? ''}`;
        }
      }

      it('refuses a raw size in a plain stylesheet module', () => {
        expect(lint('export const s = { label: { fontSize: 12 } };\n')).toContain('Raw font size');
      });

      it('refuses one that is already on the scale, so the rule is the shape and not the value', () => {
        expect(lint('export const s = { title: { fontSize: 28 } };\n')).toContain('Raw font size');
      });

      it('accepts a token', () => {
        const source =
          "import { typography } from '@/theme';\nexport const s = { label: { fontSize: typography.caption.fontSize } };\n";
        expect(lint(source)).not.toContain('Raw font size');
      });
    });

    describe('the italic lint', () => {
      function lint(source: string): string {
        try {
          execFileSync(
            'npx',
            [
              'eslint',
              '--stdin',
              '--stdin-filename',
              'src/italicLintFixture.ts',
              '--no-warn-ignored',
              '--format',
              'json',
            ],
            { input: source, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], cwd: ROOT }
          );
          return '';
        } catch (error) {
          const e = error as { stdout?: string; stderr?: string };
          return `${e.stdout ?? ''}${e.stderr ?? ''}`;
        }
      }

      it('refuses an italic style', () => {
        expect(lint("export const s = { note: { fontStyle: 'italic' } };\n")).toContain('Italic');
      });

      it('refuses an italic picked by a condition', () => {
        const source =
          "export const f = (a: boolean) => ({ fontStyle: a ? 'italic' : 'normal' });\n";
        expect(lint(source)).toContain('Italic');
      });

      it('accepts the normal style', () => {
        expect(lint("export const s = { note: { fontStyle: 'normal' } };\n")).not.toContain(
          'Italic'
        );
      });
    });
  });

  describe('typeScaleStyles', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/app', 1);
    });

    /**
     * Scenario: the scale carries a weight of 500, which a static font file
     * resolves to 400 on one platform and 600 on the other, or it lacks a style
     * the style guide names, so a screen re-picks size and weight by hand.
     *
     * Expected behaviour: `typography` holds exactly the guide's styles, each
     * with the guide's size, line height, weight and letter spacing, and every
     * weight is 400, 600 or 700.
     */

    describe('the type scale', () => {
      it("holds exactly the guide's styles", () => {
        expect(Object.keys(typography).sort()).toEqual(Object.keys(GUIDE).sort());
      });

      it.each(Object.entries(GUIDE))('draws %s at the guide size and weight', (name, spec) => {
        const [fontSize, lineHeight, fontWeight, letterSpacing] = spec;
        const style = typography[name as keyof typeof typography] as Record<string, unknown>;

        expect(style).toMatchObject({ fontSize, lineHeight, fontWeight });
        expect(style.letterSpacing).toBe(letterSpacing);
      });

      it('carries no weight but 400, 600 and 700', () => {
        const weights = new Set(Object.values(typography).map((style) => style.fontWeight));

        expect([...weights].sort()).toEqual(['400', '600', '700']);
      });
    });
  });
});

describe('textScaleOverride', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the capture run draws an entry at a text scale of 1.3, and the type roles read no
   * override, so the pixels stay at the system size.
   * Expected behaviour: a `Txt` inside a text scale override draws its role's size and line
   * height times that scale and no longer grows again with the system font scale; outside one it
   * draws the role unchanged.
   */

  describe('text scale override', () => {
    it('draws a role at the override times its size and line height', () => {
      render(
        <TextScaleOverride scale={1.3}>
          <Txt testID="t" role="body">
            Sample
          </Txt>
        </TextScaleOverride>
      );
      const style = drawn('t');
      expect(style.fontSize).toBeCloseTo(typographyTextScaleOverride.body.fontSize * 1.3);
      expect(style.lineHeight).toBeCloseTo(typographyTextScaleOverride.body.lineHeight * 1.3);
      expect(screen.getByTestId('t').props.allowFontScaling).toBe(false);
    });

    it('leaves a role unchanged outside an override', () => {
      render(
        <Txt testID="t" role="body">
          Sample
        </Txt>
      );
      expect(drawn('t').fontSize).toBe(typographyTextScaleOverride.body.fontSize);
      expect(screen.getByTestId('t').props.allowFontScaling).not.toBe(false);
    });

    it('leaves a role unchanged at a scale of 1', () => {
      render(
        <TextScaleOverride scale={1}>
          <Txt testID="t" role="caption">
            Sample
          </Txt>
        </TextScaleOverride>
      );
      expect(drawn('t').fontSize).toBe(typographyTextScaleOverride.caption.fontSize);
    });
  });
});

vaultDescribe('boldText', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app', 1);
  });

  /**
   * Scenario: the athlete turns on Bold Text (iOS) or Bold text (Android), and
   * the platform bolds its own clock and headers while every line the app draws
   * in its embedded face stays at the weight it was given.
   * Expected behaviour: with the setting on, each requested weight draws one
   * shipped file heavier, 400 as 600 and 600 or 700 as 700, and the type scale
   * built at launch carries the stepped weights. With the setting off, or no
   * native module to ask, every weight draws as before.
   */

  /**
   * The type scale's module as it loads when the native module answers through
   * `lookup`. It is required here rather than imported, because a module already
   * in the registry ignores a mock set afterwards.
   */

  describe('faceWeight under the bold text setting', () => {
    const { faceWeight } = loadWith(() => null);

    it.each([
      ['400', '600'],
      ['normal', '600'],
      [undefined, '600'],
      ['500', '700'],
      ['600', '700'],
      ['700', '700'],
      ['bold', '700'],
      ['800', '700'],
    ] as const)('steps %s to %s when the setting is on', (weight, stepped) => {
      expect(faceWeight(weight, true)).toBe(stepped);
    });

    it.each([
      ['400', '400'],
      ['500', '600'],
      ['600', '600'],
      ['700', '700'],
    ] as const)('leaves %s at %s when the setting is off', (weight, drawn) => {
      expect(faceWeight(weight, false)).toBe(drawn);
    });
  });

  describe('the type scale read at launch', () => {
    it('steps every role when the platform reports bold text', () => {
      const scale = scaleWith(reporting(true));
      expect(scale.body.fontWeight).toBe('600');
      expect(scale.bodyBold.fontWeight).toBe('700');
      expect(scale.screenTitle.fontWeight).toBe('700');
    });

    it('keeps every role when the platform reports it off', () => {
      const scale = scaleWith(reporting(false));
      expect(scale.body.fontWeight).toBe('400');
      expect(scale.bodyBold.fontWeight).toBe('600');
      expect(scale.screenTitle.fontWeight).toBe('700');
    });

    it('keeps every role when there is no native module', () => {
      expect(scaleWith(() => null).body.fontWeight).toBe('400');
    });

    // Only the accessibility module's read throws: the module loader answers every other
    // module the type scale's imports ask for at load as absent.
    it('keeps every role when the native read throws', () => {
      const scale = scaleWith((name) => {
        if (name === 'VeloqAccessibility') throw new Error('native module unavailable');
        return null;
      });
      expect(scale.body.fontWeight).toBe('400');
      expect(scale.bodyBold.fontWeight).toBe('600');
    });
  });
});
