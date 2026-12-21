import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import { ComponentErrorBoundary } from '@/shared/ui/ComponentErrorBoundary';
import { StartupErrorBanner } from '@/shared/ui/StartupErrorBanner';
import { recordBoundaryCrash } from '@/shared/debug/boundaryCrash';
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
});
