import { Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import { UnlockTrack } from '@/features/recording/components/UnlockTrack';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('@/features/recording/components/GpsSignalIndicator', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/components/GpsSignalIndicator',
    [
      () => ({
        GpsSignalIndicator: () => null,
      }),
      () => jest.requireActual('@/features/recording/components/GpsSignalIndicator'),
    ]
  )
);

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/ui/haptics',
    [
      () => jest.requireActual('@/shared/ui/haptics'),
      () => ({
        selection: jest.fn(),
        light: jest.fn(),
        medium: jest.fn(),
        success: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

jest.mock('@expo/vector-icons', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@expo/vector-icons',
    [() => ({ MaterialCommunityIcons: () => null })],
    0
  )
);

const touchHistory = {
  touchBank: [],
  numberActiveTouches: 0,
  indexOfSingleActiveTouch: -1,
  mostRecentTimeStamp: 0,
};

async function activate(testID: string, actionName = 'activate') {
  await fireEvent(screen.getByTestId(testID), 'accessibilityAction', {
    nativeEvent: { actionName },
  });
}

afterAll(settleVariants);

describe('recordingLockAccessibility', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/components/GpsSignalIndicator', 0);
    useVariant('@/shared/ui/haptics', 0);
    useVariant('react-i18next', 0);
    useVariant('@expo/vector-icons', 0);
  });

  /**
   * Scenario: the recording screen opens locked, and the slide track is the only
   * way to reach Lap, Pause and Stop. A screen reader, a switch or a keyboard
   * produces no drag.
   *
   * Expected behaviour: the track is one accessible button whose default action,
   * a double tap on iOS and activate on Android, unlocks. A touch that does not
   * travel still does not, and the padlock in the header is named for locking,
   * which is what pressing it does.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('the unlock track', () => {
    describe('on Android', () => {
      beforeEach(() => {
        jest.replaceProperty(Platform, 'OS', 'android');
      });

      it('unlocks once when a screen reader activates it', async () => {
        const onUnlock = jest.fn();
        await render(<UnlockTrack onUnlock={onUnlock} />);

        await activate('unlock-track');

        expect(onUnlock).toHaveBeenCalledTimes(1);
      });

      it('takes a repeated activation inside the reset window as the same unlock', async () => {
        const onUnlock = jest.fn();
        await render(<UnlockTrack onUnlock={onUnlock} />);

        await activate('unlock-track');
        await activate('unlock-track');
        expect(onUnlock).toHaveBeenCalledTimes(1);

        await act(() => {
          jest.advanceTimersByTime(300);
        });
        await activate('unlock-track');
        expect(onUnlock).toHaveBeenCalledTimes(2);
      });
    });

    describe('on iOS', () => {
      beforeEach(() => {
        jest.replaceProperty(Platform, 'OS', 'ios');
      });

      it('unlocks once on a VoiceOver double tap', async () => {
        const onUnlock = jest.fn();
        await render(<UnlockTrack onUnlock={onUnlock} />);

        await fireEvent(screen.getByTestId('unlock-track'), 'accessibilityTap');

        expect(onUnlock).toHaveBeenCalledTimes(1);
      });

      it('lists no activate entry in the Actions menu', async () => {
        await render(<UnlockTrack onUnlock={jest.fn()} />);

        expect(screen.getByTestId('unlock-track').props.accessibilityActions).toBeUndefined();
      });
    });

    it('does not unlock on a touch that does not travel', async () => {
      const onUnlock = jest.fn();
      await render(<UnlockTrack onUnlock={onUnlock} />);
      await fireEvent(screen.getByTestId('unlock-track'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 56 } },
      });
      const handle = screen.getByTestId('unlock-track-handle');

      await fireEvent(handle, 'responderGrant', { touchHistory, nativeEvent: {} });
      await fireEvent(handle, 'responderRelease', { touchHistory, nativeEvent: {} });

      expect(onUnlock).not.toHaveBeenCalled();
    });

    it('still unlocks on a slide past the threshold', async () => {
      const onUnlock = jest.fn();
      await render(<UnlockTrack onUnlock={onUnlock} />);
      await fireEvent(screen.getByTestId('unlock-track'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 56 } },
      });
      const handle = screen.getByTestId('unlock-track-handle');
      const touchAt = (pageX: number, timeStamp: number) => ({
        touchActive: true,
        startPageX: 0,
        startPageY: 0,
        startTimeStamp: 0,
        currentPageX: pageX,
        currentPageY: 0,
        currentTimeStamp: timeStamp,
        previousPageX: 0,
        previousPageY: 0,
        previousTimeStamp: 0,
      });
      const historyAt = (pageX: number, timeStamp: number) => ({
        touchBank: [touchAt(pageX, timeStamp)],
        numberActiveTouches: 1,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: timeStamp,
      });

      await fireEvent(handle, 'responderGrant', { touchHistory: historyAt(0, 1), nativeEvent: {} });
      await fireEvent(handle, 'responderMove', {
        touchHistory: historyAt(300, 2),
        nativeEvent: {},
      });
      await fireEvent(handle, 'responderRelease', {
        touchHistory: historyAt(300, 3),
        nativeEvent: {},
      });

      expect(onUnlock).toHaveBeenCalledTimes(1);
    });
  });
});
