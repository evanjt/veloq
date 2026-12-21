import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { Gesture } from 'react-native-gesture-handler';
import { RpeSlider } from '@/features/recording/components/RpeSlider';
import { colors } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({ useTheme: () => theme }),
  ])
);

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

const theme = { isDark: false };

afterAll(settleVariants);

describe('rpeSliderAdjustable', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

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

  describe('RpeSlider', () => {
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
});
