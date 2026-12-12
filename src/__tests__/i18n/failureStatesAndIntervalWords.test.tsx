import React from 'react';
import { Text, StyleSheet, View } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import { ComponentErrorBoundary } from '@/shared/ui/ComponentErrorBoundary';
import { StartupErrorBanner } from '@/shared/ui/StartupErrorBanner';
import { intervalTypeLabel } from '@/features/activity/lib/intervalTypeLabel';
import { formatPrGap } from '@/shared/format/format';
import { recordBoundaryCrash } from '@/shared/debug/boundaryCrash';
import { FfiIntervalKind } from 'veloqrs';
import { Text as TextErrorFallbackContrast } from 'react-native-paper';
import { darkColors } from '@/theme';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub'),
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/debug/boundaryCrash', () => ({ recordBoundaryCrash: jest.fn() }));

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => {
      const { colors } = jest.requireActual('@/theme');
      return { useTheme: () => ({ isDark: false, colors }) };
    },
    () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
  ])
);

jest.mock('@/shared/app/useTheme', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/useTheme', [
    () => {
      const { colors } = jest.requireActual('@/theme');
      return { useTheme: () => ({ isDark: false, colors }) };
    },
    () => jest.requireActual('@/shared/app/useTheme'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({ t: (key: string) => key }),
      }),
    ],
    1
  )
);

function Broken(): React.ReactElement {
  throw new Error('render failed');
}

function textOf(node: unknown): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  const { children } = node as { children?: unknown[] };
  return (children ?? []).flatMap(textOf);
}

const RESTART = /restart|neu ?start|starte .* neu|redémarr/i;

let consoleError: jest.SpyInstance;

let mockIsDark = false;

function Crash(): React.ReactElement {
  throw new Error('render failed');
}

function fallbackColours(): { ground: string; text: string[] } {
  const fallback = screen
    .UNSAFE_getAllByType(View)
    .find((view) => StyleSheet.flatten(view.props.style)?.borderWidth === 1);
  const ground = StyleSheet.flatten(fallback?.props.style)?.backgroundColor as string;
  const text = screen
    .UNSAFE_getAllByType(TextErrorFallbackContrast)
    .map((node) => StyleSheet.flatten(node.props.style)?.color as string)
    .filter(Boolean);
  return { ground, text };
}

afterAll(settleVariants);

describe('failureStatesAndIntervalWords', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('react-i18next', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a part of a screen fails to render, a launch initialiser rejects,
   * or a workout's intervals and a route PR are drawn, for an athlete reading
   * the app in German or French.
   *
   * Expected behaviour: every word on those surfaces comes from the athlete's
   * locale, the crash log keeps a stable English name, and no failure tells the
   * athlete to restart the app: each one offers a retry instead.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    consoleError.mockRestore();
    await changeLanguage('en-GB');
  });

  describe('a part of a screen that could not render', () => {
    vaultIt('names the part in German and offers a retry rather than a restart', async () => {
      await changeLanguage('de-DE');
      const tree = await render(
        <ComponentErrorBoundary part="map3d" debugName="3D Map">
          <Broken />
        </ComponentErrorBoundary>
      );

      const shown = textOf(tree.toJSON()).join(' ');
      expect(shown).toContain(i18n.t('errorState.part.map3d'));
      expect(i18n.t('errorState.part.map3d')).not.toBe('errorState.part.map3d');
      expect(shown).not.toContain('3D Map');
      expect(shown).not.toMatch(RESTART);
      expect(tree.getByText(i18n.t('common.retry'))).toBeTruthy();
    });

    it('keeps the English name for the crash log', async () => {
      await changeLanguage('de-DE');
      await render(
        <ComponentErrorBoundary part="map" debugName="Map">
          <Broken />
        </ComponentErrorBoundary>
      );

      expect(recordBoundaryCrash).toHaveBeenCalledWith(
        expect.any(Error),
        expect.anything(),
        expect.objectContaining({ screen: 'Map' })
      );
    });

    it('draws the part again when the athlete retries', async () => {
      let fail = true;
      function Flaky(): React.ReactElement {
        if (fail) throw new Error('render failed');
        return <Text>drawn</Text>;
      }
      const tree = await render(
        <ComponentErrorBoundary part="map" debugName="Map">
          <Flaky />
        </ComponentErrorBoundary>
      );

      fail = false;
      await fireEvent.press(tree.getByText(i18n.t('common.retry')));
      expect(tree.getByText('drawn')).toBeTruthy();
    });
  });

  describe('the launch banner', () => {
    it('offers a retry that re-runs what failed, and never says to restart', async () => {
      const onRetry = jest.fn();
      const tree = await render(
        <StartupErrorBanner areas={['maps']} onRetry={onRetry} onDismiss={() => {}} />
      );

      expect(textOf(tree.toJSON()).join(' ')).not.toMatch(RESTART);
      await fireEvent.press(tree.getByText(i18n.t('common.retry')));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });

  describe('interval type words', () => {
    vaultIt('reads a warm up in the athlete language, not the raw type', async () => {
      await changeLanguage('de-DE');
      const shown = intervalTypeLabel({
        kind: FfiIntervalKind.Warmup,
        zone: null,
        zoneColoured: false,
      });

      expect(shown).toBe(i18n.t('intervalTypes.warmup.short'));
      expect(shown).not.toBe('WARMUP');
      expect(shown).not.toBe('intervalTypes.warmup.short');
    });

    vaultIt('gives a screen reader the long form', async () => {
      await changeLanguage('de-DE');
      const spoken = intervalTypeLabel(
        { kind: FfiIntervalKind.Recovery, zone: null, zoneColoured: false },
        'long'
      );

      expect(spoken).toBe(i18n.t('intervalTypes.recovery.long'));
      expect(spoken).not.toBe('Rec');
    });

    vaultIt('calls a type it does not know other, rather than showing the raw type', async () => {
      const shown = intervalTypeLabel({
        kind: FfiIntervalKind.Other,
        zone: null,
        zoneColoured: false,
      });

      expect(shown).toBe(i18n.t('intervalTypes.other.short'));
    });
  });

  describe('the route PR badge', () => {
    vaultIt('reads the record in the French abbreviation and the gap in French units', async () => {
      await changeLanguage('fr');

      expect(i18n.t('activity.prBadge')).toBe('RP');
      expect(formatPrGap(12)).toBe(`+${i18n.t('units.secondsValue', { value: 12 })}`);
      expect(formatPrGap(72)).toBe('+1:12');
    });
  });
});

vaultDescribe('errorFallbackContrast', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('react-i18next', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('error fallback colours', () => {
    beforeEach(() => {
      mockIsDark = true;
      jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      jest.restoreAllMocks();
      mockIsDark = false;
    });

    it.each([
      ['component', undefined],
      ['chart', 'chart' as const],
    ])('draws the %s fallback on a dark ground under dark text', async (_name, part) => {
      await render(
        <ComponentErrorBoundary {...(part ? { part } : {})}>
          <Crash />
        </ComponentErrorBoundary>
      );
      const { ground, text } = fallbackColours();

      expect(ground).toBe(darkColors.surface);
      expect(text).toContain(darkColors.textSecondary);
    });
  });
});
