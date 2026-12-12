import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { aboutInsights } from '@/features/insights/lib/aboutCopy';
import enGB from '@/i18n/locales/en-GB.json';
import { InsightsPanel } from '@/features/insights/components/InsightsPanel';
import type { Insight } from '@/types';
import type { ReactTestInstance } from 'react-test-renderer';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
    }),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('@/shared/app/sheetRequest', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/sheetRequest', [
    () => ({ useSheetOpener: () => jest.fn() }),
    () => jest.requireActual('@/shared/app/sheetRequest'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => require('@/__tests__/__shared__/i18nMock').fallbackOrKey(),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
  ])
);

jest.mock('@/features/routes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes', [
    () => ({
      TodayRows: () =>
        require('react').createElement(require('react-native').Text, { testID: 'today-rows' }),
    }),
    () => ({
      TodayRows: () => null,
    }),
    () => jest.requireActual('@/features/routes'),
  ])
);

jest.mock('@/features/insights/components/InsightDebugPanel', () => ({
  InsightDebugPanel: () => null,
}));

jest.mock('@/features/insights/components/InsightListCard', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/components/InsightListCard',
    [
      () => {
        const { Text } = require('react-native');
        return {
          InsightListCard: ({ insight }: { insight: { id: string } }) => <Text>{insight.id}</Text>,
        };
      },
      () => jest.requireActual('@/features/insights/components/InsightListCard'),
    ]
  )
);

jest.mock('@/features/insights/components/InsightDetailSheet', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/components/InsightDetailSheet',
    [
      () => jest.requireActual('@/features/insights/components/InsightDetailSheet'),
      () => ({
        InsightDetailSheet: () => null,
      }),
    ]
  )
);

jest.mock('@/features/routes/components/TodayRows', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/TodayRows',
    [
      () => jest.requireActual('@/features/routes/components/TodayRows'),
      () => ({
        TodayRows: () =>
          require('react').createElement(require('react-native').View, { testID: 'banner' }),
      }),
    ]
  )
);

jest.mock('@/shared/format/format', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/format/format',
    [
      () => jest.requireActual('@/shared/format/format'),
      () => ({
        ...jest.requireActual('@/shared/format/format'),
        formatRelativeDate: (d: string) => `formatted:${d}`,
      }),
    ],
    1
  )
);

const insight = { id: 'card-one' } as unknown as Insight;

const LIST_IDS = [
  'today-rows',
  'insights-card-list',
  'insights-empty',
  'insights-failed',
  'insights-explanation',
];

function testIdsInOrder(node: unknown): string[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(testIdsInOrder);
  const json = node as { props?: { testID?: string }; children?: unknown[] | null };
  return [...(json.props?.testID ? [json.props.testID] : []), ...testIdsInOrder(json.children)];
}

const hasTouchableAncestor = (node: ReactTestInstance): boolean => {
  for (let n: ReactTestInstance | null = node.parent; n; n = n.parent) {
    if (n.props && typeof n.props.onResponderGrant === 'function') return true;
  }
  return false;
};

afterAll(settleVariants);

vaultDescribe('InsightsPanel', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/sheetRequest', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/features/insights/components/InsightListCard', 0);
    useVariant('@/features/insights/components/InsightDetailSheet', 0);
    useVariant('@/features/routes/components/TodayRows', 0);
    useVariant('@/shared/format/format', 0);
  });

  describe('InsightsPanel', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('@/shared/app/sheetRequest', 0);
      useVariant('react-i18next', 0);
      useVariant('@/features/routes', 0);
      useVariant('@/features/insights/components/InsightListCard', 0);
      useVariant('@/features/insights/components/InsightDetailSheet', 0);
      useVariant('@/features/routes/components/TodayRows', 0);
    });

    /**
     * Scenario: the Insights list with cards, with none yet, and after a failure.
     *
     * Expected behaviour: the list leads with the day's rows and then the cards, the
     * empty hint or the failure. It closes with no explanation card. The header's
     * information button names each kind of card instead.
     */

    /** Test IDs in the order the tree draws them. */

    describe('the Insights list', () => {
      it.each([
        ['with cards', { insights: [insight] }, ['today-rows', 'insights-card-list']],
        ['with none yet', { insights: [] }, ['today-rows', 'insights-empty']],
        [
          'after a failure',
          { insights: [], failed: true, onRetry: jest.fn() },
          ['today-rows', 'insights-failed'],
        ],
      ])(
        'leads with the day and closes without an explanation card %s',
        async (_label, props, expected) => {
          render(<InsightsPanel {...props} />);

          const ids = testIdsInOrder(screen.toJSON()).filter((id) => LIST_IDS.includes(id));
          expect(ids).toEqual(expected);
        }
      );
    });

    describe('the explanation of the Insights list', () => {
      it('names each kind of card in the header information button', async () => {
        const i18n = createInstance();
        await i18n.init({ lng: 'en-GB', resources: { 'en-GB': { translation: enGB } } });
        const t = i18n.t as Parameters<typeof aboutInsights>[0];

        const body = JSON.stringify(aboutInsights(t, 'insights').rows);

        expect(body).toMatch(/this week/i);
        expect(body).toMatch(/last week/i);
        expect(body).toMatch(/4-week average/);
      });
    });
  });

  describe('InsightsPanelFallbackOrKey', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('@/shared/app/sheetRequest', 1);
      useVariant('react-i18next', 1);
      useVariant('@/features/routes', 1);
      useVariant('@/features/insights/components/InsightListCard', 1);
      useVariant('@/features/insights/components/InsightDetailSheet', 1);
      useVariant('@/features/routes/components/TodayRows', 0);
    });

    // Mock split: react-i18next answers the fallback or the key, so a written-in English default fails
    /**
     * Scenario: the insights panel has nothing to list yet.
     *
     * Expected behaviour: it draws the shared EmptyState under the `insights-empty`
     * id the flows read, with its copy from the locale files and no English
     * written into the component.
     */

    describe('the insights panel with no insights', () => {
      it('draws the shared empty state', () => {
        render(<InsightsPanel insights={[]} />);

        expect(screen.getByTestId('insights-empty-title')).toBeTruthy();
      });

      it('reads its copy from the locale files', () => {
        render(<InsightsPanel insights={[]} />);

        expect(screen.getByText('insights.noInsights')).toBeTruthy();
        expect(screen.getByText('insights.noInsightsHint')).toBeTruthy();
      });

      it('reads its failure line from the locale files', () => {
        render(<InsightsPanel insights={[]} failed onRetry={jest.fn()} />);

        expect(screen.getByText('insights.couldNotBuild')).toBeTruthy();
      });
    });
  });

  describe('insightsBannerPress', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('@/shared/app/sheetRequest', 1);
      useVariant('react-i18next', 2);
      useVariant('@/features/routes', 2);
      useVariant('@/features/insights/components/InsightListCard', 1);
      useVariant('@/features/insights/components/InsightDetailSheet', 1);
      useVariant('@/features/routes/components/TodayRows', 1);
    });

    /**
     * Scenario: the Today banner sat inside a Pressable whose only handler is a
     * development-only long press, so a release tap faded it and did nothing.
     *
     * Expected behaviour: outside development the banner has no touchable ancestor.
     */

    describe('the Today banner press target', () => {
      const original = (globalThis as unknown as { __DEV__: boolean }).__DEV__;
      afterEach(() => {
        (globalThis as unknown as { __DEV__: boolean }).__DEV__ = original;
      });

      it('is not touchable in a release build', async () => {
        (globalThis as unknown as { __DEV__: boolean }).__DEV__ = false;
        await render(<InsightsPanel insights={[]} />);
        expect(hasTouchableAncestor(screen.getByTestId('banner'))).toBe(false);
      });

      it('keeps the debug long press in development', async () => {
        (globalThis as unknown as { __DEV__: boolean }).__DEV__ = true;
        await render(<InsightsPanel insights={[]} />);
        expect(hasTouchableAncestor(screen.getByTestId('banner'))).toBe(true);
      });
    });
  });
});

describe('insightsStaleWellness', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/sheetRequest', 1);
    useVariant('react-i18next', 2);
    useVariant('@/features/routes', 1);
    useVariant('@/features/insights/components/InsightListCard', 1);
    useVariant('@/features/insights/components/InsightDetailSheet', 1);
    useVariant('@/features/routes/components/TodayRows', 0);
    useVariant('@/shared/format/format', 1);
  });

  /**
   * Scenario: a device whose wellness last synced weeks ago reads a
   * today-anchored window, finds nothing, and the HRV trend falls out of the
   * panel with nothing said.
   *
   * Expected behaviour: one quiet line names the last sync's date, from the
   * engine's `hrvWithheldSince`. Without that field the panel says nothing.
   */

  describe('the insights panel when the HRV trend was withheld', () => {
    it('dates the last wellness sync', async () => {
      await render(<InsightsPanel insights={[]} hrvWithheldSince="2026-08-08" />);

      expect(screen.getByTestId('insights-stale-wellness')).toBeTruthy();
      expect(screen.getByTestId('insights-stale-wellness')).toHaveTextContent(
        'insights.wellnessFromLastSync:{"date":"formatted:2026-08-08"}'
      );
    });

    it('shares one surface with the insight rows, divided by a hairline', async () => {
      useVariant('@/features/insights/components/InsightListCard', 0);
      await render(<InsightsPanel insights={[insight]} hrvWithheldSince="2026-08-08" />);
      useVariant('@/features/insights/components/InsightListCard', 1);

      const surface = screen.getByTestId('insights-surface');
      expect(within(surface).getByTestId('insights-stale-row')).toBeTruthy();
      expect(within(surface).getByTestId('insights-card-list')).toBeTruthy();
      expect(within(surface).getAllByTestId('row-divider').length).toBeGreaterThan(0);
    });

    vaultIt('says nothing when no date is given', async () => {
      await render(<InsightsPanel insights={[]} hrvWithheldSince={null} />);

      expect(screen.queryByTestId('insights-stale-wellness')).toBeNull();
    });

    vaultIt('says nothing when the prop is absent', async () => {
      await render(<InsightsPanel insights={[]} />);

      expect(screen.queryByTestId('insights-stale-wellness')).toBeNull();
    });
  });
});
