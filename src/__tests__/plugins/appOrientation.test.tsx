import { act, renderHook } from '@testing-library/react-native';
import { OrientationLock, lockAsync } from 'expo-screen-orientation';
import { appOrientationLock, useAppOrientation } from '@/shared/app/appOrientation';
import { mapSheetPanelWidth } from '@/shared/app/screenHeaders';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('expo-screen-orientation', () =>
  require('../__shared__/moduleVariants').variants('expo-screen-orientation', [
    () => ({
      ...jest.requireActual('expo-screen-orientation'),
      lockAsync: jest.fn(() => Promise.resolve()),
    }),
    () => jest.requireActual('expo-screen-orientation'),
  ])
);

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('../__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => {
          const size = require('react').useSyncExternalStore(
            (listener: () => void) => {
              mockWindow.listeners.add(listener);
              return () => mockWindow.listeners.delete(listener);
            },
            () => mockWindow.size
          );
          return { ...size, scale: 3, fontScale: 1 };
        },
      }),
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
    ]
  )
);

const mockWindow = {
  size: { width: 466, height: 678 },
  listeners: new Set<() => void>(),
  resize(size: { width: number; height: number }) {
    this.size = size;
    this.listeners.forEach((listener) => listener());
  },
};

const FOLDED = { width: 466, height: 678 };

const PHONE_ON_ITS_SIDE = { width: 852, height: 393 };

const UNFOLDED_UPRIGHT = { width: 669, height: 951 };

const UNFOLDED_ON_ITS_SIDE = { width: 951, height: 669 };

const lock = lockAsync as jest.Mock;

type PluginEntry = string | [string, Record<string, unknown>];

const appConfig = JSON.parse(readFileSync(join(__dirname, '../../../app.json'), 'utf8')) as {
  expo: {
    orientation: string;
    plugins: PluginEntry[];
    ios: { infoPlist: { UISupportedInterfaceOrientations?: string[] } };
  };
};

function pluginConfig(name: string): Record<string, unknown> | undefined {
  const entry = appConfig.expo.plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === name
  );
  return Array.isArray(entry) ? entry[1] : undefined;
}

afterAll(settleVariants);

describe('appOrientation', () => {
  beforeAll(() => {
    useVariant('expo-screen-orientation', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
  });

  /**
   * Scenario: the app launches locked to portrait, and a foldable's unfolded display is meant to turn
   * with the hand. The Info.plist cannot unlock one display only, so the app asks at runtime.
   *
   * Expected behaviour: a regular-width window on iOS unlocks every orientation, a compact window
   * is locked to portrait, and only a change of window class asks again. A compact phone turned
   * into landscape for the full-screen plot stays compact and so is never locked back to portrait
   * under the plot.
   */

  beforeEach(() => {
    lock.mockClear();
    mockWindow.size = FOLDED;
  });

  describe('appOrientationLock', () => {
    it.each([
      ['a compact window', 'ios', FOLDED, OrientationLock.PORTRAIT_UP],
      ['a phone on its side', 'ios', PHONE_ON_ITS_SIDE, OrientationLock.PORTRAIT_UP],
      ['an unfolded display upright', 'ios', UNFOLDED_UPRIGHT, OrientationLock.ALL],
      ['an unfolded display on its side', 'ios', UNFOLDED_ON_ITS_SIDE, OrientationLock.ALL],
      ['a wide Android window', 'android', UNFOLDED_UPRIGHT, null],
    ])('gives %s its lock', (_name, os, window, expected) => {
      expect(appOrientationLock(os, window)).toBe(expected);
    });
  });

  describe('the unfolded display in both poses', () => {
    it.each([
      ['upright', UNFOLDED_UPRIGHT, 360],
      ['on its side', UNFOLDED_ON_ITS_SIDE, 380],
    ])('docks a side panel and leaves the map a phone-width pane %s', (_pose, window, panel) => {
      expect(mapSheetPanelWidth(window)).toBe(panel);
      expect(window.width - panel).toBeGreaterThanOrEqual(300);
    });

    it('raising the panel threshold past the upright width would lock the display to portrait', () => {
      expect(mapSheetPanelWidth(UNFOLDED_UPRIGHT)).not.toBeNull();
      expect(appOrientationLock('ios', UNFOLDED_UPRIGHT)).toBe(OrientationLock.ALL);
    });
  });

  describe('useAppOrientation', () => {
    it('locks a compact window to portrait on mount and unlocks it as the display unfolds', () => {
      renderHook(() => useAppOrientation('ios'));
      expect(lock.mock.calls).toEqual([[OrientationLock.PORTRAIT_UP]]);

      act(() => mockWindow.resize(UNFOLDED_UPRIGHT));
      expect(lock.mock.calls.at(-1)).toEqual([OrientationLock.ALL]);

      act(() => mockWindow.resize(FOLDED));
      expect(lock.mock.calls.at(-1)).toEqual([OrientationLock.PORTRAIT_UP]);
    });

    it('asks nothing again while the display turns between its two unfolded poses', () => {
      mockWindow.size = UNFOLDED_UPRIGHT;
      renderHook(() => useAppOrientation('ios'));
      expect(lock).toHaveBeenCalledTimes(1);

      act(() => mockWindow.resize(UNFOLDED_ON_ITS_SIDE));
      act(() => mockWindow.resize(UNFOLDED_UPRIGHT));

      expect(lock).toHaveBeenCalledTimes(1);
    });

    it('leaves a phone turned into landscape for the plot alone', () => {
      mockWindow.size = { width: 393, height: 852 };
      renderHook(() => useAppOrientation('ios'));
      lock.mockClear();

      act(() => mockWindow.resize(PHONE_ON_ITS_SIDE));

      expect(lock).not.toHaveBeenCalled();
    });

    it('requests nothing on Android, whose manifest and opt-out already decide', () => {
      mockWindow.size = UNFOLDED_UPRIGHT;
      renderHook(() => useAppOrientation('android'));
      expect(lock).not.toHaveBeenCalled();
    });
  });
});

vaultDescribe('appOrientation', () => {
  beforeAll(() => {
    useVariant('expo-screen-orientation', 1);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
  });

  /**
   * Scenario: the app is laid out for portrait only, apart from the full-screen
   * chart, which locks landscape at runtime.
   *
   * Expected behaviour: `app.json` pins portrait on both platforms. The
   * `orientation` key alone is enough for Android, where the config plugin writes
   * `android:screenOrientation`, but iOS reads
   * `EXDefaultScreenOrientationMask` from the `expo-screen-orientation` plugin
   * ahead of `UISupportedInterfaceOrientations`, so that key has to move with it.
   * Either one drifting back on its own leaves a platform rotating.
   *
   * The iOS Info.plist lists every orientation, since a foldable's unfolded display turns with the
   * hand and the plist cannot say that for one display. The launch mask and the runtime lock in
   * `useAppOrientation` keep every other window in portrait.
   */

  describe('app.json orientation', () => {
    it('pins portrait for Android and the Info.plist orientations', () => {
      expect(appConfig.expo.orientation).toBe('portrait');
    });

    it('pins portrait for the iOS default orientation mask', () => {
      expect(pluginConfig('expo-screen-orientation')).toEqual({
        initialOrientation: 'PORTRAIT_UP',
      });
    });

    it('lets the iOS Info.plist offer every orientation for the runtime lock to narrow', () => {
      expect(appConfig.expo.ios.infoPlist.UISupportedInterfaceOrientations).toEqual([
        'UIInterfaceOrientationPortrait',
        'UIInterfaceOrientationPortraitUpsideDown',
        'UIInterfaceOrientationLandscapeLeft',
        'UIInterfaceOrientationLandscapeRight',
      ]);
    });

    it('keeps the tablet target working rather than dropping it', () => {
      const ios = (appConfig.expo as unknown as { ios: Record<string, unknown> }).ios;
      expect(ios.supportsTablet).toBe(true);
    });
  });
});
