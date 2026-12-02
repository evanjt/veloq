/**
 * Scenario: the effort control on a finished strength session, reached by a
 * screen reader, a switch or a finger that lands on the track.
 *
 * Expected behaviour: the track is one adjustable element that names its value
 * and band, steps by one inside 1 to 10, draws its value text in an ink rather
 * than in the band hue, and follows a drag by how far the finger moved, so a
 * nudge from the thumb stays near where it started. A vertical drag falls
 * through to the scroll view, and a drag the scroll view takes back commits
 * nothing.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { StyleSheet } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';

import { RpeSlider } from '@/features/recording/components/RpeSlider';
import { colors, zoneColour } from '@/theme';
import { rpeZone } from '@/features/recording/lib/rpeZone';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const TRACK_WIDTH = 270;

type Pan = ReturnType<typeof Gesture.Pan>;
type Tap = ReturnType<typeof Gesture.Tap>;
type PanHandlers = {
  onBegin?: (e: { x: number }) => void;
  onUpdate?: (e: { translationX: number }) => void;
  onEnd?: (e: object, success: boolean) => void;
};
type TapHandlers = { onEnd?: (e: { x: number }, success: boolean) => void };

let pans: Pan[] = [];
let taps: Tap[] = [];

beforeEach(() => {
  pans = [];
  taps = [];
  const realPan = Gesture.Pan.bind(Gesture);
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const gesture = realPan();
    pans.push(gesture);
    return gesture;
  });
  const realTap = Gesture.Tap.bind(Gesture);
  jest.spyOn(Gesture, 'Tap').mockImplementation(() => {
    const gesture = realTap();
    taps.push(gesture);
    return gesture;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

function slider(): Pan {
  const pan = pans[pans.length - 1];
  if (!pan) throw new Error('no pan gesture was built');
  return pan;
}

function handlersOf(pan: Pan): PanHandlers {
  return (pan as unknown as { handlers: PanHandlers }).handlers;
}

function tapHandlers(): TapHandlers {
  const tap = taps[taps.length - 1];
  if (!tap) throw new Error('no tap gesture was built');
  return (tap as unknown as { handlers: TapHandlers }).handlers;
}

function configOf(pan: Pan): Record<string, number | undefined> {
  return (pan as unknown as { config: Record<string, number | undefined> }).config;
}

async function renderSlider(value: number) {
  const onValueChange = jest.fn();
  await render(
    <RpeSlider value={value} onValueChange={onValueChange} textSecondary={colors.textSecondary} />
  );
  const track = screen.getByRole('adjustable');
  await fireEvent(track, 'layout', { nativeEvent: { layout: { width: TRACK_WIDTH, height: 32 } } });
  return { onValueChange, track };
}

async function stepAction(track: ReactTestInstance, actionName: 'increment' | 'decrement') {
  await fireEvent(track, 'accessibilityAction', { nativeEvent: { actionName } });
}

describe('RpeSlider', () => {
  vaultIt('is one adjustable element naming its value and band', async () => {
    const { track } = await renderSlider(7);
    expect(track.props.accessibilityLabel).toBe('recording.rpe');
    expect(track.props.accessibilityValue).toEqual(
      expect.objectContaining({ min: 1, max: 10, now: 7 })
    );
    expect(track.props.accessibilityValue.text).toContain('7');
    expect(track.props.accessibilityValue.text).toContain('recording.rpeLabels.veryHard');
  });

  it('steps up and down by one', async () => {
    const { onValueChange, track } = await renderSlider(7);
    await stepAction(track, 'increment');
    expect(onValueChange).toHaveBeenLastCalledWith(8);
    await stepAction(track, 'decrement');
    expect(onValueChange).toHaveBeenLastCalledWith(6);
  });

  it('stays at 10 when stepped past the top and at 1 past the bottom', async () => {
    const top = await renderSlider(10);
    await stepAction(top.track, 'increment');
    expect(top.onValueChange).not.toHaveBeenCalled();
    await screen.unmount();

    const bottom = await renderSlider(1);
    await stepAction(bottom.track, 'decrement');
    expect(bottom.onValueChange).not.toHaveBeenCalled();
  });

  vaultIt('draws the value text in an ink, never in its zone colour', async () => {
    for (const value of [1, 3, 5, 7, 10]) {
      await renderSlider(value);
      const text = screen.getByText(new RegExp(`^${value} - recording\\.rpeLabels`));
      const color = StyleSheet.flatten(text.props.style).color;
      expect(color).not.toBe(zoneColour(rpeZone(value), false));
      expect(color).toBe(colors.textPrimary);
      await screen.unmount();
    }
  });

  it('lets a vertical drag fall through to the scroll view', async () => {
    await renderSlider(7);
    const config = configOf(slider());

    expect(config.activeOffsetXStart).toBeLessThan(0);
    expect(config.activeOffsetXEnd).toBeGreaterThan(0);
    expect(config.failOffsetYStart).toBeLessThan(0);
    expect(config.failOffsetYEnd).toBeGreaterThan(0);
  });

  it('follows a drag that starts on the thumb by how far the finger moved', async () => {
    const { onValueChange } = await renderSlider(7);
    // The thumb at 7 sits two thirds along the track. The drag is measured from
    // where the touch went down, so a 30 dp nudge right reads as one step up.
    const startX = (6 / 9) * TRACK_WIDTH;
    const handlers = handlersOf(slider());
    await act(async () => {
      handlers.onBegin?.({ x: startX });
      handlers.onUpdate?.({ translationX: 30 });
      handlers.onEnd?.({}, true);
    });
    expect(onValueChange).toHaveBeenLastCalledWith(8);
  });

  it('commits nothing when the scroll view takes the drag back', async () => {
    const { onValueChange } = await renderSlider(7);
    const startX = (6 / 9) * TRACK_WIDTH;
    const handlers = handlersOf(slider());
    await act(async () => {
      handlers.onBegin?.({ x: startX });
      handlers.onUpdate?.({ translationX: -150 });
      handlers.onEnd?.({}, false);
    });
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('sets the value under a tap on the track', async () => {
    const { onValueChange } = await renderSlider(7);
    await act(async () => {
      tapHandlers().onEnd?.({ x: 30 }, true);
    });
    expect(onValueChange).toHaveBeenLastCalledWith(2);
  });
});
