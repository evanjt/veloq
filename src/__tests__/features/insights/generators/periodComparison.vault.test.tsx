/**
 * Scenario: 400 TSS this week against 320 last week drew a positive icon on
 * the card and a green '+25%' and green bar on the sheet, and a deload week of
 * 250 drew a negative icon and an amber '-22%'. The polarity table rules load
 * out of judgement: `weekTss` is `none`, while time is `higher`.
 *
 * Expected behaviour: a load move draws the neutral rung on the card and the
 * sheet, either way, and a fall in training time draws the negative rung from
 * the verdict ladder rather than amber.
 */

import React from 'react';
import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { PeriodComparisonContent } from '@/features/insights/components/content/PeriodComparisonContent';
import type { PeriodComparison, PeriodStats } from '@/features/insights/types';
import type { TrendDirection, TrendVerdict } from '@/shared/format/trend';
import type { Insight } from '@/types';
import { verdictColor } from '@/theme';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const t = (key: string) => key;

function week(count: number, totalTss: number, totalDuration: number): PeriodStats {
  return { count, totalTss, totalDuration, totalDistance: 0 };
}

function weekOverWeekCards(comparison: PeriodComparison): Insight[] {
  return generatePeriodComparisonInsights(
    week(5, comparison.current, comparison.current),
    week(5, comparison.previous, comparison.previous),
    null,
    undefined,
    comparison,
    null,
    0,
    t
  );
}

function againstChronicCards(comparison: PeriodComparison): Insight[] {
  return generatePeriodComparisonInsights(
    week(0, 0, 0),
    week(4, comparison.current, comparison.current),
    week(12, comparison.previous * 4, comparison.previous * 4),
    undefined,
    null,
    comparison,
    0,
    t
  );
}

function weekOverWeek(comparison: PeriodComparison) {
  const [insight] = weekOverWeekCards(comparison);
  if (!insight) throw new Error('no card');
  return insight;
}

function againstChronic(comparison: PeriodComparison) {
  const [insight] = againstChronicCards(comparison);
  if (!insight) throw new Error('no card');
  return insight;
}

/** The colour the sheet draws the change in. */
async function changeColour(insight: ReturnType<typeof weekOverWeek>): Promise<string> {
  const change = String(insight.supportingData?.comparisonData?.change.value);
  const { getByText } = await render(<PeriodComparisonContent insight={insight} />);
  return StyleSheet.flatten(getByText(change).props.style).color as string;
}

const LOAD_RISE: PeriodComparison = {
  metric: 'tss',
  current: 400,
  previous: 320,
  ratio: 0.25,
  comparedStart: 0,
  direction: 'up',
  verdict: 'moved',
};
const LOAD_FALL: PeriodComparison = {
  metric: 'tss',
  current: 250,
  previous: 320,
  ratio: -0.22,
  comparedStart: 0,
  direction: 'down',
  verdict: 'moved',
};
const HOURS = 3600;
const TIME_FALL: PeriodComparison = {
  metric: 'duration',
  current: 6 * HOURS,
  previous: 8 * HOURS,
  ratio: -0.25,
  comparedStart: 0,
  direction: 'down',
  verdict: 'declined',
};
const TIME_RISE: PeriodComparison = {
  metric: 'duration',
  current: 8 * HOURS,
  previous: 6 * HOURS,
  ratio: 1 / 3,
  comparedStart: 0,
  direction: 'up',
  verdict: 'improved',
};

describe('the period comparison verdict', () => {
  it.each([
    ['a load rise', LOAD_RISE],
    ['a load fall', LOAD_FALL],
  ])('draws %s on the neutral rung, card and sheet', async (_name, comparison) => {
    const insight = weekOverWeek(comparison);

    expect(insight.iconTone).toBe('neutral');
    expect(await changeColour(insight)).toBe(verdictColor('neutral', false));
  });

  it('keeps the bare direction of a load move as its glyph', () => {
    expect(weekOverWeek(LOAD_RISE).icon).toBe('trending-up');
    expect(weekOverWeek(LOAD_FALL).icon).toBe('trending-down');
  });

  it('draws a fall in training time on the negative rung, not amber', async () => {
    const insight = weekOverWeek(TIME_FALL);

    expect(insight.iconTone).toBe('negative');
    expect(await changeColour(insight)).toBe(verdictColor('negative', false));
  });

  it('draws a rise in training time on the positive rung', async () => {
    const insight = weekOverWeek(TIME_RISE);

    expect(insight.iconTone).toBe('positive');
    expect(await changeColour(insight)).toBe(verdictColor('positive', false));
  });

  it('judges a week against the chronic average by the same table', async () => {
    const load = againstChronic({ ...LOAD_FALL, ratio: -0.28 });
    const time = againstChronic({ ...TIME_FALL, ratio: -0.28 });

    expect(load.iconTone).toBe('neutral');
    expect(await changeColour(load)).toBe(verdictColor('neutral', false));
    expect(time.iconTone).toBe('negative');
    expect(await changeColour(time)).toBe(verdictColor('negative', false));
  });
});

describe('the volume change threshold', () => {
  /**
   * Scenario: a week moved 14.6 percent, then exactly 15 percent, then 15.1
   * percent, against the week before and against the chronic average.
   *
   * Expected behaviour: both cards show at 15 percent or more and hide below
   * it, for a rise and a fall alike. The threshold is judged on the unrounded
   * ratio, so 14.6 percent does not show as 15 percent on one card alone.
   */
  it.each([
    ['a 14.6 percent rise', 0.146, false],
    ['a 15 percent rise', 0.15, true],
    ['a 15.1 percent rise', 0.151, true],
    ['a 14.6 percent fall', -0.146, false],
    ['a 15 percent fall', -0.15, true],
    ['a 15.1 percent fall', -0.151, true],
  ])('shows or hides %s the same on both cards', (_name, ratio, shown) => {
    const weekCards = weekOverWeekCards({ ...LOAD_RISE, ratio });
    const chronicCards = againstChronicCards({ ...LOAD_FALL, ratio });

    expect(weekCards.length > 0).toBe(shown);
    expect(chronicCards.length > 0).toBe(shown);
  });
});

describe('the change chip on the sheet', () => {
  type Node = { type: { displayName?: string }; props: Record<string, unknown> };

  /** A sheet whose change is stated as given, with the engine's trend carried beside it. */
  function sheetWith(change: string, trend: { direction: TrendDirection; verdict: TrendVerdict }) {
    return {
      supportingData: {
        comparisonData: {
          current: { label: 'This week', value: 6 },
          previous: { label: 'Last week', value: 8 },
          change: { label: 'Change', value: change },
        },
        trend,
      },
    } as unknown as Insight;
  }

  /** The glyphs the sheet draws, and the colour its change text is drawn in. */
  async function drawnChange(insight: Insight, change: string) {
    const { UNSAFE_root, getByText } = await render(<PeriodComparisonContent insight={insight} />);
    const glyphs = (UNSAFE_root.findAll(() => true) as unknown as Node[])
      .filter((n) => n.type.displayName === 'MaterialCommunityIcons')
      .map((n) => n.props.name);
    return {
      glyphs,
      colour: StyleSheet.flatten(getByText(change).props.style).color as string,
    };
  }

  it.each([
    // A lower-is-better metric, a pace or a time, that fell: the bare direction is down,
    // and the improvement is up.
    [
      'a falling pace that improved',
      { direction: 'down', verdict: 'improved' },
      'trending-up',
      'positive',
    ],
    // A higher-is-better metric, power, that rose: the direction and the verdict agree.
    [
      'a rising power that improved',
      { direction: 'up', verdict: 'improved' },
      'trending-up',
      'positive',
    ],
    [
      'a rising pace that declined',
      { direction: 'up', verdict: 'declined' },
      'trending-down',
      'negative',
    ],
    ['a move with no verdict', { direction: 'up', verdict: 'moved' }, 'trending-up', 'neutral'],
    ['no move', { direction: 'flat', verdict: 'flat' }, 'minus', 'neutral'],
  ] as const)('draws %s with the verdict glyph on its rung', async (_name, trend, glyph, rung) => {
    const change = '-12%';
    const { glyphs, colour } = await drawnChange(sheetWith(change, trend), change);

    expect(glyphs).toEqual([glyph]);
    expect(colour).toBe(verdictColor(rung, false));
  });
});
