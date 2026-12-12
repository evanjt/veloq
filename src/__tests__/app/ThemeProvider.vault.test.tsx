import React, { act, memo, useEffect } from 'react';
import { render } from '@testing-library/react-native';
import { Text, type ColorSchemeName, AccessibilityInfo, Platform } from 'react-native';
import { Freeze } from 'react-freeze';
import {
  setThemePreference,
  useResolvedColorScheme,
  useOpaqueChromeStore,
  watchOpaqueChrome,
} from '@/shared/app/ThemeProvider';
import { useTheme } from '@/shared/app/useTheme';
import { useChartColors } from '@/shared/charts/useChartColors';
import { colors, darkColors } from '@/theme/colors';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('react-native/Libraries/Utilities/useColorScheme', () =>
  require('../__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useColorScheme',
    [
      () => {
        const { useSyncExternalStore } = require('react');
        return {
          ...jest.requireActual('react-native/Libraries/Utilities/useColorScheme'),
          __esModule: true,
          default: function useMockColorScheme() {
            return useSyncExternalStore(
              (listener: () => void) => {
                mockSystemListeners.add(listener);
                return () => mockSystemListeners.delete(listener);
              },
              () => mockSystemScheme
            );
          },
        };
      },
      () => jest.requireActual('react-native/Libraries/Utilities/useColorScheme'),
    ]
  )
);

let mockSystemScheme: 'light' | 'dark' = 'light';

const mockSystemListeners = new Set<() => void>();

function mockSetSystemScheme(scheme: 'light' | 'dark'): void {
  mockSystemScheme = scheme;
  mockSystemListeners.forEach((listener) => listener());
}

type Scheme = NonNullable<ColorSchemeName>;

interface Ledger {
  mounts: Record<string, number>;
  commits: Record<string, Scheme[]>;
}

let ledger: Ledger;

function useLedger(name: string, scheme: Scheme): void {
  // Every commit of a probe, in order. A render that React discards never
  // reaches an effect, so this is what was painted and not what was computed.
  useEffect(() => {
    (ledger.commits[name] ??= []).push(scheme);
  });
  useEffect(() => {
    ledger.mounts[name] = (ledger.mounts[name] ?? 0) + 1;
  }, [name]);
}

function ThemeHookProbe() {
  const theme = useTheme();
  const scheme: Scheme = theme.isDark ? 'dark' : 'light';
  useLedger('useTheme', scheme);
  return <Text testID="useTheme">{`${scheme}:${theme.colors.background}`}</Text>;
}

function ChartColorsProbe() {
  const chart = useChartColors();
  const scheme: Scheme = chart.fitness === darkColors.fitness ? 'dark' : 'light';
  useLedger('useChartColors', scheme);
  return <Text testID="useChartColors">{scheme}</Text>;
}

function BareSchemeProbe() {
  const scheme = useResolvedColorScheme();
  useLedger('useResolvedColorScheme', scheme);
  return <Text testID="useResolvedColorScheme">{scheme}</Text>;
}

const MemoSchemeProbe = memo(function MemoSchemeProbe() {
  const scheme = useResolvedColorScheme();
  useLedger('memo', scheme);
  return <Text testID="memo">{scheme}</Text>;
});

const PROBES = ['useTheme', 'useChartColors', 'useResolvedColorScheme', 'memo'] as const;

function Tab({ frozen }: { frozen: boolean }) {
  return (
    <Freeze freeze={frozen}>
      <ThemeHookProbe />
      <ChartColorsProbe />
      <BareSchemeProbe />
      <MemoSchemeProbe />
    </Freeze>
  );
}

const painted = (api: Awaited<ReturnType<typeof render>>, scheme: Scheme) => {
  const background = scheme === 'dark' ? darkColors.surfacePage : colors.surfacePage;
  expect(api.getByTestId('useTheme').props.children).toBe(`${scheme}:${background}`);
  for (const name of PROBES.filter((n) => n !== 'useTheme')) {
    expect(api.getByTestId(name).props.children).toBe(scheme);
  }
};

const lastCommit = (name: string) => ledger.commits[name]?.at(-1);

async function setPreference(preference: 'system' | 'light' | 'dark'): Promise<void> {
  await act(async () => {
    await setThemePreference(preference);
  });
}

type Listener = (enabled: boolean) => void;

const listeners = new Map<string, Listener>();

const originalOS = Platform.OS;

function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}

function preferOpaque() {
  return useOpaqueChromeStore.getState().preferOpaqueChrome;
}

let stop: (() => void) | null = null;

afterAll(settleVariants);

describe('frozenThemeThaw', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('react-native/Libraries/Utilities/useColorScheme', 0);
  });

  /**
   * Scenario: react-native-screens keeps an offscreen tab inside a `Freeze`
   * from react-freeze, which suspends the subtree instead of unmounting it.
   * Every theme reader is a hook that subscribes to the preference store or to
   * the system colour scheme.
   *
   * Expected behaviour: a colour-scheme flip while the subtree is frozen commits
   * nothing inside it, and at thaw every reader paints the scheme in force at
   * that moment without having mounted a second time.
   */

  beforeEach(async () => {
    ledger = { mounts: {}, commits: {} };
    mockSystemScheme = 'light';
    await setPreference('light');
  });

  describe('a frozen subtree and a colour-scheme flip', () => {
    it('flips a subtree that is not frozen at once (control)', async () => {
      const api = await render(<Tab frozen={false} />);
      painted(api, 'light');

      await setPreference('dark');

      painted(api, 'dark');
      for (const name of PROBES) {
        expect(lastCommit(name)).toBe('dark');
        expect(ledger.mounts[name]).toBe(1);
      }
    });

    it('commits nothing while frozen, then paints the new scheme at thaw without remounting', async () => {
      const api = await render(<Tab frozen={false} />);
      await api.rerender(<Tab frozen />);
      const commitsBefore = Object.fromEntries(PROBES.map((n) => [n, ledger.commits[n]?.length]));

      await setPreference('dark');

      for (const name of PROBES) {
        expect(ledger.commits[name]?.length).toBe(commitsBefore[name]);
        expect(lastCommit(name)).toBe('light');
      }

      await api.rerender(<Tab frozen={false} />);

      painted(api, 'dark');
      for (const name of PROBES) {
        expect(lastCommit(name)).toBe('dark');
        expect(ledger.mounts[name]).toBe(1);
      }
    });

    it('shows no stale scheme after two flips that end where they began', async () => {
      const api = await render(<Tab frozen={false} />);
      await api.rerender(<Tab frozen />);

      await setPreference('dark');
      await setPreference('light');
      await api.rerender(<Tab frozen={false} />);

      painted(api, 'light');
      for (const name of PROBES) {
        expect(lastCommit(name)).toBe('light');
        expect(ledger.mounts[name]).toBe(1);
      }
    });

    it('follows the system scheme at thaw when the preference is system', async () => {
      await setPreference('system');
      const api = await render(<Tab frozen={false} />);
      painted(api, 'light');
      await api.rerender(<Tab frozen />);
      const commitsBefore = Object.fromEntries(PROBES.map((n) => [n, ledger.commits[n]?.length]));

      await act(() => mockSetSystemScheme('dark'));

      for (const name of PROBES) {
        expect(ledger.commits[name]?.length).toBe(commitsBefore[name]);
      }

      await api.rerender(<Tab frozen={false} />);

      painted(api, 'dark');
      for (const name of PROBES) {
        expect(lastCommit(name)).toBe('dark');
        expect(ledger.mounts[name]).toBe(1);
      }
    });

    it('ignores a system flip at thaw when the preference is explicit', async () => {
      const api = await render(<Tab frozen={false} />);
      await api.rerender(<Tab frozen />);

      await act(() => mockSetSystemScheme('dark'));
      await api.rerender(<Tab frozen={false} />);

      painted(api, 'light');
      for (const name of PROBES) {
        expect(ledger.mounts[name]).toBe(1);
      }
    });
  });
});

describe('opaqueChrome', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 1);
    useVariant('react-native/Libraries/Utilities/useColorScheme', 1);
  });

  /**
   * Scenario: an athlete turns on Reduce Transparency or Increase Contrast on
   * iOS, or high-contrast text on Android, so translucent chrome over a map or a
   * scrolling list loses the contrast it borrows from what is beneath it.
   *
   * Expected behaviour: the theme reads those settings once, follows their
   * changes, and exposes one flag asking chrome to draw opaque. A platform that
   * cannot answer leaves the flag off rather than throwing.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((
      event: string,
      handler: Listener
    ) => {
      listeners.set(event, handler);
      return { remove: () => listeners.delete(event) };
    }) as never);
    jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, 'isDarkerSystemColorsEnabled').mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, 'isHighTextContrastEnabled').mockResolvedValue(false);
  });

  afterEach(() => {
    stop?.();
    stop = null;
    Platform.OS = originalOS;
    jest.restoreAllMocks();
  });

  describe('opaque chrome preference on iOS', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    beforeEach(() => {
      Platform.OS = 'ios';
    });

    it('is off with every setting off', async () => {
      stop = watchOpaqueChrome();
      await settle();

      expect(preferOpaque()).toBe(false);
    });

    it('turns on with Reduce Transparency', async () => {
      jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(true);

      stop = watchOpaqueChrome();
      await settle();

      expect(preferOpaque()).toBe(true);
    });

    it('turns on with Increase Contrast', async () => {
      jest.spyOn(AccessibilityInfo, 'isDarkerSystemColorsEnabled').mockResolvedValue(true);

      stop = watchOpaqueChrome();
      await settle();

      expect(preferOpaque()).toBe(true);
    });

    it('follows the setting when it changes while the app runs', async () => {
      stop = watchOpaqueChrome();
      await settle();

      listeners.get('reduceTransparencyChanged')?.(true);
      expect(preferOpaque()).toBe(true);

      listeners.get('darkerSystemColorsChanged')?.(true);
      listeners.get('reduceTransparencyChanged')?.(false);
      expect(preferOpaque()).toBe(true);

      listeners.get('darkerSystemColorsChanged')?.(false);
      expect(preferOpaque()).toBe(false);
    });

    it('keeps a change heard before the first read resolves', async () => {
      let resolveRead: (on: boolean) => void = () => {};
      jest
        .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
        .mockReturnValue(new Promise<boolean>((resolve) => (resolveRead = resolve)));

      stop = watchOpaqueChrome();
      listeners.get('reduceTransparencyChanged')?.(true);
      resolveRead(false);
      await settle();

      expect(preferOpaque()).toBe(true);
    });

    it('stays off when the platform cannot answer', async () => {
      jest
        .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
        .mockRejectedValue(new Error('unavailable'));

      stop = watchOpaqueChrome();
      await settle();

      expect(preferOpaque()).toBe(false);
    });

    it('subscribes once however many times it is started', async () => {
      stop = watchOpaqueChrome();
      watchOpaqueChrome();
      await settle();

      expect(AccessibilityInfo.isReduceTransparencyEnabled).toHaveBeenCalledTimes(1);
      expect(AccessibilityInfo.addEventListener).toHaveBeenCalledTimes(2);
    });
  });

  describe('opaque chrome preference on Android', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    beforeEach(() => {
      Platform.OS = 'android';
    });

    it('turns on with high-contrast text', async () => {
      jest.spyOn(AccessibilityInfo, 'isHighTextContrastEnabled').mockResolvedValue(true);

      stop = watchOpaqueChrome();
      await settle();

      expect(preferOpaque()).toBe(true);
    });

    it('follows high-contrast text when it changes', async () => {
      stop = watchOpaqueChrome();
      await settle();

      listeners.get('highTextContrastChanged')?.(true);
      expect(preferOpaque()).toBe(true);

      listeners.get('highTextContrastChanged')?.(false);
      expect(preferOpaque()).toBe(false);
    });

    it('reads none of the iOS-only settings', async () => {
      stop = watchOpaqueChrome();
      await settle();

      expect(AccessibilityInfo.isReduceTransparencyEnabled).not.toHaveBeenCalled();
      expect(AccessibilityInfo.isDarkerSystemColorsEnabled).not.toHaveBeenCalled();
      expect([...listeners.keys()]).toEqual(['highTextContrastChanged']);
    });
  });
});
