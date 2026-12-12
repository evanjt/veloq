/**
 * Scenario: the Display spoke shows one purpose row that opens a sheet of the presets.
 * Expected behaviour: the row names the purpose in force and whether it was suggested or edited;
 * the sheet selects the purpose in force, pressing another writes it through the engine command
 * and reads the engine's state back, and an edited state offers an explicit reset that writes
 * the current purpose again.
 */

import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { settings } from 'veloqrs';

import { PurposeChooser } from '@/features/settings/components/PurposeChooser';
import PurposeSheet from '@/app/sheets/purpose';
import { navigateTo } from '@/shared/app/navigation';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/shared/app/navigation', () => ({ goBack: jest.fn(), navigateTo: jest.fn() }));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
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

it('draws one row on Display that names the purpose and says it was suggested', async () => {
  const screen = await render(<PurposeChooser />);

  expect(screen.getByTestId('purpose-row')).toBeTruthy();
  expect(screen.queryByTestId('purpose-lean')).toBeNull();
  expect(screen.getByText('layout.purposeLean · layout.purposeInferred')).toBeTruthy();
});

vaultIt('draws its row inside a settings card, inset from the screen edge', async () => {
  const screen = await render(<PurposeChooser />);

  expect(within(screen.getByTestId('purpose-card')).getByTestId('purpose-row')).toBeTruthy();
});

it('opens the purpose sheet from the row', async () => {
  const screen = await render(<PurposeChooser />);

  await fireEvent.press(screen.getByTestId('purpose-row'));

  expect(navigateTo).toHaveBeenCalledWith('/sheets/purpose');
});

it('says on the row when a screen has been edited away from the purpose', async () => {
  getPurposeState.mockReturnValue({ purpose: 'data', inferred: false, custom: true });

  const screen = await render(<PurposeChooser />);

  expect(screen.getByText('layout.purposeData · layout.purposeCustom')).toBeTruthy();
});

it('draws nothing before the engine has opened', async () => {
  getPurposeState.mockReturnValue(null);

  const screen = await render(<PurposeChooser />);

  expect(screen.queryByTestId('purpose-row')).toBeNull();
});

describe('purpose sheet', () => {
  it('selects the purpose in force and describes each purpose', async () => {
    const screen = await render(<PurposeSheet />);

    expect(screen.getByTestId('purpose-lean').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('purpose-racer').props.accessibilityState.selected).toBe(false);
    expect(screen.getByText('layout.purposeRacerDescription')).toBeTruthy();
  });

  it('writes the chosen purpose through the engine and shows what it reads back', async () => {
    const screen = await render(<PurposeSheet />);
    getPurposeState.mockReturnValue({ purpose: 'racer', inferred: false, custom: false });

    await fireEvent.press(screen.getByTestId('purpose-racer'));

    expect(setPurpose).toHaveBeenCalledWith('racer');
    expect(screen.getByTestId('purpose-racer').props.accessibilityState.selected).toBe(true);
  });

  it('resets edited screens by writing the current purpose again', async () => {
    getPurposeState.mockReturnValue({ purpose: 'data', inferred: false, custom: true });
    const screen = await render(<PurposeSheet />);

    await fireEvent.press(screen.getByTestId('purpose-reset'));

    expect(setPurpose).toHaveBeenCalledWith('data');
  });

  it('offers no reset while no screen is edited', async () => {
    const screen = await render(<PurposeSheet />);

    expect(screen.queryByTestId('purpose-reset')).toBeNull();
  });
});
