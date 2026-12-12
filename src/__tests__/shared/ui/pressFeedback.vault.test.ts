import type { PressableStateCallbackType } from 'react-native';
import { Platform } from 'react-native';
import { opacity } from '@/theme';
import { PRESS_OPACITY, pressedOpacity } from '@/shared/ui/pressFeedback';

const state = (pressed: boolean) => ({ pressed }) as PressableStateCallbackType;

function load(os: 'android' | 'ios') {
  jest.resetModules();
  const actual = jest.requireActual('react-native/Libraries/Utilities/Platform');
  jest.doMock('react-native/Libraries/Utilities/Platform', () => ({
    ...actual,
    __esModule: true,
    default: {
      ...actual.default,
      OS: os,
      select: (spec: Record<string, unknown>) => (os in spec ? spec[os] : spec.default),
    },
  }));
  return require('@/shared/ui/pressFeedback') as typeof import('@/shared/ui/pressFeedback');
}

describe('pressFeedback', () => {
  /**
   * Scenario: on Android a press styled with `pressable()` changed nothing on
   * screen, because the helper dims on iOS only and the ripple is a prop a call
   * site has to pass beside it.
   *
   * Expected behaviour: on Android the shared ripple is defined and the helper
   * adds no opacity, so the ripple is the feedback; on iOS there is no ripple and
   * a press fades.
   */

  // Only `pressed` bears on the style, whatever else the state type carries.

  afterEach(() => jest.dontMock('react-native/Libraries/Utilities/Platform'));

  it('gives Android a ripple and no opacity change', () => {
    const { pressRipple, pressable } = load('android');

    expect(pressRipple).toEqual({ borderless: false });
    expect(pressable()(state(true))).toEqual([undefined, null]);
  });

  it('gives a control drawn with an opacity of its own no fade on Android', () => {
    const { pressedOpacity } = load('android');

    expect(pressedOpacity(true)).toBe(1);
    expect(pressedOpacity(false)).toBe(1);
  });

  it('fades a control drawn with an opacity of its own to the press step on iOS', () => {
    const { pressedOpacity, PRESS_OPACITY } = load('ios');

    expect(pressedOpacity(true)).toBe(PRESS_OPACITY);
    expect(pressedOpacity(false)).toBe(1);
  });

  it('gives iOS a fade and no ripple', () => {
    const { pressRipple, pressable, PRESS_OPACITY } = load('ios');

    expect(pressRipple).toBeUndefined();
    expect(pressable()(state(true))).toEqual([undefined, { opacity: PRESS_OPACITY }]);
    expect(pressable()(state(false))).toEqual([undefined, null]);
  });
});

/**
 * Scenario: alpha was written at thirty values, and the iOS press fade had two
 * owners that could drift apart.
 *
 * Expected behaviour: the opacity token holds the guide's seven steps, and
 * every press fade reads the pressed step.
 */

describe('the opacity token', () => {
  it('holds the seven steps of the ladder', () => {
    expect({
      tint1: opacity.tint1,
      tint2: opacity.tint2,
      tint3: opacity.tint3,
      tint4: opacity.tint4,
      dim: opacity.dim,
      disabled: opacity.disabled,
      pressed: opacity.pressed,
    }).toEqual({
      tint1: 0.06,
      tint2: 0.12,
      tint3: 0.18,
      tint4: 0.3,
      dim: 0.4,
      disabled: 0.5,
      pressed: 0.7,
    });
  });

  it('gives the press fade one value, the pressed step', () => {
    const os = Platform.OS;
    Platform.OS = 'ios';
    try {
      expect(PRESS_OPACITY).toBe(opacity.pressed);
      expect(pressedOpacity(true)).toBe(opacity.pressed);
      expect(pressedOpacity(false)).toBe(1);
    } finally {
      Platform.OS = os;
    }
  });
});
