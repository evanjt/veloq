/**
 * Scenario: an activity was renamed in Veloq, and intervals.icu holds a different name.
 * Expected behaviour: a field that differs from its source shows the source's value and a control
 * to use it; a field that matches shows neither. Restore original fills the form and stores
 * nothing until Done, so Cancel leaves the stored edit; restoring the name alone keeps the
 * description.
 */

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { FfiActivityEditField, FfiSourceKind, type FfiActivityEdits } from 'veloqrs';

import ActivityEditSheet from '@/app/sheets/activity-edit';
import { goBack } from '@/shared/app/navigation';

jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  return stub.withOverrides({
    activities: { ...stub.activities, setActivityEdit: (...args: unknown[]) => mockSave(...args) },
  });
});
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const mockSave = jest.fn();
const mockResolve = jest.fn();
let mockInput: unknown;
jest.mock('@/shared/app/sheetRequest', () => ({
  ...jest.requireActual('@/shared/app/sheetRequest'),
  useSheetRequest: () => ({ input: mockInput, missing: false, resolve: mockResolve }),
  useSheetOpener: () => jest.fn(),
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  goBack: jest.fn(),
}));
jest.mock('@/features/recording', () => ({ RpeSlider: () => null }));
const mockGuard = jest.fn();
jest.mock('@/shared/app/useDiscardGuard', () => ({
  useDiscardGuard: (dirty: boolean) => mockGuard(dirty),
}));

const edits = {
  source: { name: 'Morning Run', sport: 'Run', description: 'Easy loop' },
  edited: { name: 'Hill reps', description: 'Long notes of my own' },
} as FfiActivityEdits;

beforeEach(() => {
  mockResolve.mockReset();
  mockGuard.mockReset();
  mockSave.mockReset().mockReturnValue(true);
  (goBack as jest.Mock).mockReset();
  mockInput = { activityId: 'a1', edits };
});

describe('activity edit sheet source values', () => {
  it('shows the source value and a use control only under a field that differs', () => {
    const { getByTestId, queryByTestId } = render(<ActivityEditSheet />);
    expect(getByTestId('activity-edit-name-source').props.children).toEqual(
      expect.stringContaining('Morning Run')
    );
    expect(getByTestId('activity-edit-name-use')).toBeTruthy();
    expect(getByTestId('activity-edit-description-use')).toBeTruthy();
    expect(queryByTestId('activity-edit-sport-source')).toBeNull();
    expect(queryByTestId('activity-edit-sport-use')).toBeNull();
  });

  it("names the activity's own source, never intervals.icu, for a Garmin activity", () => {
    mockInput = { activityId: 'a1', edits, sourceKind: FfiSourceKind.Garmin };
    const { getByTestId, getByText } = render(<ActivityEditSheet />);
    const line = String(getByTestId('activity-edit-name-source').props.children);
    expect(line).toContain('sources.kind.garmin');
    expect(line).not.toContain('intervals');
    expect(getByText(/activityDetail\.edit\.kept.*sources\.kind\.garmin/)).toBeTruthy();
  });

  it('uses the source name alone, and Done stores the description still', () => {
    const { getByTestId, queryByTestId } = render(<ActivityEditSheet />);
    fireEvent.press(getByTestId('activity-edit-name-use'));
    expect(queryByTestId('activity-edit-name-use')).toBeNull();
    fireEvent.press(getByTestId('activity-edit-save'));
    expect(mockSave).toHaveBeenCalledWith('a1', { description: 'Long notes of my own' }, [
      FfiActivityEditField.Name,
    ]);
  });

  it('restores into the form without storing, so Cancel keeps the stored edit', () => {
    const { getByTestId, queryByTestId } = render(<ActivityEditSheet />);
    fireEvent.press(getByTestId('activity-edit-restore'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(queryByTestId('activity-edit-name-use')).toBeNull();
    expect(queryByTestId('activity-edit-description-use')).toBeNull();
    fireEvent.press(getByTestId('activity-edit-cancel'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(goBack).toHaveBeenCalled();
  });

  it('stores an empty edit when Done follows a restore', () => {
    const { getByTestId } = render(<ActivityEditSheet />);
    fireEvent.press(getByTestId('activity-edit-restore'));
    fireEvent.press(getByTestId('activity-edit-save'));
    expect(mockSave).toHaveBeenCalledWith('a1', {}, [
      FfiActivityEditField.Name,
      FfiActivityEditField.Description,
    ]);
  });
});

describe('activity edit sheet save names the changed fields', () => {
  it('sends only the name as changed when only the name was typed', () => {
    const { getByTestId } = render(<ActivityEditSheet />);
    fireEvent.changeText(getByTestId('activity-edit-name'), 'Tempo');
    fireEvent.press(getByTestId('activity-edit-save'));
    expect(mockSave).toHaveBeenCalledWith(
      'a1',
      { name: 'Tempo', description: 'Long notes of my own' },
      [FfiActivityEditField.Name]
    );
  });

  it('sends no changed field when nothing was touched', () => {
    const { getByTestId } = render(<ActivityEditSheet />);
    fireEvent.press(getByTestId('activity-edit-save'));
    expect(mockSave).toHaveBeenCalledWith(
      'a1',
      { name: 'Hill reps', description: 'Long notes of my own' },
      []
    );
  });
});

describe('activity edit sheet discard guard', () => {
  it('holds back only once the form differs from what it opened with', () => {
    const { getByTestId } = render(<ActivityEditSheet />);
    expect(mockGuard).toHaveBeenLastCalledWith(false);

    fireEvent.changeText(getByTestId('activity-edit-name'), 'A new name');

    expect(mockGuard).toHaveBeenLastCalledWith(true);
  });

  it('lets go when the typed text is put back as it was', () => {
    const { getByTestId } = render(<ActivityEditSheet />);
    fireEvent.changeText(getByTestId('activity-edit-name'), 'A new name');
    fireEvent.changeText(getByTestId('activity-edit-name'), 'Hill reps');

    expect(mockGuard).toHaveBeenLastCalledWith(false);
  });

  it('releases the hold before Done leaves, so the stored edit is not asked about', async () => {
    const { getByTestId } = render(<ActivityEditSheet />);
    fireEvent.changeText(getByTestId('activity-edit-name'), 'A new name');
    mockResolve.mockImplementation(() => {
      expect(mockGuard).toHaveBeenLastCalledWith(false);
    });

    fireEvent.press(getByTestId('activity-edit-save'));

    await waitFor(() => expect(mockResolve).toHaveBeenCalledWith(true));
  });

  it('keeps the sheet open and takes Done again once while the save is running', async () => {
    let finish: (stored: boolean) => void = () => {};
    mockSave.mockReturnValue(new Promise<boolean>((done) => (finish = done)));
    const { getByTestId } = render(<ActivityEditSheet />);
    fireEvent.press(getByTestId('activity-edit-save'));
    fireEvent.press(getByTestId('activity-edit-save'));
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockResolve).not.toHaveBeenCalled();

    await act(async () => finish(true));

    expect(mockResolve).toHaveBeenCalledWith(true);
  });

  it('shows the failure and lets Done be pressed again when the save is refused', async () => {
    mockSave.mockResolvedValueOnce(false);
    const { getByTestId, findByText } = render(<ActivityEditSheet />);
    fireEvent.press(getByTestId('activity-edit-save'));

    await findByText('activityDetail.edit.failed');
    expect(mockResolve).not.toHaveBeenCalled();
    fireEvent.press(getByTestId('activity-edit-save'));
    expect(mockSave).toHaveBeenCalledTimes(2);
  });
});
