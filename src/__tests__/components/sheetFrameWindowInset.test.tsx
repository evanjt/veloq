/**
 * Scenario: the Android form sheet reports no bottom safe-area inset to its own content, while the
 * window the sheet runs under has a gesture bar. The Cancel and Done footer, drawn inside the
 * scroll content, then ends under the bar.
 *
 * Expected behaviour: the frame pads by the device's bottom inset, read from the window, so the
 * footer clears the bar whatever the sheet's own inset reads.
 */
import React from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { SheetFrame } from '@/shared/ui/SheetFrame';

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  useWindowInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
});

it('pads an Android sheet by the window bottom inset when the sheet reads none', async () => {
  Platform.OS = 'android';
  await render(
    <SheetFrame name="sheets/smoothing">
      <Text>body</Text>
    </SheetFrame>
  );
  const style = StyleSheet.flatten(screen.getByTestId('sheet-frame').props.style);
  expect(style.paddingBottom).toBe(24);
});
