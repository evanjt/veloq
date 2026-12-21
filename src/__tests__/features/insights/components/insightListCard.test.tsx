/**
 * Scenario: the Insights list draws every insight as one row of one height: its
 * sentence at one type size, at most two lines, and a small trend at the row's end only for the types
 * whose shape answers the card's question faster than its number. The full
 * history, labelled, is in the sheet the row opens.
 *
 * Expected behaviour: every card holds one text, the sentence, capped to one
 * line, and no title, caption, figure or full-width graphic. Its one icon is the
 * category's, in its tone's colour, and a record draws the trophy. HRV, the fitness
 * estimates, a section's record timeline, a single route and the weekly-load
 * cards draw the trend; every other type draws none. The trend marks the point
 * or week the claim is about in the category colour, draws a timeline of times
 * faster up and a running week in outline, and has no press target of its own:
 * the whole row opens the sheet.
 */

import { StyleSheet } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';

import { InsightListCard } from '@/features/insights/components/InsightListCard';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generateSectionTrendInsights } from '@/features/insights/generators/sectionTrend';
import type { Insight, SectionTrendData, TFunc } from '@/features/insights/types';
import { navigateTo } from '@/shared/app/navigation';
import { layout } from '@/theme';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
let mockIsDark = false;
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: mockIsDark }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

const NOW = Date.UTC(2026, 8, 20);
const DAY = 86_400;
const t: TFunc = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);

function trendSection(
  sectionId: string,
  relevance: number,
  improvementChange: number | undefined
): SectionTrendData {
  return {
    sectionId,
    sectionName: `Lane ${sectionId}`,
    trend: improvementChange == null ? 0 : Math.sign(improvementChange),
    medianRecentSecs: 300,
    bestTimeSecs: 280,
    traversalCount: 6,
    sportType: 'Ride',
    daysSinceLast: 2,
    ranking: {
      relevance,
      recency: 0.5,
      improvement: 0.5,
      anomaly: 0,
      engagement: 0.5,
      improvementChange,
    },
  };
}

/** Three sections handed over out of order: one faster, one slower, one never compared. */
function sectionTrendCard(): Insight {
  const [card] = generateSectionTrendInsights(
    [
      trendSection('quarry', 0.3, undefined),
      trendSection('ford', 0.6, -0.05),
      trendSection('mill', 0.9, 0.12),
    ],
    new Set(),
    NOW,
    t,
    { faster: 1, slower: 1 }
  );
  if (!card) throw new Error('no section trend card');
  return card;
}

function hrvCard(): Insight {
  const start = NOW / 1000 - 12 * DAY;
  const readings = [48, 50, 49, 51, 52, 50, 53, 54, 52, 55, 56, 57];
  const [card] = generateHrvTrendInsight(
    {
      label: 'trendingUp',
      avg: 52,
      latest: 57,
      dataPoints: readings.length,
      windowSplit: start + 8 * DAY,
      sparkline: readings.map((value, i) => ({ value, date: start + (i + 1) * DAY })),
    },
    NOW,
    t
  );
  if (!card) throw new Error('no HRV card');
  return card;
}

beforeEach(() => {
  jest.mocked(navigateTo).mockClear();
  mockIsDark = false;
});

describe('the insight row', () => {
  it('is a navigating shared row, so the chevron is the shared one', async () => {
    const onPress = jest.fn();
    const insight = hrvCard();
    const tree = await render(<InsightListCard insight={insight} onPress={onPress} />);

    expect(
      within(tree.getByTestId(`insight-card-${insight.id}`)).getByTestId('row-chevron', {
        includeHiddenElements: true,
      })
    ).toBeTruthy();
    await fireEvent.press(tree.getByTestId(`insight-card-${insight.id}`));
    expect(onPress).toHaveBeenCalledWith(insight);
  });

  it('is at least one tap target tall, so the whole row is a target a thumb can hit', async () => {
    const tree = await render(<InsightListCard insight={hrvCard()} onPress={jest.fn()} />);

    const height = StyleSheet.flatten(tree.getByTestId('insight-row').props.style).minHeight;
    expect(height).toBeGreaterThanOrEqual(44);
    expect(height).toBeGreaterThanOrEqual(layout.minTapTarget);
  });

  it('opens the sheet from the sentence and pushes nothing', async () => {
    const insight = sectionTrendCard();
    const onPress = jest.fn();
    const tree = await render(<InsightListCard insight={insight} onPress={onPress} />);

    await fireEvent.press(tree.getByText(insight.line));

    expect(onPress).toHaveBeenCalledWith(insight);
    expect(navigateTo).not.toHaveBeenCalled();
  });
});

describe('the section trend summary history', () => {
  it('carries one signed bar per compared section', () => {
    const insight = sectionTrendCard();
    const history = insight.supportingData?.history;
    const rows = insight.supportingData?.sections?.map((row) => row.sectionId);

    expect(rows).toEqual(['mill', 'quarry', 'ford']);
    expect(history).toEqual({
      kind: 'changes',
      bars: [
        { key: 'mill', value: 0.12 },
        { key: 'ford', value: -0.05 },
      ],
    });
  });

  it('carries no history when no section was compared', () => {
    const [card] = generateSectionTrendInsights(
      [trendSection('quarry', 0.3, undefined)],
      new Set(),
      NOW,
      t,
      { faster: 0, slower: 0 }
    );

    expect(card?.supportingData?.history).toBeUndefined();
  });
});
