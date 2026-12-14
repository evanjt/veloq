/**
 * Scenario: a fresh install, with no experimental choices made, follows a link to
 * the linked devices screen.
 *
 * Expected behaviour: the screen shows with its link action, and nothing leaves.
 */
import React from 'react';
import { render } from '@testing-library/react-native';
import LinkedDevicesScreen from '@/app/linked-devices';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { goBack } from '@/shared/app/navigation';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => {}),
  removeSetting: jest.fn(async () => {}),
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  goBack: jest.fn(),
}));

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

beforeEach(() => jest.clearAllMocks());

describe('the linked devices screen on a fresh install', () => {
  it('shows the screen and its link action without any experimental choice', async () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    const screen = await render(<LinkedDevicesScreen />);
    expect(goBack).not.toHaveBeenCalled();
    expect(screen.getByTestId('linked-devices-screen')).toBeTruthy();
    expect(screen.getByTestId('remote-link-link')).toBeTruthy();
  });
});
