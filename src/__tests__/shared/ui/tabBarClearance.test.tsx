/**
 * Scenario: the tab bar draws only inside the tabs group, and the system navigation bar or home
 * indicator draws under every screen. Every view that meets the bottom edge reads its clearance
 * from one place, which knows both and whether a safe area above it already took the inset.
 *
 * Expected behaviour: a route in the tabs group clears the bar and the inset under it; a stack
 * route clears the inset with a floor on a phone that reports none; an inset a safe area already
 * took is never added twice; a scroll view that lets iOS inset it adds the inset on Android only.
 */

import { type ReactNode } from 'react';
import { Platform } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { spacing } from '@/theme';
import { ScreenSafeAreaView } from '@/shared/ui/ScreenSafeAreaView';
import { TAB_BAR_SAFE_PADDING, useBottomClearance } from '@/shared/ui/tabBarClearance';

let mockSegments: string[] = [];

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useSegments: () => mockSegments,
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  useScreenSafeAreaEdges: () => ['top', 'bottom', 'left', 'right'],
}));

function withInset(bottom: number, inSafeArea = false) {
  return function Wrapper({ children }: { children: ReactNode }) {
    const insets = { top: 0, left: 0, right: 0, bottom };
    return (
      <SafeAreaInsetsContext.Provider value={insets}>
        {inSafeArea ? <ScreenSafeAreaView>{children}</ScreenSafeAreaView> : children}
      </SafeAreaInsetsContext.Provider>
    );
  };
}

async function clearance(bottom: number, inSafeArea = false) {
  const hook = await renderHook(() => useBottomClearance(), {
    wrapper: withInset(bottom, inSafeArea),
  });
  return hook.result.current;
}

const platform = Platform.OS;
afterEach(() => {
  Platform.OS = platform;
});

describe('useBottomClearance', () => {
  it('clears the tab bar and the inset under it on a tab screen', async () => {
    mockSegments = ['(tabs)', 'map'];
    expect(await clearance(48)).toBe(TAB_BAR_SAFE_PADDING + 48);
    expect(await clearance(0)).toBe(TAB_BAR_SAFE_PADDING);
  });

  it('adds nothing a screen safe area already took, only what the floor still owes', async () => {
    mockSegments = ['record'];
    expect(await clearance(34, true)).toBe(0);
    expect(await clearance(0, true)).toBe(spacing.md);
    mockSegments = ['(tabs)', 'map'];
    expect(await clearance(48, true)).toBe(TAB_BAR_SAFE_PADDING);
  });
});
