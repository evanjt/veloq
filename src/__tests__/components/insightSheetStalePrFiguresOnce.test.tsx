/**
 * Scenario: a stale record whose eFTP was 238 W on the PR's day and is 252 W
 * now. The sheet's hero leads with 252 W, and the header, the summary and the
 * body beneath it each restated that figure.
 *
 * Expected behaviour: the sheet prints the current value once, in its hero,
 * above the methodology fold. The header carries the title only, and the
 * summary states the record without the current value. The card keeps its own
 * subtitle.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';
import type { StalePrOpportunity } from 'veloqrs';

import { initialiseI18n, i18n } from '@/i18n';
import type { TFunc } from '@/features/insights/types';
import { InsightDetailSheet } from '@/features/insights/components/InsightDetailSheet';
import { generateStalePRInsights } from '@/features/insights/generators/stalePr';
import type { Insight } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/native/useSectionDetail', () => ({
  useSectionDetail: () => ({ section: null }),
}));

const t = i18n.t.bind(i18n) as unknown as TFunc;
const DAY = 86_400;

function staleRecord(): Insight {
  const [card] = generateStalePRInsights(
    [
      {
        sectionId: 'quarry',
        sectionName: 'Quarry Climb',
        bestTimeSecs: 372,
        daysSinceLast: 40,
        traversalCount: 6,
        fitnessMetric: 'power',
        currentValue: 252,
        previousValue: 238,
        gainPercent: 6,
        unit: 'W',
        sportType: 'Ride',
        bestActivityId: 'quarry-2',
        recentEfforts: [
          { value: 390, date: DAY, activityId: 'quarry-1' },
          { value: 372, date: DAY * 2, activityId: 'quarry-2' },
          { value: 380, date: DAY * 3, activityId: 'quarry-3' },
        ],
      } as StalePrOpportunity,
    ],
    t,
    0
  );
  return card;
}

describe('the stale PR sheet', () => {
  beforeAll(() => initialiseI18n('en-GB'));

  vaultIt('prints the current value once, in the hero, above the methodology fold', async () => {
    const insight = staleRecord();
    await render(<InsightDetailSheet insight={insight} onClose={() => undefined} />);

    expect(screen.getByTestId('insight-hero')).toBeTruthy();
    expect(screen.getAllByText(/252/)).toHaveLength(1);
  });

  vaultIt('draws the header with the title only', async () => {
    const insight = staleRecord();
    await render(<InsightDetailSheet insight={insight} onClose={() => undefined} />);

    expect(screen.getByText(insight.title)).toBeTruthy();
    expect(screen.queryByText(insight.subtitle as string)).toBeNull();
  });

  vaultIt('keeps the record and its gain in the summary without the current value', async () => {
    const insight = staleRecord();
    const summary = insight.supportingData?.stalePrSections?.[0]?.summary ?? '';

    expect(summary).toContain('238 W');
    expect(summary).toContain('+6%');
    expect(summary).not.toContain('252');
  });
});
