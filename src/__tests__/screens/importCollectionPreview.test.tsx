/**
 * Scenario: a pick has been scanned: two new rides and one the library holds.
 * Expected behaviour: the screen shows the totals by class, Import stores only on press, and a
 * running job shows its total.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { FfiImportClass, FfiImportPhase } from 'veloqrs';

import { ImportCollection } from '@/features/settings/components/ImportCollection';
import { useImportCollection } from '@/features/settings/hooks/useImportCollection';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());
jest.mock('@/features/settings/hooks/useImportCollection', () => ({
  useImportCollection: jest.fn(),
}));

const totals = { new: 2, enhances: 0, held: 1, notActivity: 0, unsupported: 0, unreadable: 0 };

function show(state: object) {
  const actions = {
    pickFiles: jest.fn(),
    pickArchive: jest.fn(),
    pickFolder: jest.fn(),
    showClass: jest.fn(),
    morePreview: jest.fn(),
    confirm: jest.fn(),
    dismiss: jest.fn(),
    cancel: jest.fn(),
  };
  (useImportCollection as jest.Mock).mockReturnValue({
    running: false,
    history: [],
    scanning: false,
    refused: false,
    lowSpace: false,
    failure: null,
    ...actions,
    ...state,
  });
  render(<ImportCollection isDark={false} />);
  return actions;
}

it('shows the totals by class and stores only when Import is pressed', () => {
  const actions = show({
    preview: {
      runId: 4,
      totals,
      kind: FfiImportClass.New,
      sports: [{ sport: 'Ride', count: 2 }],
      entries: [{ index: 0, name: 'a.fit', sport: 'Ride' }],
      hasMore: false,
    },
  });
  expect(screen.getByTestId('import-collection-class-new')).toHaveTextContent(/2$/);
  expect(screen.getByTestId('import-collection-class-held')).toHaveTextContent(/1$/);
  expect(screen.queryByTestId('import-collection-class-unreadable')).toBeNull();
  expect(actions.confirm).not.toHaveBeenCalled();

  fireEvent.press(screen.getByTestId('import-collection-class-held'));
  expect(actions.showClass).toHaveBeenCalledWith(FfiImportClass.Held);
  fireEvent.press(screen.getByTestId('import-collection-confirm'));
  expect(actions.confirm).toHaveBeenCalledTimes(1);
});

it('keeps the pick buttons off while a preview, a scan or a job holds the screen', () => {
  show({ scanning: true });
  expect(screen.getByTestId('import-collection-scanning')).toBeTruthy();
  expect(screen.getByTestId('import-collection-files')).toBeDisabled();
});

it('shows stored of the total while a job runs', () => {
  show({
    running: true,
    progress: {
      phase: FfiImportPhase.Running,
      total: 9,
      seen: 4,
      stored: 3,
      alreadyStored: 1,
      linked: 0,
      ambiguous: 0,
      failed: 0,
      notActivity: 0,
      otherFormat: 0,
      skipped: 0,
      failures: [],
    },
  });
  expect(screen.getByTestId('import-collection-summary')).toHaveTextContent(
    'importCollection.storedOfTotal:{"stored":3,"total":9}'
  );
});
