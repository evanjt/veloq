import { resolvedLocale } from '../i18n/resolvedLocale';
import React from 'react';
import { Alert, StyleSheet } from 'react-native';
import { render, fireEvent } from '@testing-library/react-native';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { ElevationBackfillStatus } from '@/features/settings/components/ElevationBackfillStatus';
import type { ElevationBackfillState } from '@/features/routes/hooks/useElevationBackfill';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { colors, darkColors } from '@/theme/colors';
import { raised, shadows } from '@/theme/shadows';
import { stroke } from '@/theme/stroke';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { stroke as strokeStroke } from '@/theme';

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/stores/RouteSettingsStore', [
    () => ({
      useRouteSettings: (select: (state: { settings: { enabled: boolean } }) => boolean) =>
        select({ settings: mockRouteMatching }),
    }),
    () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        elevation: {
          pauseElevationBackfill: () => mockPauseElevationBackfill(),
          resumeElevationBackfill: () => mockResumeElevationBackfill(),
        },
      }),
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app/explainer', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/explainer', [
    () => ({
      openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
    }),
    () => jest.requireActual('@/shared/app/explainer'),
  ])
);

jest.mock('@/features/routes/hooks/useElevationBackfill', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useElevationBackfill', [
    () => ({
      useElevationBackfill: () => mockUseElevationBackfill(),
    }),
    () => jest.requireActual('@/features/routes/hooks/useElevationBackfill'),
  ])
);

const enAU = resolvedLocale('en-AU');

const mockRouteMatching = { enabled: true };

const mockPauseElevationBackfill = jest.fn();

const mockResumeElevationBackfill = jest.fn();

const mockOpenExplainer = jest.fn();

const mockUseElevationBackfill = jest.fn();

function partialRun(failed: number): ElevationBackfillState {
  return {
    phase: 'partial',
    completed: 10,
    total: 10 + failed,
    failed,
    remaining: null,
    isRunning: false,
    isPaused: false,
  };
}

function atRest(remaining: number | null): ElevationBackfillState {
  return {
    phase: 'idle',
    completed: 0,
    total: 0,
    failed: 0,
    remaining,
    isRunning: false,
    isPaused: false,
  };
}

async function statusText(): Promise<string> {
  const tree = await render(<ElevationBackfillStatus />);
  return tree.getByTestId('elevation-backfill-status').props.children as string;
}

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
  beforeAll(() => {
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/shared/app', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/explainer', 0);
    useVariant('@/features/routes/hooks/useElevationBackfill', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('ElevationBackfillStatus', () => {
    beforeAll(() => {
      useVariant('@/features/routes/stores/RouteSettingsStore', 0);
      useVariant('@/shared/app', 0);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app/explainer', 0);
      useVariant('@/features/routes/hooks/useElevationBackfill', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * The retry line names how many activity tracks failed, so it has to agree with
     * that count. It runs against the real catalogue rather than a stubbed `t`,
     * which is what proves the sentence comes from i18n and not from the component.
     */

    it('reports a switched off download as stopped even when an earlier pass was fetching', async () => {
      await initialiseI18n('en-AU');
      mockRouteMatching.enabled = false;
      mockUseElevationBackfill.mockReturnValue({ ...partialRun(0), phase: 'fetching' });
      try {
        const tree = await render(<ElevationBackfillStatus />);
        expect(tree.getByTestId('elevation-backfill-status').props.children).toBe(
          enAU.settings.elevationBackfillSwitchedOff
        );
        expect(tree.queryByText(enAU.settings.elevationBackfillRunning)).toBeNull();
      } finally {
        mockRouteMatching.enabled = true;
      }
    });

    describe('ElevationBackfillStatus retry line', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
      });

      vaultIt('reads as a singular when one track failed', async () => {
        mockUseElevationBackfill.mockReturnValue(partialRun(1));
        expect(await statusText()).toBe(
          "1 activity track couldn't be updated. It'll get another go later."
        );
      });

      vaultIt('reads as a plural when more than one track failed', async () => {
        mockUseElevationBackfill.mockReturnValue(partialRun(4));
        expect(await statusText()).toBe(
          "4 activity tracks couldn't be updated. They'll get another go later."
        );
      });

      vaultIt('drops the count entirely when nothing failed', async () => {
        mockUseElevationBackfill.mockReturnValue(partialRun(0));
        expect(await statusText()).toBe(
          "Some activity tracks still need elevation. They'll get another go later."
        );
      });

      vaultIt('pluralises in every locale, never leaving a raw placeholder', async () => {
        mockUseElevationBackfill.mockReturnValue(partialRun(1));
        for (const locale of ['fr', 'de-DE', 'ja', 'pl', 'zh-Hans'] as const) {
          await changeLanguage(locale);
          const text = await statusText();
          expect(text).not.toContain('{{');
          expect(text).toContain('1');
        }
      });
    });

    /**
     * Scenario: the backfill starts on its own, and until it finishes the improved
     * detector is held behind it.
     * Expected behaviour: the status line says what is waiting on the download, and
     * a Why control explains what needs the elevation. Both read from i18n.
     */

    describe('ElevationBackfillStatus explanation', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
        mockOpenExplainer.mockClear();
      });

      vaultIt('says what waits on the download while it runs', async () => {
        mockUseElevationBackfill.mockReturnValue({
          phase: 'fetching',
          completed: 3,
          total: 10,
          failed: 0,
          isRunning: true,
        });
        const tree = await render(<ElevationBackfillStatus />);

        expect(tree.getByTestId('elevation-backfill-explainer').props.children).toBe(
          'Improved section detection runs once every track has elevation.'
        );
      });

      vaultIt(
        'still says it when the run stopped part way, since the wait is not over',
        async () => {
          mockUseElevationBackfill.mockReturnValue(partialRun(2));
          const tree = await render(<ElevationBackfillStatus />);

          expect(tree.queryByTestId('elevation-backfill-explainer')).not.toBeNull();
        }
      );

      vaultIt('drops the line once every track has elevation', async () => {
        mockUseElevationBackfill.mockReturnValue({
          phase: 'complete',
          completed: 10,
          total: 10,
          failed: 0,
          isRunning: false,
        });
        const tree = await render(<ElevationBackfillStatus />);

        expect(tree.queryByTestId('elevation-backfill-explainer')).toBeNull();
        expect(tree.queryByTestId('elevation-backfill-why')).not.toBeNull();
      });

      vaultIt('shows nothing at all while the phase is idle', async () => {
        mockUseElevationBackfill.mockReturnValue({
          phase: 'idle',
          completed: 0,
          total: 0,
          failed: 0,
          isRunning: false,
        });
        const tree = await render(<ElevationBackfillStatus />);

        expect(tree.queryByTestId('elevation-backfill-why')).toBeNull();
        expect(tree.queryByTestId('elevation-backfill-explainer')).toBeNull();
      });

      vaultIt('opens the Why explanation in the explainer sheet from the control', async () => {
        mockUseElevationBackfill.mockReturnValue(partialRun(0));
        const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        const tree = await render(<ElevationBackfillStatus />);

        expect(mockOpenExplainer).not.toHaveBeenCalled();
        await fireEvent.press(tree.getByTestId('elevation-backfill-why'));

        expect(alertSpy).not.toHaveBeenCalled();
        expect(mockOpenExplainer).toHaveBeenCalledTimes(1);
        const [{ title, body }] = mockOpenExplainer.mock.calls[0];
        expect(title).toBe(enAU.settings.elevationBackfillWhyTitle);
        expect(body).toBe(
          'Improved section detection and lift detection need elevation that older versions never downloaded. Veloq downloads it once for your activities, then detects sections again.'
        );
        alertSpy.mockRestore();
      });

      vaultIt('translates the explanation rather than falling back to English', async () => {
        mockUseElevationBackfill.mockReturnValue(partialRun(0));
        for (const locale of ['fr', 'de-DE', 'ja', 'pl', 'zh-Hans'] as const) {
          await changeLanguage(locale);
          const tree = await render(<ElevationBackfillStatus />);
          await fireEvent.press(tree.getByTestId('elevation-backfill-why'));

          const explainer = tree.getByTestId('elevation-backfill-explainer').props
            .children as string;
          const body = mockOpenExplainer.mock.calls.at(-1)[0].body as string;
          expect(explainer).not.toContain('Improved section detection');
          expect(body).not.toContain('Improved section detection');
          expect(explainer.trim().length).toBeGreaterThan(0);
          expect(body.trim().length).toBeGreaterThan(0);
        }
      });
    });

    /**
     * The phase is `idle` on every launch that has not run a pass, so a line
     * reading the phase alone is blank whatever the library still owes.
     */

    describe('ElevationBackfillStatus at rest', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
      });

      vaultIt('names what is still outstanding', async () => {
        mockUseElevationBackfill.mockReturnValue(atRest(12));
        expect(await statusText()).toBe('12 activity tracks still need elevation.');
      });

      vaultIt('reads as a singular for one track', async () => {
        mockUseElevationBackfill.mockReturnValue(atRest(1));
        expect(await statusText()).toBe('1 activity track still needs elevation.');
      });

      vaultIt('says nothing when nothing is outstanding', async () => {
        mockUseElevationBackfill.mockReturnValue(atRest(0));
        const tree = await render(<ElevationBackfillStatus />);
        expect(tree.queryByTestId('elevation-backfill-status')).toBeNull();
      });

      it('says nothing rather than zero when the engine could not answer', async () => {
        mockUseElevationBackfill.mockReturnValue(atRest(null));
        const tree = await render(<ElevationBackfillStatus />);
        expect(tree.queryByTestId('elevation-backfill-status')).toBeNull();
      });

      vaultIt('leaves a live pass reporting its own progress', async () => {
        mockUseElevationBackfill.mockReturnValue({
          phase: 'fetching',
          completed: 3,
          total: 20,
          failed: 0,
          remaining: null,
          isRunning: true,
        });
        const tree = await render(<ElevationBackfillStatus />);
        expect(tree.getByText('3 of 20 activities')).toBeTruthy();
      });
    });

    /**
     * Scenario: the athlete wants the download to stop. The pause ends the run in
     * flight and the line says plainly that it resumes when the app is reopened,
     * and where the switch is for turning detection off altogether.
     */

    describe('ElevationBackfillStatus pause', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
        mockPauseElevationBackfill.mockReset();
        mockResumeElevationBackfill.mockReset();
      });

      function running(): ElevationBackfillState {
        return {
          phase: 'fetching',
          completed: 3,
          total: 10,
          failed: 0,
          remaining: null,
          isRunning: true,
          isPaused: false,
        };
      }

      function paused(): ElevationBackfillState {
        return {
          phase: 'paused',
          completed: 3,
          total: 10,
          failed: 0,
          remaining: 7,
          isRunning: false,
          isPaused: true,
        };
      }

      it('offers a pause while the download runs, and it reaches the engine', async () => {
        mockUseElevationBackfill.mockReturnValue(running());
        const tree = await render(<ElevationBackfillStatus />);

        await fireEvent.press(tree.getByTestId('elevation-backfill-pause'));

        expect(mockPauseElevationBackfill).toHaveBeenCalledTimes(1);
      });

      vaultIt(
        'offers a pause at rest with work outstanding, since the next pass is armed',
        async () => {
          mockUseElevationBackfill.mockReturnValue(atRest(12));
          const tree = await render(<ElevationBackfillStatus />);

          expect(tree.queryByTestId('elevation-backfill-pause')).not.toBeNull();
        }
      );

      vaultIt('says the download is paused and names the switch needed to continue', async () => {
        mockUseElevationBackfill.mockReturnValue(paused());
        const tree = await render(<ElevationBackfillStatus />);

        const text = tree.getByTestId('elevation-backfill-status').props.children as string;
        expect(text).toContain('paused');
        // Read the label rather than repeating it: the sentence points at that row,
        // so a rename of either has to move both or this fails.
        expect(text).toContain(enAU.settings.routeMatching);
        expect(tree.queryByTestId('elevation-backfill-pause')).toBeNull();
      });

      /**
       * The pause was process-local with only a force-quit to clear it, and
       * detection is held behind this queue, so a paused install had no way back.
       */
      it('offers a resume once paused, and it reaches the engine', async () => {
        mockUseElevationBackfill.mockReturnValue(paused());
        const tree = await render(<ElevationBackfillStatus />);

        await fireEvent.press(tree.getByTestId('elevation-backfill-resume'));

        expect(mockResumeElevationBackfill).toHaveBeenCalledTimes(1);
        expect(mockPauseElevationBackfill).not.toHaveBeenCalled();
      });

      vaultIt('offers a resume even where the phase has moved off paused', async () => {
        mockUseElevationBackfill.mockReturnValue({ ...atRest(12), isPaused: true });
        const tree = await render(<ElevationBackfillStatus />);

        expect(tree.queryByTestId('elevation-backfill-resume')).not.toBeNull();
        expect(tree.queryByTestId('elevation-backfill-pause')).toBeNull();
      });

      vaultIt('offers no resume while nothing is paused', async () => {
        mockUseElevationBackfill.mockReturnValue(running());
        const tree = await render(<ElevationBackfillStatus />);

        expect(tree.queryByTestId('elevation-backfill-resume')).toBeNull();
      });

      vaultIt('offers no pause once every track has elevation', async () => {
        mockUseElevationBackfill.mockReturnValue({
          phase: 'complete',
          completed: 10,
          total: 10,
          failed: 0,
          remaining: 0,
          isRunning: false,
          isPaused: false,
        });
        const tree = await render(<ElevationBackfillStatus />);

        expect(tree.queryByTestId('elevation-backfill-pause')).toBeNull();
      });

      vaultIt('reads the paused line in every locale without a raw placeholder', async () => {
        mockUseElevationBackfill.mockReturnValue(paused());
        for (const locale of ['fr', 'de-DE', 'ja', 'pl', 'zh-Hans'] as const) {
          await changeLanguage(locale);
          const text = await statusText();
          expect(text).not.toContain('{{');
          expect(text.length).toBeGreaterThan(0);
        }
      });
    });

    /**
     * The pause used to answer whether a pass had been running, which is not the
     * question anyone asked: the screen wants to know it is paused, and the phase
     * says that. No caller ever read the answer.
     */

    describe('the pause call', () => {
      vaultIt('answers nothing, because the phase is what says it is paused', () => {
        const { pauseElevationBackfill } =
          require('../../../modules/veloqrs/src/delegates/elevation') as typeof import('../../../modules/veloqrs/src/delegates/elevation');
        const host = {
          ready: true,
          timed: <T,>(_name: string, fn: () => T) => fn(),
        };

        expect(pauseElevationBackfill(host as never)).toBeUndefined();
      });
    });
  });

  vaultDescribe('elevation', () => {
    beforeAll(() => {
      useVariant('@/features/routes/stores/RouteSettingsStore', 1);
      useVariant('@/shared/app', 1);
      useVariant('veloqrs', 1);
      useVariant('@/shared/app/explainer', 1);
      useVariant('@/features/routes/hooks/useElevationBackfill', 1);
    });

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
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@/shared/app', 1);
    useVariant('veloqrs', 1);
    useVariant('@/shared/app/explainer', 1);
    useVariant('@/features/routes/hooks/useElevationBackfill', 1);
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
