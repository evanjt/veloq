/**
 * Scenario: the athlete edits a saved lift in the builder and saves it while two coming plan
 * entries hold a copy of it.
 * Expected behaviour: the save offers both entries with a box each, only the ticked one is
 * refreshed, in one change, and the notice's Undo reverses that change.
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { fitness, strength, type FfiWeekPlanLine } from 'veloqrs';

import { StrengthBuildSheet } from '@/features/recording/screens/StrengthBuildSheet';
import { showNotice } from '@/shared/ui/Notice';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const mockResolve = jest.fn();
jest.mock('@/shared/app/sheetRequest', () => ({
  ...jest.requireActual('@/shared/app/sheetRequest'),
  useSheetOpener: () => jest.fn(),
  useSheetRequest: () => ({
    input: { mode: 'saved', savedId: 'saved-1', gender: 'male' },
    missing: false,
    resolve: mockResolve,
  }),
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  goBack: jest.fn(),
}));
jest.mock('@/shared/ui/Notice', () => ({
  ...jest.requireActual('@/shared/ui/Notice'),
  showNotice: jest.fn(),
}));

const entry = (id: string, day: string) =>
  ({
    id,
    week: '2026-12-28',
    day,
    sport: 'WeightTraining',
    text: '',
    activityIds: [],
  }) as unknown as FfiWeekPlanLine;

const change = { before: [], after: [], pairsBefore: [], pairsAfter: [] };

describe('the builder editing a saved lift', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (strength.readPlanStrengthBuild as jest.Mock).mockReturnValue({
      name: 'Push day',
      weightSymbol: 'kg',
      exercises: [{ category: 1, name: 2, sets: [{ warmUp: false, reps: 5, weight: 60 }] }],
      groups: [],
      labels: ['Bench press'],
    });
    (strength.saveStrengthWorkoutDraft as jest.Mock).mockReturnValue('saved-1');
    (fitness.getPlanEntriesFromSaved as jest.Mock).mockReturnValue([
      entry('e1', '2026-12-29'),
      entry('e2', '2026-12-31'),
    ]);
    (fitness.changeWeekPlanAll as jest.Mock).mockReturnValue(change);
  });

  it('refreshes only the ticked entry as one change and undoes it', async () => {
    const view = await render(<StrengthBuildSheet />);

    await fireEvent.press(view.getByTestId('strength-build-done'));

    expect((strength.saveStrengthWorkoutDraft as jest.Mock).mock.calls[0]?.[0]).toBe('saved-1');
    expect(mockResolve).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId('strength-build-offer-e2'));
    await fireEvent.press(view.getByTestId('strength-build-offer-apply'));

    const commands = (fitness.changeWeekPlanAll as jest.Mock).mock.calls[0]?.[0];
    expect(commands).toHaveLength(1);
    expect(commands[0].inner.ids).toEqual(['e2']);
    expect(mockResolve).toHaveBeenCalledWith({ workoutId: null, savedId: 'saved-1' });

    const notice = (showNotice as jest.Mock).mock.calls[0]?.[0];
    notice.action.onPress();
    expect(fitness.undoWeekPlan).toHaveBeenCalledWith(change);
  });

  it('writes nothing to the plan when the athlete leaves the entries as they are', async () => {
    const view = await render(<StrengthBuildSheet />);

    await fireEvent.press(view.getByTestId('strength-build-done'));
    await fireEvent.press(view.getByTestId('strength-build-offer-skip'));

    expect(fitness.changeWeekPlanAll).not.toHaveBeenCalled();
    expect(mockResolve).toHaveBeenCalledWith({ workoutId: null, savedId: 'saved-1' });
  });

  it('closes at once when no entry holds a copy', async () => {
    (fitness.getPlanEntriesFromSaved as jest.Mock).mockReturnValue([]);
    const view = await render(<StrengthBuildSheet />);

    await fireEvent.press(view.getByTestId('strength-build-done'));

    expect(mockResolve).toHaveBeenCalledWith({ workoutId: null, savedId: 'saved-1' });
  });
});
