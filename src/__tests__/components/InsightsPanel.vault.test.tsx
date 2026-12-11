/**
 * Scenario: the Insights list with cards, with none yet, and after a failure.
 *
 * Expected behaviour: the list leads with the day's rows and then the cards, the
 * empty hint or the failure. It closes with no explanation card. The header's
 * information button names each kind of card instead.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { createInstance } from 'i18next';

import { aboutInsightsBody } from '@/features/insights/lib/aboutCopy';
import enGB from '@/i18n/locales/en-GB.json';

import { InsightsPanel } from '@/features/insights/components/InsightsPanel';
import type { Insight } from '@/types';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
}));
jest.mock('@/shared/app/sheetRequest', () => ({ useSheetOpener: () => jest.fn() }));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/features/routes', () => ({
  TodayRows: () =>
    require('react').createElement(require('react-native').Text, { testID: 'today-rows' }),
}));
jest.mock('@/features/insights/components/InsightDebugPanel', () => ({
  InsightDebugPanel: () => null,
}));
jest.mock('@/features/insights/components/InsightListCard', () => {
  const { Text } = require('react-native');
  return {
    InsightListCard: ({ insight }: { insight: { id: string } }) => <Text>{insight.id}</Text>,
  };
});

const insight = { id: 'card-one' } as unknown as Insight;

const LIST_IDS = [
  'today-rows',
  'insights-card-list',
  'insights-empty',
  'insights-failed',
  'insights-explanation',
];

/** Test IDs in the order the tree draws them. */
function testIdsInOrder(node: unknown): string[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(testIdsInOrder);
  const json = node as { props?: { testID?: string }; children?: unknown[] | null };
  return [...(json.props?.testID ? [json.props.testID] : []), ...testIdsInOrder(json.children)];
}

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
    const t = i18n.t as Parameters<typeof aboutInsightsBody>[0];

    const body = aboutInsightsBody(t, 'insights');

    expect(body).toMatch(/this week/i);
    expect(body).toMatch(/last week/i);
    expect(body).toMatch(/4-week average/);
  });
});
