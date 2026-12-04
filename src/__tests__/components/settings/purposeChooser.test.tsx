/**
 * Scenario: the Display spoke offers the purpose presets.
 * Expected behaviour: the row of the purpose in force is selected, pressing another writes it
 * through the engine command and the chooser reads the engine's state back, and a library the
 * engine inferred the purpose from is labelled as suggested.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { settings } from 'veloqrs';

import { PurposeChooser } from '@/features/settings/components/PurposeChooser';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false }),
}));

const getPurposeState = settings.getPurposeState as jest.Mock;
const setPurpose = settings.setPurpose as jest.Mock;

beforeEach(() => {
  setPurpose.mockReset();
  getPurposeState.mockReset();
  getPurposeState.mockReturnValue({ purpose: 'lean', inferred: true, custom: false });
});

it('selects the purpose in force and says it was suggested', async () => {
  const screen = await render(<PurposeChooser />);

  expect(screen.getByTestId('purpose-lean').props.accessibilityState.selected).toBe(true);
  expect(screen.getByTestId('purpose-racer').props.accessibilityState.selected).toBe(false);
  expect(screen.getByText('layout.purposeInferred')).toBeTruthy();
});

it('writes the chosen purpose through the engine and shows what it reads back', async () => {
  const screen = await render(<PurposeChooser />);
  getPurposeState.mockReturnValue({ purpose: 'racer', inferred: false, custom: false });

  await fireEvent.press(screen.getByTestId('purpose-racer'));

  expect(setPurpose).toHaveBeenCalledWith('racer');
  expect(screen.getByTestId('purpose-racer').props.accessibilityState.selected).toBe(true);
  expect(screen.queryByText('layout.purposeInferred')).toBeNull();
});

it('says when a screen has been edited away from the purpose', async () => {
  getPurposeState.mockReturnValue({ purpose: 'data', inferred: false, custom: true });

  const screen = await render(<PurposeChooser />);

  expect(screen.getByText('layout.purposeCustom')).toBeTruthy();
});

it('draws nothing before the engine has opened', async () => {
  getPurposeState.mockReturnValue(null);

  const screen = await render(<PurposeChooser />);

  expect(screen.queryByTestId('purpose-lean')).toBeNull();
});
