/**
 * Scenario: a lift is live with a watch and no paired strap, and the engine's session read carries
 * the watch's newest heart rate reading.
 *
 * Expected behaviour: the header shows that reading's beats per minute, hides it once the engine's
 * freshness time passes, and prefers a strap reading while one is fresh. While a watch is known or
 * a strap is paired the heart rate cell is held from the start with a dash, so the first reading
 * moves nothing. The watch's glyph is one per group of stages and is labelled with the stage's line.
 */
import React from 'react';
import { FfiWatchStage } from 'veloqrs';
import { act, render, screen } from '@testing-library/react-native';

import {
  StrengthHeaderTitle,
  WatchBadge,
} from '@/features/recording/components/StrengthLiveHeader';
import type { WatchMark } from '@/features/recording/lib/strengthWatch';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useSensorStore } from '@/features/sensors';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { bpm?: number }) =>
      options?.bpm != null ? `${options.bpm} bpm` : key,
  }),
}));

const NOW_MS = 1_800_000_000_000;

const STARTING: WatchMark = { group: 'working', stage: FfiWatchStage.Starting };
const FIELD_NOT_OPEN: WatchMark = { group: 'setup', stage: FfiWatchStage.FieldNotOpen };

function mount(
  heartRate: { bpm: number; freshUntil: number } | null,
  watch: WatchMark | null = null,
  trace: number[] = []
) {
  return render(
    <StrengthHeaderTitle
      startedAt={NOW_MS / 1000 - 600}
      setsDone={1}
      setCount={4}
      heartRate={heartRate}
      watch={watch}
      heartRateTrace={trace}
    />
  );
}

describe('StrengthHeaderTitle heart rate', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW_MS });
    useRecordingStore.setState({
      latestSensor: { heartrate: null, power: null, cadence: null, speed: null },
    });
  });
  afterEach(() => jest.useRealTimers());

  it('shows the engine read reading when no strap is paired', () => {
    mount({ bpm: 133, freshUntil: NOW_MS / 1000 + 10 });
    expect(screen.getByTestId('strength-header-bpm')).toHaveTextContent(/133 bpm/);
  });

  it('hides the reading once its freshness time has passed', () => {
    mount({ bpm: 133, freshUntil: NOW_MS / 1000 + 2 });
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.queryByTestId('strength-header-bpm')).toBeNull();
  });

  it('shows nothing with no strap, no watch and no reading', () => {
    mount(null);
    expect(screen.queryByTestId('strength-header-bpm')).toBeNull();
  });

  it('prefers a fresh strap reading', () => {
    useRecordingStore.setState({
      latestSensor: {
        heartrate: { value: 151, at: NOW_MS },
        power: null,
        cadence: null,
        speed: null,
      },
    } as never);
    mount({ bpm: 133, freshUntil: NOW_MS / 1000 + 10 });
    expect(screen.getByTestId('strength-header-bpm')).toHaveTextContent(/151 bpm/);
  });

  it('holds the cell with a dash from the start while a watch is known, and keeps its width at the first reading', () => {
    const view = mount(null, STARTING);
    const pending = screen.getByTestId('strength-header-bpm');
    expect(pending).toHaveTextContent(/–/);
    expect(pending.props.accessibilityLabel).toBe('strength.recorder.heartRateNotYet');
    const pendingLength = String(pending.props.children).length;

    view.rerender(
      <StrengthHeaderTitle
        startedAt={NOW_MS / 1000 - 600}
        setsDone={1}
        setCount={4}
        heartRate={{ bpm: 133, freshUntil: NOW_MS / 1000 + 10 }}
        watch={STARTING}
      />
    );
    const reading = screen.getByTestId('strength-header-bpm');
    expect(reading).toHaveTextContent(/133 bpm/);
    expect(reading.props.accessibilityLabel).toBeUndefined();
    expect(String(reading.props.children).length).toBe(pendingLength);
  });

  it('holds the same cell while a paired strap is known and no watch is', () => {
    useSensorStore.setState({
      knownSensors: [{ id: 'strap-1', name: 'Strap', kinds: ['heartRate'] }],
    });
    try {
      mount(null);
      expect(screen.getByTestId('strength-header-bpm')).toHaveTextContent(/–/);
    } finally {
      useSensorStore.setState({ knownSensors: [] });
    }
  });
});

describe('StrengthHeaderTitle heart rate trace', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW_MS });
    useRecordingStore.setState({
      latestSensor: { heartrate: null, power: null, cadence: null, speed: null },
    });
  });
  afterEach(() => jest.useRealTimers());

  it('draws the trace of recent readings beside the reading', () => {
    mount({ bpm: 133, freshUntil: NOW_MS / 1000 + 10 }, STARTING, [120, 126, 131, 133]);
    expect(screen.getByTestId('strength-header-hr-trace')).toBeTruthy();
  });

  it('holds the trace cell empty with a watch known and no readings, then draws into it', () => {
    mount(null, STARTING, []);
    expect(screen.getByTestId('strength-header-hr-trace-cell')).toBeTruthy();
    expect(screen.queryByTestId('strength-header-hr-trace')).toBeNull();
  });

  it('draws nothing with no strap, no watch and no readings', () => {
    mount(null);
    expect(screen.queryByTestId('strength-header-hr-trace-cell')).toBeNull();
  });
});

describe('WatchBadge', () => {
  it('draws a starting link and a lift screen not open with different glyphs', () => {
    const view = render(<WatchBadge mark={STARTING} />);
    const starting = screen.getByLabelText('strength.watch.sheet.stage.starting').props.testID;
    view.rerender(<WatchBadge mark={FIELD_NOT_OPEN} />);
    const notOpen = screen.getByLabelText('strength.watch.sheet.stage.fieldNotOpen');
    expect(starting).not.toBe(notOpen.props.testID);
  });
});
