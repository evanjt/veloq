/**
 * Scenario: About showed the version alone while the settings footer named
 * the commit, so the two screens described one build differently.
 *
 * Expected behaviour: About carries the version line, with the commit when the build has one,
 * and five taps on it unlock the developer rows.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import AboutScreen from '@/app/about';
import { useDebugStore } from '@/features/settings/stores/DebugStore';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

const mockExpoConfig: { version: string; extra: Record<string, unknown> } = {
  version: '0.9.3',
  extra: {},
};
jest.mock('expo-constants', () => ({
  ...jest.requireActual('expo-constants'),
  __esModule: true,
  default: {
    get expoConfig() {
      return mockExpoConfig;
    },
  },
}));

describe('the About version line', () => {
  it('names the commit the build was made from', async () => {
    mockExpoConfig.extra = { buildCommit: 'c0ffee123' };
    const { getByText } = await render(<AboutScreen />);
    expect(getByText(/0\.9\.3 \(c0ffee123\)/)).toBeTruthy();
  });

  it('names the whole version line to a screen reader', async () => {
    mockExpoConfig.extra = { buildCommit: 'a8f276dff' };
    const { getByRole } = await render(<AboutScreen />);
    expect(getByRole('button', { name: /0\.9\.3/ }).props.accessibilityLabel).toBe(
      'about.version 0.9.3 (a8f276dff)'
    );
  });

  it('unlocks the debug switch after five taps and not four', async () => {
    useDebugStore.setState({ unlocked: false, enabled: false });
    mockExpoConfig.extra = {};
    const { getByRole, queryByTestId } = await render(<AboutScreen />);
    const version = getByRole('button', { name: /0\.9\.3/ });

    for (let i = 0; i < 4; i++) await fireEvent.press(version);
    expect(queryByTestId('settings-debug-switch')).toBeNull();

    await fireEvent.press(version);
    expect(queryByTestId('settings-debug-switch')).toBeTruthy();
  });

  it('is the version alone when the build carries no stamp', async () => {
    mockExpoConfig.extra = {};
    const { getByText, queryByText } = await render(<AboutScreen />);
    expect(getByText(/0\.9\.3/)).toBeTruthy();
    expect(queryByText(/0\.9\.3 \(/)).toBeNull();
  });
});
