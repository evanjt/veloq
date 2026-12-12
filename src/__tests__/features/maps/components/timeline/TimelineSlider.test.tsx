import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { TimelineSlider } from '@/features/maps/components/timeline/TimelineSlider';
import { createTimelineLayout } from '@/features/maps/lib/timelineLayout';
import { i18n, initialiseI18n } from '@/i18n';

interface CapturedGesture {
  config?: Record<string, number | undefined>;
  handlers?: {
    onBegin?: () => void;
    onUpdate?: (e: { translationX: number }) => void;
    onEnd?: (e: { x: number }) => void;
  };
}

interface Detected {
  testID?: string | undefined;
  gesture: CapturedGesture;
}

const mockDetected: Detected[] = [];

jest.mock('react-native-gesture-handler', () => {
  const actual = jest.requireActual('react-native-gesture-handler');
  return {
    ...actual,
    GestureDetector: ({
      gesture,
      children,
    }: {
      gesture: CapturedGesture;
      children: React.ReactElement<{ testID?: string }>;
    }) => {
      mockDetected.push({ gesture, testID: children?.props?.testID });
      return children;
    },
  };
});

// Without the worklet transform the animated style cannot track shared values, so evaluate it
// on each render and let the test re-render to read what the shared values now hold.
jest.mock('react-native-reanimated', () => {
  const actual = jest.requireActual('react-native-reanimated');
  return {
    ...actual,
    __esModule: true,
    default: actual.default,
    useAnimatedStyle: (fn: () => object) => fn(),
  };
});

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(),
}));

jest.mock('@/features/maps/components/timeline/SyncProgressBanner', () => ({
  SyncProgressBanner: () => null,
}));

const TRACK = 'timeline-slider-track';
const START = 'timeline-slider-start-handle';
const TRACK_WIDTH = 300;

function gestures(): CapturedGesture[] {
  return mockDetected.map((d) => d.gesture);
}

function latest(testID: string): CapturedGesture | undefined {
  return [...mockDetected].reverse().find((d) => d.testID === testID)?.gesture;
}

async function tapTrack(x: number) {
  const tap = [...gestures()].reverse().find((g) => g.handlers?.onEnd && !g.handlers?.onUpdate);
  await act(() => {
    tap?.handlers?.onEnd?.({ x });
    jest.advanceTimersByTime(100);
  });
}

beforeEach(() => {
  mockDetected.length = 0;
});

describe('accessibility', () => {
  const minDate = new Date(2020, 0, 1);
  const maxDate = new Date(2026, 0, 1);
  const endDate = new Date(2026, 0, 1);

  async function setup(
    props: { startDate?: Date; endDate?: Date; expandOnly?: boolean; fixedEnd?: boolean } = {}
  ) {
    const onRangeChange = jest.fn();
    const view = await render(
      <TimelineSlider
        minDate={minDate}
        maxDate={maxDate}
        startDate={props.startDate ?? new Date(2024, 2, 31)}
        endDate={props.endDate ?? endDate}
        onRangeChange={onRangeChange}
        expandOnly={props.expandOnly ?? false}
        fixedEnd={props.fixedEnd ?? false}
      />
    );
    const act = (testID: string, actionName: 'increment' | 'decrement') =>
      fireEvent(view.getByTestId(testID), 'accessibilityAction', { nativeEvent: { actionName } });
    return { view, onRangeChange, act };
  }

  // Scenario: a screen reader user focuses the range handles and swipes up or down.
  // Expected behaviour: each handle is an adjustable element whose action steps its date by one
  // calendar month and reports it through onRangeChange; a step that would shrink an
  // expand-only range, or leave the track, changes nothing.
  vaultIt(
    'exposes the start handle as an adjustable element with the date as its value',
    async () => {
      const { view } = await setup();
      const handle = view.getByTestId('timeline-slider-start-handle');
      expect(handle.props.accessible).toBe(true);
      expect(handle.props.accessibilityRole).toBe('adjustable');
      expect(handle.props.accessibilityLabel).toBeTruthy();
      expect(handle.props.accessibilityValue.text).toMatch(/2024/);
      expect(handle.props.accessibilityActions).toEqual([
        { name: 'increment' },
        { name: 'decrement' },
      ]);
    }
  );

  it('decrement moves the start one month earlier, clamping the day to the month length', async () => {
    const { onRangeChange, act } = await setup();
    await act('timeline-slider-start-handle', 'decrement');
    expect(onRangeChange).toHaveBeenCalledTimes(1);
    const [start, end] = onRangeChange.mock.calls[0];
    expect(start).toEqual(new Date(2024, 1, 29));
    expect(end).toEqual(endDate);
  });

  it('increment moves the start one month later when the range is not expand-only', async () => {
    const { onRangeChange, act } = await setup({ startDate: new Date(2024, 0, 15) });
    await act('timeline-slider-start-handle', 'increment');
    expect(onRangeChange.mock.calls[0][0]).toEqual(new Date(2024, 1, 15));
  });

  it('increment is a no-op when the range is expand-only', async () => {
    const { onRangeChange, act } = await setup({ expandOnly: true });
    await act('timeline-slider-start-handle', 'increment');
    expect(onRangeChange).not.toHaveBeenCalled();
  });

  it('decrement stops at the oldest date on the track', async () => {
    const { onRangeChange, act } = await setup({ startDate: minDate, expandOnly: true });
    await act('timeline-slider-start-handle', 'decrement');
    expect(onRangeChange).not.toHaveBeenCalled();
  });

  it('decrement lands on the oldest date when less than a month remains', async () => {
    const { onRangeChange, act } = await setup({ startDate: new Date(2020, 0, 20) });
    await act('timeline-slider-start-handle', 'decrement');
    expect(onRangeChange.mock.calls[0][0]).toEqual(minDate);
  });

  it('increment steps an expand-only start back toward the downloaded start and stops on it', async () => {
    const downloaded = new Date(2024, 2, 31);
    const { onRangeChange, act } = await setup({ startDate: downloaded, expandOnly: true });
    await act('timeline-slider-start-handle', 'decrement');
    expect(onRangeChange.mock.calls[0][0]).toEqual(new Date(2024, 1, 29));

    await act('timeline-slider-start-handle', 'increment');
    expect(onRangeChange.mock.calls[1][0]).toEqual(new Date(2024, 2, 29));

    await act('timeline-slider-start-handle', 'increment');
    expect(onRangeChange.mock.calls[2][0]).toBe(downloaded);

    await act('timeline-slider-start-handle', 'increment');
    expect(onRangeChange).toHaveBeenCalledTimes(3);
  });

  it('increment never carries the start to or past the end', async () => {
    const { onRangeChange, act } = await setup({ startDate: new Date(2025, 11, 20) });
    await act('timeline-slider-start-handle', 'increment');
    expect(onRangeChange).not.toHaveBeenCalled();
  });

  it('adjusts the end handle when it is not fixed', async () => {
    const { view, onRangeChange, act } = await setup({ startDate: new Date(2024, 0, 1) });
    expect(view.getByTestId('timeline-slider-end-handle').props.accessibilityRole).toBe(
      'adjustable'
    );
    await act('timeline-slider-end-handle', 'decrement');
    expect(onRangeChange.mock.calls[0][1]).toEqual(new Date(2025, 11, 1));
    await act('timeline-slider-end-handle', 'increment');
    expect(onRangeChange).toHaveBeenCalledTimes(1);
  });

  vaultIt('leaves a fixed end handle out of the accessibility tree actions', async () => {
    const { view } = await setup({ fixedEnd: true });
    expect(view.queryByTestId('timeline-slider-end-handle')).toBeNull();
  });

  vaultIt(
    'names the end handle as the end of the range, not now, when the range ends in the past',
    async () => {
      await initialiseI18n('en-GB');
      const { view } = await setup({
        startDate: new Date(2024, 0, 1),
        endDate: new Date(2025, 5, 1),
      });
      const handle = view.getByTestId('timeline-slider-end-handle');
      expect(handle.props.accessibilityLabel).not.toBe(i18n.t('time.now'));
      expect(handle.props.accessibilityLabel).toBe('End of local data range');
      expect(handle.props.accessibilityValue.text).toMatch(/2025/);
    }
  );
});

describe('expandOnly start drag', () => {
  const minDate = new Date('2022-03-10T00:00:00Z');
  const maxDate = new Date('2026-01-01T00:00:00Z');
  const { dateToPosition, positionToDate, snapPoints } = createTimelineLayout({
    minDate,
    maxDate,
    trackWidth: TRACK_WIDTH,
  });
  const tick = snapPoints.find((p) => p.kind === 'year' && p.position > 0)!;

  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('does not snap right of where the drag began', async () => {
    const onRangeChange = jest.fn();
    const from = positionToDate(tick.position - 0.02);
    const view = await render(
      <TimelineSlider
        minDate={minDate}
        maxDate={maxDate}
        startDate={from}
        endDate={maxDate}
        onRangeChange={onRangeChange}
        expandOnly
      />
    );
    await act(() => {
      view.getByTestId('timeline-slider-track').props.onLayout({
        nativeEvent: { layout: { width: TRACK_WIDTH } },
      });
    });
    const begin = dateToPosition(from);
    // Each render captures the track tap, then the start handle, then the end handle.
    const drag = gestures()[gestures().length - 2];
    await act(() => {
      drag?.handlers?.onBegin?.();
      drag?.handlers?.onUpdate?.({ translationX: -0.01 * TRACK_WIDTH });
      drag?.handlers?.onEnd?.({ x: 0 });
      jest.advanceTimersByTime(100);
    });
    expect(onRangeChange).toHaveBeenCalledTimes(1);
    const [start] = onRangeChange.mock.calls[0];
    expect(dateToPosition(start)).toBeLessThanOrEqual(begin + 1e-6);
  });

  // Scenario: the athlete drags the start of an expand-only range back past the downloaded start,
  // then drags it right again.
  // Expected behaviour: the handle moves freely left of the downloaded start and back right up to
  // it, and no further. The span it proposes is drawn apart from the downloaded span.
  describe('returning to the downloaded start', () => {
    const downloadedStart = new Date('2025-08-01T00:00:00Z');
    const jan2025 = new Date(2025, 0, 1);
    const may2025 = new Date(2025, 4, 1);

    interface Rendered {
      onRangeChange: jest.Mock;
      view: Awaited<ReturnType<typeof render>>;
      rerender: () => void;
    }

    async function renderExpandOnly(): Promise<Rendered> {
      const onRangeChange = jest.fn();
      // A new element on each render, since React skips re-rendering an element it already holds.
      const ui = () => (
        <TimelineSlider
          minDate={minDate}
          maxDate={maxDate}
          startDate={downloadedStart}
          endDate={maxDate}
          onRangeChange={onRangeChange}
          fixedEnd
          expandOnly
        />
      );
      const view = await render(ui());
      await act(() => {
        view.getByTestId('timeline-slider-track').props.onLayout({
          nativeEvent: { layout: { width: TRACK_WIDTH } },
        });
      });
      return {
        onRangeChange,
        view,
        rerender: () => {
          view.rerender(ui());
        },
      };
    }

    // Drives the start handle from one position to another, as a pan that began on it would.
    async function dragStart(from: Date, to: Date) {
      const drag = gestures().find((g) => g.handlers?.onUpdate);
      const translationX = (dateToPosition(to) - dateToPosition(from)) * TRACK_WIDTH;
      await act(() => {
        drag?.handlers?.onBegin?.();
        drag?.handlers?.onUpdate?.({ translationX });
        drag?.handlers?.onEnd?.({ x: 0 });
        jest.advanceTimersByTime(100);
      });
    }

    const tapTrackAt = (date: Date) => tapTrack(dateToPosition(date) * TRACK_WIDTH);

    const lastStart = (onRangeChange: jest.Mock): Date =>
      onRangeChange.mock.calls[onRangeChange.mock.calls.length - 1][0];

    it('moves the start right again after dragging it left, and stops on the downloaded start', async () => {
      const { onRangeChange } = await renderExpandOnly();

      await dragStart(downloadedStart, jan2025);
      await dragStart(jan2025, may2025);
      expect(dateToPosition(lastStart(onRangeChange))).toBeCloseTo(dateToPosition(may2025), 6);

      await dragStart(may2025, new Date('2025-11-01T00:00:00Z'));
      expect(lastStart(onRangeChange)).toBe(downloadedStart);
    });

    vaultIt(
      'draws the proposed span apart from the downloaded span only while a span is proposed',
      async () => {
        const { view, onRangeChange, rerender } = await renderExpandOnly();
        const proposed = () =>
          StyleSheet.flatten(
            view.getByTestId('timeline-slider-proposed-range', { includeHiddenElements: true })
              .props.style
          );
        const downloaded = () =>
          StyleSheet.flatten(
            view.getByTestId('timeline-slider-downloaded-range', { includeHiddenElements: true })
              .props.style
          );

        rerender();
        expect(proposed().display).toBe('none');
        expect(downloaded().backgroundColor).toBeDefined();

        await dragStart(downloadedStart, may2025);
        rerender();
        expect(lastStart(onRangeChange)).toEqual(may2025);
        expect(proposed().display).not.toBe('none');
        expect(proposed().backgroundColor).not.toBe(downloaded().backgroundColor);
      }
    );

    it('keeps a proposed span when the track is laid out again at another width', async () => {
      const { view, onRangeChange, rerender } = await renderExpandOnly();
      await tapTrackAt(may2025);
      expect(lastStart(onRangeChange)).toEqual(expect.any(Date));

      await act(() => {
        view.getByTestId('timeline-slider-track').props.onLayout({
          nativeEvent: { layout: { width: TRACK_WIDTH + 40 } },
        });
      });
      rerender();

      const proposed = StyleSheet.flatten(
        view.getByTestId('timeline-slider-proposed-range', { includeHiddenElements: true }).props
          .style
      );
      expect(proposed.display).not.toBe('none');
    });

    it('refuses a tap right of the downloaded start, and a tap on it clears a proposal', async () => {
      const { onRangeChange } = await renderExpandOnly();

      await tapTrackAt(new Date('2025-11-01T00:00:00Z'));
      expect(onRangeChange).not.toHaveBeenCalled();

      await tapTrackAt(may2025);
      expect(dateToPosition(lastStart(onRangeChange))).toBeCloseTo(dateToPosition(may2025), 6);

      await tapTrackAt(downloadedStart);
      expect(lastStart(onRangeChange)).toBe(downloadedStart);
    });
  });
});

// Scenario: the history slider's handles are dragged while the engine re-renders the panel, which
// happens often during a download.
// Expected behaviour: the gesture the detector holds for each handle is the same object across
// re-renders, so a drag that began on it keeps going and moves the handle the full distance.
describe('gesture stability', () => {
  const minDate = new Date('2020-01-01T00:00:00Z');
  const maxDate = new Date('2026-01-01T00:00:00Z');
  const startDate = new Date('2024-06-01T00:00:00Z');
  const layout = createTimelineLayout({ minDate, maxDate, trackWidth: TRACK_WIDTH });
  let onRangeChange: jest.Mock;

  const ui = (activityCount: number) => (
    <TimelineSlider
      minDate={minDate}
      maxDate={maxDate}
      startDate={startDate}
      endDate={maxDate}
      onRangeChange={onRangeChange}
      isLoading
      activityCount={activityCount}
      fixedEnd
      expandOnly
      resetKey={0}
    />
  );

  async function renderLaidOut(activityCount = 0) {
    const view = await render(ui(activityCount));
    await act(() => {
      view.getByTestId(TRACK).props.onLayout({
        nativeEvent: { layout: { width: TRACK_WIDTH } },
      });
    });
    return view;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    onRangeChange = jest.fn();
  });

  afterEach(() => jest.useRealTimers());

  vaultIt('hands the detector the same gestures across an engine-driven re-render', async () => {
    const view = await renderLaidOut(0);
    const start = latest(START);
    const track = latest(TRACK);

    await view.rerender(ui(1));

    expect(latest(START)).toBe(start);
    expect(latest(TRACK)).toBe(track);
  });

  it('finishes a drag begun before an engine-driven re-render on the same gesture', async () => {
    const view = await renderLaidOut(0);
    const drag = latest(START)!;
    const begin = layout.dateToPosition(startDate);
    const delta = -0.1;
    const expected = layout.snapToNearest(begin + delta, begin).position;

    await act(() => {
      drag.handlers?.onBegin?.();
    });
    await view.rerender(ui(1));

    expect(latest(START)).toBe(drag);

    await act(() => {
      drag.handlers?.onUpdate?.({ translationX: delta * TRACK_WIDTH });
      drag.handlers?.onEnd?.({ x: 0 });
      jest.advanceTimersByTime(100);
    });

    expect(onRangeChange).toHaveBeenCalledTimes(1);
    const [start] = onRangeChange.mock.calls[0];
    expect(layout.dateToPosition(start)).toBeCloseTo(expected, 6);
  });

  it('claims a horizontal start-handle drag and yields a vertical one to the sheet', async () => {
    await renderLaidOut(0);
    const config = latest(START)!.config!;

    expect(config.activeOffsetXStart).toBeLessThan(0);
    expect(config.activeOffsetXEnd).toBeGreaterThan(0);
    expect(config.failOffsetYStart).toBeLessThan(0);
    expect(config.failOffsetYEnd).toBeGreaterThan(0);
  });
});

describe('resetKey', () => {
  const HANDLE_SIZE = 28;
  const minDate = new Date('2020-01-01T00:00:00Z');
  const maxDate = new Date('2026-01-01T00:00:00Z');
  const startDate = new Date('2024-01-01T00:00:00Z');
  const endDate = new Date('2026-01-01T00:00:00Z');

  async function renderSlider(resetKey: number) {
    const ui = (key: number) => (
      <TimelineSlider
        minDate={minDate}
        maxDate={maxDate}
        startDate={startDate}
        endDate={endDate}
        onRangeChange={jest.fn()}
        resetKey={key}
      />
    );
    const view = await render(ui(resetKey));
    await act(() => {
      view.getByTestId('timeline-slider-track').props.onLayout({
        nativeEvent: { layout: { width: TRACK_WIDTH } },
      });
    });
    let current = resetKey;
    return {
      view,
      rerenderWith: async (key: number) => {
        current = key;
        await view.rerender(ui(key));
      },
      settle: () => view.rerender(ui(current)),
    };
  }

  async function startHandleLeft(view: Awaited<ReturnType<typeof render>>): Promise<number> {
    await act(() => {
      jest.advanceTimersByTime(100);
    });
    const style = StyleSheet.flatten(view.getByTestId('timeline-slider-start-handle').props.style);
    return style.left as number;
  }

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const committedLeft = () => {
    const { dateToPosition } = createTimelineLayout({ minDate, maxDate, trackWidth: TRACK_WIDTH });
    return dateToPosition(startDate) * TRACK_WIDTH - HANDLE_SIZE / 2;
  };

  vaultIt('puts the handle back on the committed range when resetKey changes', async () => {
    const { view, rerenderWith, settle } = await renderSlider(0);
    await settle();
    expect(await startHandleLeft(view)).toBeCloseTo(committedLeft());

    await tapTrack(20);
    await settle();
    expect(await startHandleLeft(view)).not.toBeCloseTo(committedLeft());

    await rerenderWith(1);
    await settle();
    expect(await startHandleLeft(view)).toBeCloseTo(committedLeft());
  });

  vaultIt('leaves the handle where the gesture put it when resetKey is unchanged', async () => {
    const { view, rerenderWith, settle } = await renderSlider(0);
    await tapTrack(20);
    await settle();
    const moved = await startHandleLeft(view);

    await rerenderWith(0);
    await settle();
    expect(await startHandleLeft(view)).toBeCloseTo(moved);
  });
});

describe('start date label', () => {
  const minDate = new Date(2020, 0, 1);
  const maxDate = new Date(2026, 0, 1);

  beforeEach(async () => {
    await initialiseI18n('en-GB');
  });

  // Scenario: the history sheet's slider is given the date its range starts from, so the athlete
  // can read where a proposed drag would take the download.
  // Expected behaviour: the start handle carries that date and the footer reads the count with it;
  // without a label date neither shows a date.
  vaultIt('labels the start handle and the footer with the label date', async () => {
    const view = await render(
      <TimelineSlider
        minDate={minDate}
        maxDate={maxDate}
        startDate={new Date(2024, 2, 31)}
        endDate={maxDate}
        onRangeChange={jest.fn()}
        activityCount={311}
        startLabelDate={new Date(2025, 11, 6)}
      />
    );
    expect(view.getByTestId('timeline-slider-start-label')).toHaveTextContent('6 Dec 2025');
    expect(view.getByText('311 activities since 6 Dec 2025')).toBeTruthy();
  });

  vaultIt('shows no date on the start handle or in the footer without a label date', async () => {
    const view = await render(
      <TimelineSlider
        minDate={minDate}
        maxDate={maxDate}
        startDate={new Date(2024, 2, 31)}
        endDate={maxDate}
        onRangeChange={jest.fn()}
        activityCount={311}
      />
    );
    expect(view.queryByTestId('timeline-slider-start-label')).toBeNull();
    expect(view.getByText('311 activities')).toBeTruthy();
  });
});
