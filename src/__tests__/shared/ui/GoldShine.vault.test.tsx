import React from 'react';
import { View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { duration } from '@/theme';
import { GoldShine } from '@/shared/ui/GoldShine';
import { advanceAnimationByTime, getAnimatedStyle } from '@/__tests__/__shared__/reanimatedJest';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/ui/reduceMotion', () => ({
  ...jest.requireActual('@/shared/ui/reduceMotion'),
  useReduceMotion: () => mockReduceMotion,
  isReduceMotionOn: () => mockReduceMotion,
}));

let mockReduceMotion = false;

const BOX_WIDTH = 40;

async function mountShine() {
  await render(
    <GoldShine testID="shine">
      <View style={{ width: BOX_WIDTH, height: BOX_WIDTH }} />
    </GoldShine>
  );
  await fireEvent(screen.getByTestId('shine'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: BOX_WIDTH, height: BOX_WIDTH } },
  });
}

const sweepOffset = () => {
  const transform = getAnimatedStyle(screen.getByTestId('shine-sweep')).transform as
    { translateX?: number }[] | undefined;
  return transform?.find((entry) => 'translateX' in entry)?.translateX;
};

describe('goldShine', () => {
  beforeEach(() => {
    mockReduceMotion = false;
  });

  /**
   * Scenario: a new best effort marks the trophy with a gold shine.
   * Expected behaviour: the shine sweeps across what it wraps, and holds the static gold
   * with no sweep when the athlete has asked for reduced motion.
   */

  it('sweeps across its child over the loop', async () => {
    jest.useFakeTimers();
    try {
      await mountShine();
      const start = sweepOffset();

      await act(() => advanceAnimationByTime(duration.loop / 2));

      expect(sweepOffset()).not.toBe(start);
    } finally {
      jest.useRealTimers();
    }
  });

  it('starts no loop with reduce motion on, and still draws the gold ground', async () => {
    mockReduceMotion = true;
    await mountShine();

    expect(screen.queryByTestId('shine-sweep')).toBeNull();
    expect(screen.getByTestId('shine')).toBeTruthy();
  });
});
