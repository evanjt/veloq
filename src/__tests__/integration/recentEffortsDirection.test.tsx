/**
 * Scenario: an out-and-back section with forward climbs at 9:10, 9:30 and
 * 9:45 and one reverse descent at 5:40 ridden last. The sheet marked the
 * descent PR and gave every climb a delta against it.
 *
 * Expected behaviour: a record is marked PR only when the engine judges it
 * one in its own direction, and an effort's delta is against the best of its
 * own direction.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { RecentEffortsList } from '@/features/insights/components/content/RecentEffortsList';
import type { DirectionBests } from '@/features/insights/lib/directionBests';
import type { SectionPerformanceRecord } from '@/features/routes/hooks/useSectionPerformances';
import { navigateTo } from '@/shared/app/navigation';
import { Row } from '@/shared/ui/Row';
import { Badge } from '@/shared/ui/Badge';
import { ValueRow } from '@/shared/ui/ValueRow';
import { layout } from '@/theme';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

function record(
  id: string,
  day: number,
  bestTime: number,
  direction: 'same' | 'reverse' = 'same'
): SectionPerformanceRecord {
  return {
    activityId: id,
    activityName: id,
    activityDate: new Date(Date.UTC(2026, 5, day)),
    laps: [],
    lapCount: 1,
    bestTime,
    bestPace: 1000 / bestTime,
    bestForwardTime: direction === 'same' ? bestTime : null,
    bestReverseTime: direction === 'reverse' ? bestTime : null,
    direction,
  } as unknown as SectionPerformanceRecord;
}

const climbBest = record('c1', 1, 550);
const records = [
  climbBest,
  record('c2', 2, 570),
  record('c3', 3, 585),
  record('descent', 4, 340, 'reverse'),
];

describe('the recent efforts list', () => {
  it('leaves a lone reverse descent unmarked and measures each climb within its direction', async () => {
    const bests: DirectionBests = {
      forward: climbBest,
      reverse: records[3],
      forwardIsPr: true,
      reverseIsPr: false,
    };
    const { queryAllByText, getByText } = await render(
      <RecentEffortsList records={records} bests={bests} />
    );

    expect(queryAllByText('sections.legendPr')).toHaveLength(1);
    getByText('+0:20');
    getByText('+0:35');
    expect(queryAllByText(/^\+3:/)).toHaveLength(0);
  });

  it('marks both directions when each holds a record, and a descent has no delta of its own', async () => {
    const slower = record('descent2', 5, 400, 'reverse');
    const bests: DirectionBests = {
      forward: climbBest,
      reverse: records[3],
      forwardIsPr: true,
      reverseIsPr: true,
    };
    const { queryAllByText, getByText } = await render(
      <RecentEffortsList records={[...records, slower]} bests={bests} />
    );

    expect(queryAllByText('sections.legendPr')).toHaveLength(2);
    getByText('+1:00');
  });

  it('splits an out-and-back into a forward effort and a reverse effort, each with its own verdict', async () => {
    const outAndBack = {
      ...record('x', 6, 450, 'same'),
      bestForwardTime: 450,
      bestReverseTime: 400,
    } as SectionPerformanceRecord;
    const forwardBest = record('f', 1, 430);
    const reverseBest = {
      ...record('x', 6, 400, 'reverse'),
      bestForwardTime: 450,
      bestReverseTime: 400,
    } as SectionPerformanceRecord;
    const bests: DirectionBests = {
      forward: forwardBest,
      reverse: reverseBest,
      forwardIsPr: true,
      reverseIsPr: true,
    };
    const { queryAllByText, getByText } = await render(
      <RecentEffortsList records={[forwardBest, outAndBack]} bests={bests} />
    );

    getByText('6:40');
    getByText('7:30');
    getByText('+0:20');
    expect(queryAllByText('sections.legendPr')).toHaveLength(2);
  });

  it('shows no cross-direction delta for a record whose first-direction lap has no time', async () => {
    const reverseOnly = record('r', 7, 400, 'reverse');
    const bests: DirectionBests = {
      forward: climbBest,
      reverse: null,
      forwardIsPr: true,
      reverseIsPr: false,
    };
    const { queryAllByText, getByText } = await render(
      <RecentEffortsList records={[climbBest, reverseOnly]} bests={bests} />
    );

    getByText('6:40');
    expect(queryAllByText(/^\+/)).toHaveLength(0);
  });

  it('draws each effort as a navigating row one tap target tall that opens its activity', async () => {
    const bests: DirectionBests = {
      forward: climbBest,
      reverse: records[3],
      forwardIsPr: true,
      reverseIsPr: false,
    };
    const tree = await render(<RecentEffortsList records={records} bests={bests} />);

    const rows = tree.UNSAFE_getAllByType(Row);
    expect(rows).toHaveLength(records.length);
    expect(rows.map((row) => row.props.behaviour)).toEqual(records.map(() => 'navigate'));
    for (const target of tree.getAllByRole('button')) {
      const style = StyleSheet.flatten(target.props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(layout.minTapTarget);
    }

    await fireEvent.press(tree.getAllByRole('button')[0]);
    expect(navigateTo).toHaveBeenCalledWith('/activity/descent');
  });

  it('draws every effort through ValueRow, naming the activity it opens', async () => {
    const bests: DirectionBests = {
      forward: climbBest,
      reverse: records[3],
      forwardIsPr: true,
      reverseIsPr: false,
    };
    const tree = await render(<RecentEffortsList records={records} bests={bests} />);

    const rows = tree.UNSAFE_getAllByType(ValueRow);
    expect(rows).toHaveLength(records.length);
    expect(rows.map((row) => row.props.activity?.id).sort()).toEqual(
      records.map((r) => r.activityId).sort()
    );
  });
  it('shines the record badge only when the engine says the record is recent', async () => {
    const bests: DirectionBests = {
      forward: climbBest,
      reverse: records[3],
      forwardIsPr: true,
      reverseIsPr: false,
      forwardIsRecent: true,
    };
    const shining = await render(<RecentEffortsList records={records} bests={bests} />);
    expect(shining.UNSAFE_getAllByType(Badge).map((b) => b.props.shine)).toEqual([true]);
    shining.unmount();

    const older = await render(
      <RecentEffortsList records={records} bests={{ ...bests, forwardIsRecent: false }} />
    );
    expect(older.UNSAFE_getAllByType(Badge).map((b) => b.props.shine)).toEqual([false]);
  });
});
