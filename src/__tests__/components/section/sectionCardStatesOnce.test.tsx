/**
 * Scenario: a section ridden over one year, 12 traversals, best 6:30.
 *
 * Expected behaviour: the calendar's year row adds nothing the card's Peek already says
 * when that year holds every attempt the Peek counts, so no traversal count and no best repeat
 * there. A lone year counting other laps than the Peek, or two years, keep their own figures. The legend does not name the direction
 * the switch names, and no row says how many activities a year held.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import {
  SectionStatsCards,
  type CalendarSummary,
} from '@/features/routes/components/section/SectionStatsCards';
import { ScatterLegend } from '@/features/routes/components/section/ScatterLegend';

const best = (id: string, time: number) => ({
  count: 12,
  bestTime: time,
  bestPace: 4.5,
  bestActivityId: id,
  bestActivityName: id,
});

const oneYear: CalendarSummary = {
  years: [
    { year: 2026, traversalCount: 12, activityCount: 12, forward: best('a', 390), months: [] },
  ],
  forwardPr: best('a', 390),
  sectionDistance: 2000,
};

const twoYears: CalendarSummary = {
  ...oneYear,
  years: [
    ...oneYear.years,
    { year: 2025, traversalCount: 5, activityCount: 5, forward: best('b', 400), months: [] },
  ],
};

function cards(calendar: CalendarSummary, rangeCount: number | undefined = 12) {
  return render(
    <SectionStatsCards
      calendarSummary={calendar}
      isDark={false}
      basis="time"
      rangeCount={rangeCount}
    />
  );
}

describe('the calendar year rows', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  it('state no count and no best for the one year that is the whole range', async () => {
    const { toJSON, getByText } = await cards(oneYear);
    const out = JSON.stringify(toJSON());

    expect(getByText('2026')).toBeTruthy();
    expect(out).not.toContain('12 traversals');
    expect(out).not.toContain('6:30');
  });

  it("keep a lone year's count and best when the Peek counts other attempts", async () => {
    const { toJSON } = await cards(oneYear, 25);
    const out = JSON.stringify(toJSON());

    expect(out).toContain('12 traversals');
    expect(out).toContain('6:30');
  });

  it('keep each year its own count and best when there are several', async () => {
    const { toJSON } = await cards(twoYears);
    const out = JSON.stringify(toJSON());

    expect(out).toContain('12 traversals');
    expect(out).toContain('5 traversals');
    expect(out).toContain('6:30');
    expect(out).not.toMatch(/activit(y|ies)\b/);
  });
});

describe('the scatter legend', () => {
  it('leaves the direction to the switch', async () => {
    const { queryByTestId } = await render(
      <ScatterLegend isDark={false} direction="forward" showRecord showThisActivity />
    );

    expect(queryByTestId('scatter-legend-direction')).toBeNull();
  });
});
