/**
 * Scenario: a ride follows a planned workout and the guide sits above the map.
 *
 * Expected behaviour: it draws the step bar and the current step's countdown, no list of every
 * step, and its Next control is disabled while the screen is locked.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { WorkoutGuide } from '@/features/recording/components/WorkoutGuide';
import type { WorkoutView } from '@/features/recording/stores/RecordingStore';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const mockAdvance = jest.fn();
jest.mock('@/features/recording/stores/RecordingStore', () => ({
  useRecordingStore: { getState: () => ({ advanceWorkout: mockAdvance }) },
}));

let mockView: WorkoutView | null;
jest.mock('@/features/recording/hooks/useWorkoutView', () => ({
  useWorkoutView: () => mockView,
}));

const view = (bar: WorkoutView['bar']): WorkoutView => ({
  name: 'Tempo',
  bar,
  follow: {
    lines: [
      { kind: 'work', text: 'Warm up', durationSeconds: 120 },
      { kind: 'work', text: 'Tempo block', durationSeconds: 600 },
    ],
    index: 0,
    startedAt: 0,
    lineStartedAt: 0,
    lineStartDistance: null,
    finishedAt: null,
  },
  remainingSeconds: 90,
  remainingMetres: null,
});

const props = {
  isMetric: true,
  textPrimary: '#000',
  textSecondary: '#666',
  accent: '#00f',
};

describe('WorkoutGuide', () => {
  beforeEach(() => mockAdvance.mockClear());

  it('draws the step bar and the countdown, and no step list', async () => {
    mockView = view([
      { seconds: 120, rest: false, zone: 2 },
      { seconds: 600, rest: false, zone: 4 },
    ]);
    const { getByTestId, queryByTestId } = await render(
      <WorkoutGuide {...props} isLocked={false} />
    );
    expect(getByTestId('workout-step-bar')).toBeTruthy();
    expect(getByTestId('workout-countdown')).toHaveTextContent('1:30');
    expect(queryByTestId('workout-step-list')).toBeNull();
  });

  it('shows the countdown alone when no bar was stored', async () => {
    mockView = view([]);
    const { getByTestId, queryByTestId } = await render(
      <WorkoutGuide {...props} isLocked={false} />
    );
    expect(queryByTestId('workout-step-bar')).toBeNull();
    expect(getByTestId('workout-countdown')).toHaveTextContent('1:30');
  });

  it('moves on with Next, and not while locked', async () => {
    mockView = view([{ seconds: 120, rest: false, zone: 2 }]);
    const open = await render(<WorkoutGuide {...props} isLocked={false} />);
    await fireEvent.press(open.getByTestId('workout-next'));
    expect(mockAdvance).toHaveBeenCalledTimes(1);
    open.unmount();

    const locked = await render(<WorkoutGuide {...props} isLocked />);
    expect(locked.getByTestId('workout-next')).toBeDisabled();
    await fireEvent.press(locked.getByTestId('workout-next'));
    expect(mockAdvance).toHaveBeenCalledTimes(1);
  });
});
