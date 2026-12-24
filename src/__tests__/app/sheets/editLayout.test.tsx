/**
 * Scenario: the athlete taps Done or Reset to default on the layout editor while the engine
 * refuses the write (busy past its timeout, suspended, out of space).
 *
 * Expected behaviour: the press does not throw, the not-saved notice is raised and the sheet
 * stays open with the request unresolved.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import EditLayoutSheet from '@/app/sheets/edit-layout';
import { openSheet } from '@/shared/app/sheetRequest';
import { watchRefusedSettings } from '@/shared/app/refusedSettingNotice';

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { request?: string } = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@expo/vector-icons', () =>
  require('@/__tests__/__shared__/setupStandIns').vectorIconsStandIn()
);

const mockGuard = jest.fn();
jest.mock('@/shared/app/useDiscardGuard', () => ({
  useDiscardGuard: (dirty: boolean) => mockGuard(dirty),
}));

const mockShowNotice = jest.fn();
jest.mock('@/shared/ui/Notice', () => ({
  ...jest.requireActual('@/shared/ui/Notice'),
  showNotice: (...a: unknown[]) => mockShowNotice(...a),
}));

const { settings } = jest.requireMock('veloqrs') as { settings: Record<string, jest.Mock> };

async function open() {
  const result = openSheet('sheets/edit-layout', {
    screen: 'fitness',
    title: 'Layout',
    blocks: [
      { id: 'a', shown: true },
      { id: 'b', shown: true },
    ],
    labels: { a: 'A', b: 'B' },
  } as never);
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  await render(<EditLayoutSheet />);
  return { result };
}

let stopWatching: () => void;
beforeEach(() => {
  jest.clearAllMocks();
  settings.setScreenLayout = jest.fn(() => {
    throw new Error('database is locked');
  });
  settings.resetScreenLayout = jest.fn(() => {
    throw new Error('database is locked');
  });
  stopWatching = watchRefusedSettings();
});
afterEach(() => stopWatching());

describe('edit layout sheet when the engine refuses the write', () => {
  it('Done raises the not-saved notice and keeps the sheet open', async () => {
    const { result } = await open();
    fireEvent.press(screen.getByTestId('edit-layout-a-down'));
    let settled = false;
    void result.then(() => (settled = true));

    await act(async () => {
      fireEvent.press(screen.getByTestId('edit-layout-save'));
    });

    expect(settings.setScreenLayout).toHaveBeenCalled();
    expect(mockShowNotice).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
  });

  it('Reset to default raises the not-saved notice and keeps the sheet open', async () => {
    const { result } = await open();
    let settled = false;
    void result.then(() => (settled = true));

    await act(async () => {
      fireEvent.press(screen.getByTestId('edit-layout-reset'));
    });

    expect(settings.resetScreenLayout).toHaveBeenCalled();
    expect(mockShowNotice).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
  });
});

describe('edit layout sheet discard guard', () => {
  it('holds back once the arrangement is changed and not before', async () => {
    await open();
    expect(mockGuard).toHaveBeenLastCalledWith(false);

    fireEvent.press(screen.getByTestId('edit-layout-a-down'));

    expect(mockGuard).toHaveBeenLastCalledWith(true);
  });
});
