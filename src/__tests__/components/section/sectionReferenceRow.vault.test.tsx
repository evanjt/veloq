/**
 * Scenario: the calendar card marks the reference attempt on its month row.
 *
 * Expected behaviour: the row says so in text and the card draws no star button, because
 * the selected attempt's card is where a reference is set.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { initialiseI18n } from '@/i18n';
import {
  SectionStatsCards,
  type CalendarSummary,
} from '@/features/routes/components/section/SectionStatsCards';

const best = (id: string, time: number) => ({
  count: 1,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const summary: CalendarSummary = {
  years: [
    {
      year: 2026,
      traversalCount: 2,
      activityCount: 2,
      forward: best('ref', 600),
      months: [
        { month: 6, traversalCount: 1, activityCount: 1, forward: best('ref', 600) },
        { month: 5, traversalCount: 1, activityCount: 1, forward: best('other', 640) },
      ],
    },
  ],
  forwardPr: best('ref', 600),
  sectionDistance: 2000,
};

function renderCards() {
  const screen = render(
    <SectionStatsCards
      calendarSummary={summary}
      isDark={false}
      basis="speed"
      referenceActivityId="ref"
    />
  );
  fireEvent.press(screen.getByLabelText('Year 2026'));
  return screen;
}

describe('the calendar card reference row', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  it('names the reference attempt in text on its row only', async () => {
    const { getAllByText } = await renderCards();

    expect(getAllByText('Reference')).toHaveLength(1);
  });

  it('draws no reference button, the selected attempt owns setting one', async () => {
    const { queryAllByTestId, queryByText } = await renderCards();

    expect(queryAllByTestId('calendar-reference-button')).toHaveLength(0);
    expect(queryByText('Use as reference')).toBeNull();
  });

  it('keeps each month time from shrinking below its own width', async () => {
    const { getAllByTestId } = await renderCards();

    const times = getAllByTestId('calendar-month-time');
    expect(times).toHaveLength(2);
    for (const time of times) {
      const style = StyleSheet.flatten(time.props.style);
      expect(style.flexShrink).toBe(0);
      expect(style.flexBasis ?? 'auto').toBe('auto');
    }
  });
});
