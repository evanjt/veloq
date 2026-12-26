/**
 * Scenario: the section card lists the shown direction's best efforts under the chart.
 *
 * Expected behaviour: one row per effort in the order the engine gave, the record row marked,
 * the selected effort pinned as a sixth row, a tap selecting by lap id, and a final row that
 * opens every effort.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import type { FfiSectionBestEffort, FfiSectionChartPoint } from 'veloqrs';

import { i18n, initialiseI18n } from '@/i18n';
import { SectionBestEfforts } from '@/features/routes/components/section/SectionBestEfforts';
import { bestEffortRows } from '@/features/routes/lib/sectionBestEfforts';
import { atUtcOffsetAsync } from '@/__tests__/__shared__/fixedOffsetDate';
import { formatShortDateWithYear } from '@/shared/format/format';
import { trophyMetal } from '@/theme';

jest.mock('@/shared/format/format', () => ({
  ...jest.requireActual('@/shared/format/format'),
  formatShortDateWithYear: jest.fn(),
}));

jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => true,
}));

beforeAll(async () => {
  await initialiseI18n('en-AU');
  await i18n.changeLanguage('en-AU');
});

const effort = (rank: number, overrides: Partial<FfiSectionBestEffort> = {}) =>
  ({
    rank,
    activityId: `a${rank}`,
    lapId: `l${rank}`,
    activityName: `Ride ${rank}`,
    activityDate: 1_700_000_000 + rank * 86_400,
    timeSecs: 100 + rank,
    speed: 10,
    avgHr: rank === 2 ? 151 : undefined,
    avgPower: undefined,
    isRecord: rank === 1,
    isRecentRecord: false,
    estimated: false,
    ...overrides,
  }) as unknown as FfiSectionBestEffort;

const point = (rank: number | undefined, direction = 'same') =>
  ({
    lapId: `l${rank}`,
    activityId: `a${rank}`,
    activityName: `Ride ${rank}`,
    activityDate: 1_700_000_000 + (rank ?? 0),
    speed: 9,
    sectionTime: 100 + (rank ?? 0),
    direction,
    isBest: false,
    isRecentBest: false,
    avgPower: 180,
    rank,
    estimated: false,
  }) as unknown as FfiSectionChartPoint;

const five = [1, 2, 3, 4, 5].map((rank) => effort(rank));
const sixth = {
  lapId: 'l6',
  activityId: 'a6',
  activityName: 'Ride 6',
  activityDate: 1_700_000_000,
  speed: 9,
  sectionTime: 130,
  direction: 'same',
  isBest: false,
  isRecentBest: false,
  rank: 6,
  estimated: false,
} as unknown as FfiSectionChartPoint;

describe('SectionBestEfforts', () => {
  it.each([-8, 13])(
    'dates a ride near midnight by its wall clock on a device at UTC%s',
    async (offset) => {
      const formatted = jest.mocked(formatShortDateWithYear);
      formatted.mockClear();
      formatted.mockReturnValue('date');
      const lateEvening = Date.UTC(2023, 10, 14, 23, 30) / 1000;
      const justAfterMidnight = Date.UTC(2023, 10, 14, 0, 30) / 1000;
      const rows = bestEffortRows(
        [effort(1, { activityDate: lateEvening }), effort(2, { activityDate: justAfterMidnight })],
        null,
        []
      );

      await atUtcOffsetAsync(offset, async () => {
        await render(
          <SectionBestEfforts
            rows={rows}
            basis="time"
            selectedActivityId={null}
            effortCount={2}
            onSelect={jest.fn()}
            onOpenAll={jest.fn()}
          />
        );
        const days = formatted.mock.calls.map(([date]) => [date.getDate(), date.getHours()]);
        expect(days).toEqual([
          [14, 23],
          [14, 0],
        ]);
      });
    }
  );

  it('draws the rows in the engine order, marks the record and ends in All efforts', async () => {
    const view = await render(
      <SectionBestEfforts
        rows={bestEffortRows(five, null, [])}
        basis="time"
        selectedActivityId={null}
        effortCount={42}
        onSelect={jest.fn()}
        onOpenAll={jest.fn()}
      />
    );

    const ids = view
      .getAllByTestId(/^section-best-effort-l\d$/)
      .map((node) => String(node.props.testID));
    expect(ids).toEqual([1, 2, 3, 4, 5].map((rank) => `section-best-effort-l${rank}`));
    expect(view.getAllByTestId('section-best-effort-record')).toHaveLength(1);
    expect(view.getByRole('image', { name: 'Personal record' })).toBeTruthy();
    expect(
      view.getByTestId('section-best-effort-record-glyph', { includeHiddenElements: true })
    ).toHaveStyle({
      color: trophyMetal(false).top,
    });
    expect(view.getByText('1:41')).toBeTruthy();
    expect(view.getByText(/151 bpm$/)).toBeTruthy();
    expect(view.getByText('All efforts (42)')).toBeTruthy();
  });

  vaultIt('shines the record as a new record when the engine says it is recent', async () => {
    const recent = five.map((row) => (row.rank === 1 ? { ...row, isRecentRecord: true } : row));
    const view = await render(
      <SectionBestEfforts
        rows={bestEffortRows(recent, null, [])}
        basis="time"
        selectedActivityId={null}
        effortCount={5}
        onSelect={jest.fn()}
        onOpenAll={jest.fn()}
      />
    );

    expect(
      view.getByTestId('section-best-effort-record-canvas', { includeHiddenElements: true })
    ).toBeTruthy();
    expect(view.getByRole('image', { name: 'New personal record' })).toBeTruthy();
  });

  vaultIt(
    'keeps the still record and its plain label when the engine does not call it recent',
    async () => {
      const view = await render(
        <SectionBestEfforts
          rows={bestEffortRows(five, null, [])}
          basis="time"
          selectedActivityId={null}
          effortCount={5}
          onSelect={jest.fn()}
          onOpenAll={jest.fn()}
        />
      );

      expect(view.queryByTestId('section-best-effort-record-canvas')).toBeNull();
      expect(view.getByRole('image', { name: 'Personal record' })).toBeTruthy();
    }
  );

  vaultIt('carries the recent record flag of a pinned selected effort onto its row', () => {
    const rows = bestEffortRows(five, { activityId: 'a6' }, [
      { ...sixth, isBest: true, isRecentBest: true } as FfiSectionChartPoint,
    ]);

    expect(rows[5]?.effort.isRecord).toBe(true);
    expect(rows[5]?.effort.isRecentRecord).toBe(true);
  });

  it('pins the selected effort as a sixth row carrying its rank', async () => {
    const view = await render(
      <SectionBestEfforts
        rows={bestEffortRows(five, { activityId: 'a6' }, [sixth])}
        basis="time"
        selectedActivityId="a6"
        effortCount={42}
        onSelect={jest.fn()}
        onOpenAll={jest.fn()}
      />
    );

    expect(view.getAllByTestId(/^section-best-effort-l\d$/)).toHaveLength(6);
    expect(view.getByTestId('section-best-effort-l6')).toBeTruthy();
    expect(view.getByText('6')).toBeTruthy();
  });

  it('selects an effort by its activity and lap, and opens every effort from the last row', async () => {
    const onSelect = jest.fn();
    const onOpenAll = jest.fn();
    const view = await render(
      <SectionBestEfforts
        rows={bestEffortRows(five, null, [])}
        basis="time"
        selectedActivityId={null}
        effortCount={5}
        onSelect={onSelect}
        onOpenAll={onOpenAll}
      />
    );

    await fireEvent.press(view.getByTestId('section-best-effort-l3'));
    await fireEvent.press(view.getByTestId('section-best-efforts-all'));

    expect(onSelect).toHaveBeenCalledWith('a3', 'l3');
    expect(onOpenAll).toHaveBeenCalledTimes(1);
  });

  it('shows and speaks the estimated wording for a projected time, and only for that one', async () => {
    const view = await render(
      <SectionBestEfforts
        rows={bestEffortRows([effort(1, { estimated: true }), effort(2)], null, [])}
        basis="time"
        selectedActivityId={null}
        effortCount={2}
        onSelect={jest.fn()}
        onOpenAll={jest.fn()}
      />
    );

    expect(view.getByText('1:41, estimated')).toBeTruthy();
    expect(view.getByText('1:42')).toBeTruthy();
    expect(view.getByTestId('section-best-effort-l1').props.accessibilityLabel).toContain(
      '1:41, estimated'
    );
    expect(view.getByTestId('section-best-effort-l2').props.accessibilityLabel).not.toContain(
      'estimated'
    );
  });

  it('draws nothing for a direction with no efforts', async () => {
    const view = await render(
      <SectionBestEfforts
        rows={[]}
        basis="time"
        selectedActivityId={null}
        effortCount={0}
        onSelect={jest.fn()}
        onOpenAll={jest.fn()}
      />
    );

    expect(view.queryByTestId('section-best-efforts')).toBeNull();
  });
});

describe('bestEffortRows', () => {
  it('keeps the engine order and marks nothing pinned with no selection', () => {
    const rows = bestEffortRows(five, null, []);

    expect(rows.map((row) => row.effort.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(rows.every((row) => !row.pinned)).toBe(true);
  });

  it('does not repeat a selected effort that is inside the five', () => {
    const rows = bestEffortRows(five, { activityId: 'a3', lapId: 'l3' }, [point(3)]);

    expect(rows).toHaveLength(5);
  });

  it('pins a selected effort outside the five as a sixth row with its own rank', () => {
    const rows = bestEffortRows(five, { activityId: 'a6', lapId: 'l6' }, [point(6)]);

    expect(rows).toHaveLength(6);
    expect(rows[5]).toMatchObject({
      pinned: true,
      effort: { rank: 6, lapId: 'l6', timeSecs: 106 },
    });
  });

  it('finds the pinned effort by its lap when an activity ran the section twice', () => {
    const second = { ...point(8), activityId: 'a6', lapId: 'l8' } as FfiSectionChartPoint;
    const rows = bestEffortRows(five, { activityId: 'a6', lapId: 'l8' }, [point(6), second]);

    expect(rows[5]?.effort.lapId).toBe('l8');
  });

  it('pins nothing for an effort that carries no rank or is not on the chart', () => {
    expect(
      bestEffortRows(five, { activityId: 'a9', lapId: 'l9' }, [point(undefined)])
    ).toHaveLength(5);
    expect(bestEffortRows(five, { activityId: 'zz', lapId: 'zz' }, [])).toHaveLength(5);
  });

  it('does not pin an effort from the other direction', () => {
    const rows = bestEffortRows(
      five,
      { activityId: 'a6', lapId: 'l6' },
      [point(6, 'reverse')],
      'forward'
    );

    expect(rows).toHaveLength(5);
  });

  it('is empty for a direction with no efforts', () => {
    expect(bestEffortRows([], null, [])).toEqual([]);
  });
});
