/**
 * Scenario: the week plan card adds, edits and fills lines through two sheets.
 * Expected behaviour: a fill with every line dropped cannot be confirmed, a line's Remove hands
 * back a Remove command, and a saved line hands back the command that writes it.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { fitness, type FfiWeekPlanFill, type FfiWeekPlanLine, type FfiWeekPlanStep } from 'veloqrs';

import PlanFillSheet from '@/app/sheets/plan-fill';
import PlanLineSheet from '@/app/sheets/plan-line';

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

const MONDAY = '2026-12-21';

const line = {
  id: 'l1',
  week: MONDAY,
  day: '2026-12-22',
  sport: 'Ride',
  text: 'Tempo',
  position: 0,
  createdAt: 0,
  updatedAt: 0,
} as FfiWeekPlanLine;

const fill = {
  fromWeek: '2026-12-14',
  fromEnd: '2026-12-20',
  fromActivities: false,
  lines: [
    { week: MONDAY, day: '2026-12-21', sport: 'Run', text: 'Easy run' },
    { week: MONDAY, day: '2026-12-23', sport: 'Ride', text: 'Hills' },
  ],
} as FfiWeekPlanFill;

beforeEach(() => mockResolve.mockReset());

describe('plan fill sheet', () => {
  beforeEach(() => {
    mockInput = { week: MONDAY, fill };
  });

  it('adds the kept lines with one Fill and names the dates they came from', () => {
    const { getByTestId, getByText } = render(<PlanFillSheet />);
    expect(getByText(/weekPlan\.fillFrom/)).toBeTruthy();
    fireEvent.press(getByTestId('plan-fill-line-1'));
    fireEvent.press(getByTestId('plan-fill-confirm'));
    expect(mockResolve).toHaveBeenCalledWith({
      tag: 'Fill',
      inner: { week: MONDAY, drafts: [fill.lines[0]] },
    });
  });

  it('cannot be confirmed once every line is dropped', () => {
    const { getByTestId } = render(<PlanFillSheet />);
    fireEvent.press(getByTestId('plan-fill-line-0'));
    fireEvent.press(getByTestId('plan-fill-line-1'));
    fireEvent.press(getByTestId('plan-fill-confirm'));
    expect(mockResolve).not.toHaveBeenCalled();
  });
});

describe('plan line sheet', () => {
  it('removes the line it was opened on', () => {
    mockInput = { week: MONDAY, line, workouts: [] };
    const { getByTestId } = render(<PlanLineSheet />);
    fireEvent.press(getByTestId('plan-line-remove'));
    expect(mockResolve).toHaveBeenCalledWith([{ tag: 'Remove', inner: { id: 'l1' } }]);
  });

  it('has no Remove for a line being added', () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    const { queryByTestId } = render(<PlanLineSheet />);
    expect(queryByTestId('plan-line-remove')).toBeNull();
  });

  it('hands back an Edit of the changed text', () => {
    mockInput = { week: MONDAY, line, workouts: [] };
    const { getByTestId } = render(<PlanLineSheet />);
    fireEvent.changeText(getByTestId('plan-line-text'), 'Tempo 3 x 10');
    fireEvent.press(getByTestId('plan-line-save'));
    expect(mockResolve).toHaveBeenCalledWith([
      expect.objectContaining({ tag: 'Edit', inner: expect.objectContaining({ id: 'l1' }) }),
    ]);
  });

  describe('reading and the Follow these steps switch', () => {
    const work = { rest: false, seconds: 480, text: 'hard' } as FfiWeekPlanStep;
    const rest = { rest: true, seconds: 120, text: 'easy' } as FfiWeekPlanStep;
    const reading = Array.from({ length: 4 }, () => [work, rest]).flat();

    beforeEach(() => {
      jest
        .mocked(fitness.readWeekPlanSteps)
        .mockReset()
        .mockImplementation((_sport, text) => (text.includes('4x8min') ? reading : []));
    });

    it('shows eight steps and the switch off for a typed interval line', () => {
      mockInput = { week: MONDAY, line: null, workouts: [] };
      const { getByTestId, getAllByTestId } = render(<PlanLineSheet />);
      fireEvent.changeText(getByTestId('plan-line-text'), '4x8min hard, 2min easy');
      expect(fitness.readWeekPlanSteps).toHaveBeenLastCalledWith('Ride', '4x8min hard, 2min easy');
      expect(getAllByTestId(/^plan-line-step-/)).toHaveLength(8);
      expect(getByTestId('plan-line-follow').props.accessibilityState.checked).toBe(false);
    });

    it('shows neither for a line that stays text', () => {
      mockInput = { week: MONDAY, line: null, workouts: [] };
      const { getByTestId, queryByTestId, queryAllByTestId } = render(<PlanLineSheet />);
      fireEvent.changeText(getByTestId('plan-line-text'), 'Easy spin');
      expect(queryAllByTestId(/^plan-line-step-/)).toHaveLength(0);
      expect(queryByTestId('plan-line-follow')).toBeNull();
    });

    it('sends the switch as follow once turned on, and null while left', () => {
      mockInput = { week: MONDAY, line: null, workouts: [] };
      const left = render(<PlanLineSheet />);
      fireEvent.changeText(left.getByTestId('plan-line-text'), '4x8min hard, 2min easy');
      fireEvent.press(left.getByTestId('plan-line-save'));
      expect(mockResolve.mock.calls[0][0][0].inner.draft.follow).toBeUndefined();
      left.unmount();

      mockResolve.mockReset();
      const on = render(<PlanLineSheet />);
      fireEvent.changeText(on.getByTestId('plan-line-text'), '4x8min hard, 2min easy');
      fireEvent.press(on.getByTestId('plan-line-follow'));
      fireEvent.press(on.getByTestId('plan-line-save'));
      expect(mockResolve.mock.calls[0][0][0].inner.draft.follow).toBe(true);
    });

    it('opens an accepted line with the switch on and keeps it while untouched', () => {
      const accepted = { ...line, text: '4x8min hard, 2min easy', steps: reading, follow: true };
      mockInput = { week: MONDAY, line: accepted, workouts: [] };
      const { getByTestId } = render(<PlanLineSheet />);
      expect(getByTestId('plan-line-follow').props.accessibilityState.checked).toBe(true);
      fireEvent.changeText(getByTestId('plan-line-text'), '4x8min hard, 2min easy ');
      fireEvent.changeText(getByTestId('plan-line-text'), '4x8min hard, 3min easy');
      fireEvent.press(getByTestId('plan-line-save'));
      expect(mockResolve.mock.calls[0][0][0].inner.draft.follow).toBeUndefined();
    });
  });

  it('cannot save an added line with no text', () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    const { getByTestId } = render(<PlanLineSheet />);
    fireEvent.press(getByTestId('plan-line-save'));
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('limits the text field to the engine limit of 200 characters', () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    const { getByTestId } = render(<PlanLineSheet />);
    expect(getByTestId('plan-line-text').props.maxLength).toBe(200);
  });

  it('labels the sport buttons with the translated activity type', () => {
    mockInput = { week: MONDAY, line: null, workouts: [] };
    const { getByText } = render(<PlanLineSheet />);
    expect(getByText(/activityTypes\.WeightTraining/)).toBeTruthy();
  });

  it('sets the sport to WeightTraining when a saved workout is picked', () => {
    mockInput = { week: MONDAY, line: null, workouts: [{ id: 'w1', name: 'Upper B' }] };
    const { getByText, getByTestId } = render(<PlanLineSheet />);
    fireEvent.press(getByText('Upper B'));
    fireEvent.press(getByTestId('plan-line-save'));
    expect(mockResolve.mock.calls[0][0][0].inner.draft).toEqual(
      expect.objectContaining({ sport: 'WeightTraining', savedWorkoutId: 'w1' })
    );
  });

  it('shows the switch off once an edit changes the shape of the steps', () => {
    const work = { rest: false, seconds: 480, text: 'hard' } as FfiWeekPlanStep;
    const rest = { rest: true, seconds: 120, text: 'easy' } as FfiWeekPlanStep;
    const four = Array.from({ length: 4 }, () => [work, rest]).flat();
    const five = Array.from({ length: 5 }, () => [work, rest]).flat();
    jest
      .mocked(fitness.readWeekPlanSteps)
      .mockReset()
      .mockImplementation((_sport, text) => (text.startsWith('5x') ? five : four));
    mockInput = {
      week: MONDAY,
      line: { ...line, text: '4x8min hard, 2min easy', steps: four, follow: true },
      workouts: [],
    };
    const { getByTestId } = render(<PlanLineSheet />);
    expect(getByTestId('plan-line-follow').props.accessibilityState.checked).toBe(true);
    fireEvent.changeText(getByTestId('plan-line-text'), '5x8min hard, 2min easy');
    expect(getByTestId('plan-line-follow').props.accessibilityState.checked).toBe(false);
  });
});
