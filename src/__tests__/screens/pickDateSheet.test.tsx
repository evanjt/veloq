/**
 * Scenario: a screen asks the athlete for one day, inside a first and a last allowed day.
 * Expected behaviour: a month grid of six rows whatever the month, a press answers the day,
 * a day outside the range answers nothing, and past 1.3x text three steppers take the grid's
 * place, with the month step landing on a real day and the result inside the range.
 */

import React from 'react';
import { Dimensions } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import PickDateSheet from '@/app/sheets/pick-date';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const mockResolve = jest.fn();
let mockInput: unknown;
jest.mock('@/shared/app/sheetRequest', () => ({
  ...jest.requireActual('@/shared/app/sheetRequest'),
  useSheetRequest: () => ({ input: mockInput, missing: false, resolve: mockResolve }),
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  goBack: jest.fn(),
}));

const open = (over: Record<string, unknown> = {}) => {
  mockInput = {
    title: 'Pick a day',
    chosen: '2026-12-25',
    first: '2026-12-10',
    last: '2027-06-30',
    ...over,
  };
};

beforeEach(() => {
  mockResolve.mockReset();
  open();
});

describe('pick date sheet grid', () => {
  it('answers 2027-02-14 after two month steps and a press on 14', () => {
    const { getByTestId } = render(<PickDateSheet />);
    fireEvent.press(getByTestId('pick-date-next'));
    fireEvent.press(getByTestId('pick-date-next'));
    fireEvent.press(getByTestId('pick-date-day-2027-02-14'));
    expect(mockResolve).toHaveBeenCalledWith('2027-02-14');
  });

  it('disables the day before the first allowed one and answers nothing for it', () => {
    open({ chosen: '2026-12-10' });
    const { getByTestId } = render(<PickDateSheet />);
    const before = getByTestId('pick-date-day-2026-12-09');
    expect(before.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(before);
    expect(mockResolve).not.toHaveBeenCalled();
    fireEvent.press(getByTestId('pick-date-day-2026-12-10'));
    expect(mockResolve).toHaveBeenCalledWith('2026-12-10');
  });

  it('cannot open a month wholly outside the allowed days', () => {
    open({ chosen: '2026-12-25', first: '2026-12-10', last: '2027-01-05' });
    const { getByTestId } = render(<PickDateSheet />);
    expect(getByTestId('pick-date-prev').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    fireEvent.press(getByTestId('pick-date-next'));
    expect(getByTestId('pick-date-next').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('draws six rows for a month that fills four weeks as for one that fills six', () => {
    open({ chosen: '2027-01-15', first: '2026-12-01', last: '2027-03-31' });
    const { getByTestId, queryByTestId } = render(<PickDateSheet />);
    const rows = () =>
      [0, 1, 2, 3, 4, 5, 6].filter((i) => queryByTestId(`pick-date-row-${i}`) !== null).length;
    expect(rows()).toBe(6);
    fireEvent.press(getByTestId('pick-date-next'));
    expect(getByTestId('pick-date-day-2027-02-28')).toBeTruthy();
    expect(rows()).toBe(6);
  });

  it('starts weeks on Monday', () => {
    // 1 February 2027 is a Monday, so it opens the first row.
    open({ chosen: '2027-02-10', first: '2027-01-01', last: '2027-03-31' });
    const { getByTestId } = render(<PickDateSheet />);
    const row = getByTestId('pick-date-row-0');
    expect(row.children.length).toBe(7);
    const first = (row.children[0] as unknown as { props: { testID: string } }).props.testID;
    expect(first).toBe('pick-date-day-2027-02-01');
  });

  it('says whether a day is chosen, in the full date a screen reader reads', () => {
    const { getByTestId } = render(<PickDateSheet />);
    const cell = getByTestId('pick-date-day-2026-12-25');
    expect(cell.props.accessibilityState).toMatchObject({ selected: true });
    expect(String(cell.props.accessibilityLabel)).toContain('2026');
    expect(String(cell.props.accessibilityLabel)).toContain('25');
  });

  it('answers nothing on Cancel', () => {
    const { getByTestId } = render(<PickDateSheet />);
    fireEvent.press(getByTestId('pick-date-cancel'));
    expect(mockResolve).not.toHaveBeenCalled();
  });
});

describe('pick date sheet at large text', () => {
  let spy: jest.SpyInstance;
  beforeEach(() => {
    const get = Dimensions.get.bind(Dimensions);
    spy = jest
      .spyOn(Dimensions, 'get')
      .mockImplementation((dim) => ({ ...get(dim), fontScale: 2 }));
  });
  afterEach(() => spy.mockRestore());

  it('draws steppers in place of the grid, and steps 31 January to 28 February', () => {
    open({ chosen: '2027-01-31', first: '2026-12-01', last: '2027-12-31' });
    const { getByTestId, queryByTestId } = render(<PickDateSheet />);
    expect(queryByTestId('pick-date-row-0')).toBeNull();
    fireEvent.press(getByTestId('pick-date-month-plus'));
    fireEvent.press(getByTestId('pick-date-done'));
    expect(mockResolve).toHaveBeenCalledWith('2027-02-28');
  });

  it('keeps the result inside the allowed days', () => {
    open({ chosen: '2027-01-31', first: '2027-01-20', last: '2027-02-10' });
    const { getByTestId } = render(<PickDateSheet />);
    fireEvent.press(getByTestId('pick-date-month-plus'));
    fireEvent.press(getByTestId('pick-date-done'));
    expect(mockResolve).toHaveBeenCalledWith('2027-02-10');
  });
});
