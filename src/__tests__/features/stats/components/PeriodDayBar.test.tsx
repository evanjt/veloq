/**
 * Scenario: the period bar holds the year's day grid under its segments, with
 * blocks too small to press exactly and a finger over them.
 *
 * Expected behaviour: the chosen period is tinted on the grid, the control is
 * one size for any library, a press or a drag selects the day under the finger
 * or the nearest drawn one, and the selected day is named in the track in place
 * of the segments until it is cleared. A day never moves the period.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { I18nManager, StyleSheet } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import { Skia } from '@shopify/react-native-skia';

import { PeriodDayBar } from '@/features/stats/components/PeriodDayBar';
import { NO_TRAINING_CARDS, trainingWindows } from '@/features/stats/hooks/useEngineStats';
import { heatmapLayout, HEATMAP_CELL_GAP, HEATMAP_WEEKS } from '@/features/stats/lib/heatmapGrid';
import type { DayActivity } from '@/features/activity/light';
import { TIME_RANGES } from '@/shared/app/constants';
import { navigateTo } from '@/shared/app/navigation';
import { initialiseI18n } from '@/i18n';
import { capturePans, touchAndMove } from '@/__tests__/__shared__/chartScrub';

jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: jest.fn(),
}));

/** Saturday 19 December 2026. */
const TODAY = new Date(2026, 11, 19, 10, 0);
/** The Monday four weeks before today's, so five columns are held. */
const FIVE_WEEKS_AGO = new Date(2026, 10, 16);
const CELL = 5;
const PITCH = CELL + HEATMAP_CELL_GAP;
/** The width 52 columns of 5 dp blocks take. */
const WIDTH = HEATMAP_WEEKS * PITCH - HEATMAP_CELL_GAP;
const THURSDAY = '2026-12-10';

const ride: DayActivity = {
  id: 'ride-1',
  name: 'Harbour loop',
  type: 'Ride',
  load: 60,
  startDateLocal: `${THURSDAY}T07:00:00`,
  movingTime: 4320,
  distance: 30_000,
};

type Handlers = {
  onTouchesDown?: unknown;
  onStart?: (e: { x: number; y: number }) => void;
  onUpdate?: (e: { x: number; y: number }) => void;
  onEnd?: (e: object, success: boolean) => void;
};
const handlersOf = (gesture: unknown) => (gesture as { handlers: Handlers }).handlers;
const settle = () => new Promise((resolve) => setTimeout(resolve, 32));

function training(firstDay?: Date) {
  const heatmap = heatmapLayout(TODAY, firstDay);
  return {
    windows: { ...trainingWindows(TODAY), heatmap },
    data: {
      ...NO_TRAINING_CARDS,
      heatmap: heatmap.cells.map(({ date }) => ({
        date,
        intensity: 2,
        maxDuration: 4320,
        totalDuration: 4320,
        activityCount: 1,
      })),
    },
    isPending: false,
    error: null,
    retry: jest.fn(),
  };
}

const onChange = jest.fn();
const onDaySelect = jest.fn();
const onInteractionChange = jest.fn();

function Bar(props: Partial<React.ComponentProps<typeof PeriodDayBar>>) {
  return (
    <PeriodDayBar
      value="1m"
      options={TIME_RANGES}
      onChange={onChange}
      training={YEAR}
      activities={[ride]}
      selectedDate={null}
      onDaySelect={onDaySelect}
      onInteractionChange={onInteractionChange}
      {...props}
    />
  );
}

const YEAR = training();

async function mount(props: Partial<React.ComponentProps<typeof PeriodDayBar>> = {}) {
  const view = await render(<Bar {...props} />);
  await fireEvent(screen.getByTestId('fitness-range-grid'), 'layout', {
    nativeEvent: { layout: { width: WIDTH, height: 0 } },
  });
  return view;
}

const styleOf = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);

/** A day's block centre, in the grid's own coordinates. */
function centreOf(date: string, layout = YEAR.windows.heatmap) {
  const cell = layout.cells.find((c) => c.date === date);
  if (!cell) throw new Error(`${date} is not drawn`);
  const start = (HEATMAP_WEEKS - layout.weeks) * PITCH;
  return { x: start + cell.col * PITCH + CELL / 2, y: cell.row * PITCH + CELL / 2 };
}

/** The drawn days whose block centre the tint covers. */
function tintedDays(layout = YEAR.windows.heatmap): string[] {
  const rects = screen
    .getAllByTestId('fitness-range-tint')
    .map((n) => StyleSheet.flatten(n.props.style));
  return layout.cells
    .filter(({ date }) => {
      const { x, y } = centreOf(date, layout);
      return rects.some(
        (r) => x > r.left && x < r.left + r.width && y > r.top && y < r.top + r.height
      );
    })
    .map((cell) => cell.date);
}

/** Drags the grid through points in its own coordinates, then lifts. */
async function drag(pans: ReturnType<typeof capturePans>, points: { x: number; y: number }[]) {
  const pan = pans.filter((g) => (g.config as { manualActivation?: boolean }).manualActivation);
  const handlers = handlersOf(pan.at(-1));
  const { top } = styleOf('fitness-range-days') as { top: number };
  const local = points.map(({ x, y }) => ({ x, y: y - top }));
  await act(async () => {
    handlers.onStart?.(local[0]);
    for (const point of local.slice(1)) handlers.onUpdate?.(point);
    await settle();
  });
  await act(async () => {
    handlers.onEnd?.({}, true);
    await settle();
  });
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('PeriodDayBar', () => {
  it('tints the thirty days ending today for 1M, and no other', async () => {
    await mount({ value: '1m' });

    const days = tintedDays();
    expect(days).toHaveLength(30);
    expect(days[0]).toBe('2026-11-20');
    expect(days.at(-1)).toBe('2026-12-19');
  });

  it('keeps its height for a five week library and draws its columns at the end edge', async () => {
    await mount();
    const { height } = styleOf('fitness-range-grid');
    await screen.unmount();

    const rects = jest.spyOn(Skia, 'XYWHRect');
    await mount({ training: training(FIVE_WEEKS_AGO) });

    expect(styleOf('fitness-range-grid').height).toBe(height);
    const blocks = rects.mock.calls.filter(([, , width]) => width === CELL);
    const lefts = [...new Set(blocks.map(([x]) => x))];
    expect(lefts).toEqual([47, 48, 49, 50, 51].map((col) => col * PITCH));
  });

  it('selects the day under a drag, following both axes', async () => {
    const pans = capturePans();
    await mount();

    await drag(pans, [centreOf('2026-09-09'), centreOf(THURSDAY)]);

    expect(onDaySelect.mock.calls).toEqual([['2026-09-09'], [THURSDAY]]);
    expect(onInteractionChange.mock.calls).toEqual([[true], [false]]);
  });

  it('answers the nearest drawn day for a point past the last one', async () => {
    const pans = capturePans();
    const held = training(FIVE_WEEKS_AGO);
    await mount({ training: held });
    const today = centreOf('2026-12-19', held.windows.heatmap);

    await drag(pans, [{ x: today.x + 40, y: today.y }]);
    expect(onDaySelect).toHaveBeenLastCalledWith('2026-12-19');

    // Tomorrow's place is empty, and today sits above it.
    await drag(pans, [centreOf(THURSDAY, held.windows.heatmap), { ...today, y: today.y + PITCH }]);
    expect(onDaySelect).toHaveBeenLastCalledWith('2026-12-19');

    // The empty start of the row answers the oldest week.
    await drag(pans, [{ x: 10, y: 2 * PITCH + 1 }]);
    expect(onDaySelect).toHaveBeenLastCalledWith('2026-11-18');
  });

  it('names the selected day in place of the segments, and clears it', async () => {
    await mount({ selectedDate: THURSDAY });

    expect(screen.queryByTestId('fitness-range-1m')).toBeNull();
    expect(screen.getByTestId('fitness-range-day-line')).toHaveTextContent(
      'Thu 10 Dec · 1 activity · 1 h 12 min'
    );

    await fireEvent.press(screen.getByTestId('fitness-range-day-clear'));
    expect(onDaySelect.mock.calls).toEqual([[null]]);
  });

  it('opens the activities of the selected day from its line', async () => {
    await mount({ selectedDate: THURSDAY });

    await fireEvent.press(screen.getByTestId('fitness-range-day-line'));

    expect(navigateTo).toHaveBeenCalledWith('/activity/ride-1');
  });

  it('leaves the period alone for a day outside it', async () => {
    const pans = capturePans();
    const view = await mount({ value: '1m' });

    await drag(pans, [centreOf('2026-09-09')]);
    await view.rerender(<Bar value="1m" selectedDate="2026-09-09" />);

    expect(screen.getByTestId('fitness-range-day-line')).toHaveTextContent(/^Wed 9 Sept/);
    expect(onChange).not.toHaveBeenCalled();
    expect(tintedDays()).toHaveLength(30);
    await view.rerender(<Bar value="1m" selectedDate={null} />);
    expect(screen.getByTestId('fitness-range-1m').props.accessibilityState).toEqual({
      selected: true,
    });
  });

  it('leaves a touch in the back-swipe edge and a vertical drag to the page', async () => {
    const pans = capturePans();
    await mount();
    const pan = pans
      .filter((g) => (g.config as { manualActivation?: boolean }).manualActivation)
      .at(-1)!;
    const touch = (absoluteX: number, absoluteY: number) => ({
      allTouches: [{ absoluteX, absoluteY, x: absoluteX }],
    });

    const edge = await touchAndMove(pan, touch(10, 100), [touch(40, 100)]);
    expect(edge.fail).toHaveBeenCalled();
    expect(edge.activate).not.toHaveBeenCalled();

    const vertical = await touchAndMove(pan, touch(200, 100), [touch(202, 130)]);
    expect(vertical.fail).toHaveBeenCalled();

    const sideways = await touchAndMove(pan, touch(200, 100), [touch(212, 101)]);
    expect(sideways.activate).toHaveBeenCalled();
  });

  it('steps the drawn days for a screen reader, reading the day line', async () => {
    const view = await mount();
    const days = () => screen.getByTestId('fitness-range-days');
    expect(days().props.accessibilityRole).toBe('adjustable');
    expect(days().props.accessibilityLabel).toBe('Activity calendar');
    expect(days().props.accessibilityValue).toEqual({
      text: 'Sat 19 Dec, 1 activity, 1 h 12 min',
    });

    const step = (actionName: string) =>
      fireEvent(days(), 'accessibilityAction', { nativeEvent: { actionName } });
    await step('decrement');
    expect(onDaySelect).toHaveBeenLastCalledWith('2026-12-18');

    await view.rerender(<Bar selectedDate={THURSDAY} />);
    await step('increment');
    expect(onDaySelect).toHaveBeenLastCalledWith('2026-12-11');
  });

  vaultIt('names a day with nothing on it without a link', async () => {
    const empty = training();
    empty.data.heatmap = [];
    await mount({ training: empty, activities: [], selectedDate: THURSDAY });

    expect(screen.getByTestId('fitness-range-day-line')).toHaveTextContent(
      'Thu 10 Dec · 0 activities'
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  vaultIt('draws no block and takes no touch until the read answers', async () => {
    const pans = capturePans();
    const rects = jest.spyOn(Skia, 'XYWHRect');
    await mount({ training: { ...training(), isPending: true } });

    expect(rects).not.toHaveBeenCalled();
    expect(screen.queryByTestId('fitness-range-tint')).toBeNull();
    expect(pans.every((g) => g.config.enabled === false)).toBe(true);
    expect(styleOf('fitness-range-grid').height).toBe(7 * PITCH - HEATMAP_CELL_GAP);
  });

  vaultIt('records the blocks once while the period and the day change', async () => {
    const record = jest.spyOn(Skia, 'PictureRecorder');
    const view = await mount();
    const recorded = record.mock.calls.length;

    await view.rerender(<Bar value="1y" selectedDate={null} />);
    await view.rerender(<Bar value="1y" selectedDate={THURSDAY} />);

    expect(record).toHaveBeenCalledTimes(recorded);
  });

  vaultIt('mirrors under a right-to-left layout, the newest week at the end edge', async () => {
    const rtl = jest.replaceProperty(I18nManager, 'isRTL', true);
    try {
      const pans = capturePans();
      await mount();

      const { x, y } = centreOf(THURSDAY);
      await drag(pans, [{ x: WIDTH - x, y }]);

      expect(onDaySelect).toHaveBeenLastCalledWith(THURSDAY);
    } finally {
      rtl.restore();
    }
  });

  vaultIt('selects the day under a still press', async () => {
    const taps: unknown[] = [];
    const real = Gesture.Tap.bind(Gesture);
    jest.spyOn(Gesture, 'Tap').mockImplementation(() => {
      const tap = real();
      taps.push(tap);
      return tap;
    });
    await mount();
    const { top } = styleOf('fitness-range-days') as { top: number };
    const { x, y } = centreOf(THURSDAY);

    await act(async () => {
      (handlersOf(taps.at(-1)) as { onEnd: (e: object, ok: boolean) => void }).onEnd(
        { x, y: y - top },
        true
      );
      await settle();
    });

    expect(onDaySelect.mock.calls).toEqual([[THURSDAY]]);
    expect(onInteractionChange).not.toHaveBeenCalled();
  });
});
