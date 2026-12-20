/**
 * Scenario: the layout editor is a sheet route that stores the arrangement through the engine and
 * answers the screen that opened it.
 *
 * Expected behaviour: Done stores the arranged blocks and answers selected, Done with no change
 * stores nothing, Reset to default stores the screen's default, and Cancel stores nothing.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import EditLayoutSheet from '@/app/sheets/edit-layout';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { initialiseI18n } from '@/i18n';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockSetScreenLayout = jest.fn();
const mockResetScreenLayout = jest.fn();
let mockParams: { request?: string } = {};

jest.mock('veloqrs', () => {
  const stub = require('../__shared__/veloqrsStub');
  return stub.withOverrides({
    settings: {
      ...stub.settings,
      setScreenLayout: (...a: unknown[]) => mockSetScreenLayout(...a),
      resetScreenLayout: (...a: unknown[]) => mockResetScreenLayout(...a),
    },
  });
});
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
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));

async function open() {
  const result = openLayoutSheet({
    screen: 'section',
    title: 'Edit this screen',
    blocks: [
      { id: 'performance', shown: true, anchor: true, sportFamilies: [] },
      { id: 'calendar', shown: true, anchor: false, sportFamilies: [] },
      { id: 'history', shown: true, anchor: false, sportFamilies: [] },
    ],
    labels: { performance: 'Performance', calendar: 'Calendar', history: 'History' },
  });
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  await render(<EditLayoutSheet />);
  return result;
}

beforeAll(async () => {
  await initialiseI18n();
});
beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockSetScreenLayout.mockClear();
  mockResetScreenLayout.mockClear();
});

describe('layout editor sheet', () => {
  it('stores the arrangement on Done and answers that the layout changed', async () => {
    const result = open();
    await fireEvent.press(await screen.findByTestId('edit-layout-history-up'));
    await fireEvent.press(screen.getByTestId('edit-layout-calendar'));
    await fireEvent.press(screen.getByTestId('edit-layout-save'));

    await expect(result).resolves.toBe(true);
    expect(mockSetScreenLayout).toHaveBeenCalledWith('section', [
      { id: 'performance', shown: true },
      { id: 'history', shown: true },
      { id: 'calendar', shown: false },
    ]);
  });

  it('stores nothing on Done when the athlete changed nothing', async () => {
    const result = open();
    await fireEvent.press(await screen.findByTestId('edit-layout-save'));

    await expect(result).resolves.toBe(true);
    expect(mockSetScreenLayout).not.toHaveBeenCalled();
  });

  it('returns the screen to its default on Reset to default', async () => {
    const result = open();
    await fireEvent.press(await screen.findByTestId('edit-layout-reset'));

    await expect(result).resolves.toBe(true);
    expect(mockResetScreenLayout).toHaveBeenCalledWith('section');
    expect(mockSetScreenLayout).not.toHaveBeenCalled();
  });

  it('shows the anchor with its switch off the table', async () => {
    open();
    const anchor = await screen.findByTestId('edit-layout-performance');

    expect(anchor.props.accessibilityState).toMatchObject({ checked: true, disabled: true });
  });
});
