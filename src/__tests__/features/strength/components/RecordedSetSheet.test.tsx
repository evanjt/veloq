/**
 * Scenario: the athlete opens one set of a lift the phone recorded, in pounds, from the activity page.
 *
 * Expected behaviour: a set whose weight field is left alone goes back with the kilograms it held,
 * not the rounded pound figure the field showed converted back, so a change of reps alone moves no
 * weight. A typed weight is converted to kilograms, and an entry that cannot be recorded is not saved.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import {
  RecordedSetSheet,
  type RecordedSetSheetInput,
} from '@/features/strength/components/RecordedSetSheet';

const POUNDS_PER_KILOGRAM = 2.2046226218;

let mockInput: RecordedSetSheetInput | undefined;
const mockResolve = jest.fn();

jest.mock('@/shared/app/sheetRequest', () => ({
  useSheetRequest: () => ({ input: mockInput, missing: !mockInput, resolve: mockResolve }),
}));
jest.mock('@/shared/app/navigation', () => ({ goBack: jest.fn() }));
jest.mock('react-i18next', () => require('../../../__shared__/i18nMock').keysOnly());

function open(input: Partial<RecordedSetSheetInput> = {}) {
  mockInput = { title: 'Press · set 1', reps: 8, weightKg: 18.5, isMetric: false, ...input };
  return render(<RecordedSetSheet />);
}

const save = () => fireEvent.press(screen.getAllByTestId('recorded-set-save')[0]!);

beforeEach(() => mockResolve.mockClear());

it('keeps the stored kilograms of a weight left as it opened', () => {
  open();
  fireEvent.changeText(screen.getByTestId('recorded-set-reps'), '6');
  save();

  expect(mockResolve).toHaveBeenCalledWith({ reps: 6, weightKg: 18.5, side: undefined });
});

it('converts a typed weight to kilograms and takes the side chosen', () => {
  open({ side: 'left' });
  fireEvent.changeText(screen.getByTestId('recorded-set-weight'), '45');
  fireEvent.press(screen.getByText('strength.recorder.sideRight'));
  save();

  const [values] = mockResolve.mock.calls[0] as [{ weightKg: number; side?: string }];
  expect(values.weightKg).toBeCloseTo(45 / POUNDS_PER_KILOGRAM, 6);
  expect(values.side).toBe('right');
});

vaultIt('saves nothing for zero reps or a negative weight', () => {
  open({ isMetric: true });
  fireEvent.changeText(screen.getByTestId('recorded-set-reps'), '0');
  save();
  fireEvent.changeText(screen.getByTestId('recorded-set-reps'), '6');
  fireEvent.changeText(screen.getByTestId('recorded-set-weight'), '-5');
  save();

  expect(mockResolve).not.toHaveBeenCalled();
});

vaultIt('clears the weight and the side when both are emptied', () => {
  open({ isMetric: true, side: 'right' });
  fireEvent.changeText(screen.getByTestId('recorded-set-weight'), '');
  fireEvent.press(screen.getByText('strength.recorder.sideBoth'));
  save();

  expect(mockResolve).toHaveBeenCalledWith({ reps: 8, weightKg: undefined, side: undefined });
});

it('offers a hold its time and sends the corrected seconds', () => {
  open({ isMetric: true, reps: undefined, weightKg: undefined, durationSecs: 60 });
  fireEvent.changeText(screen.getByTestId('recorded-set-seconds'), '40');
  save();

  expect(mockResolve).toHaveBeenCalledWith({
    reps: undefined,
    weightKg: undefined,
    durationSecs: 40,
    side: undefined,
  });
});

it('offers a set of reps no time field and sends none', () => {
  open({ isMetric: true, durationSecs: 45 });
  expect(screen.queryByTestId('recorded-set-seconds')).toBeNull();
  save();

  expect(mockResolve.mock.calls[0]![0]).not.toHaveProperty('durationSecs');
});

it('does not save a hold time that is not whole seconds', () => {
  open({ isMetric: true, reps: undefined, weightKg: undefined, durationSecs: 60 });
  fireEvent.changeText(screen.getByTestId('recorded-set-seconds'), '-4');
  save();
  fireEvent.changeText(screen.getByTestId('recorded-set-seconds'), '4.5');
  save();

  expect(mockResolve).not.toHaveBeenCalled();
});
