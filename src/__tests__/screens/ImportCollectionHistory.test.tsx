// Mock split: useImportCollection is the real hook over a mocked collectionImport
/**
 * Scenario: the athlete has imported one collection and dismissed the preview of another without
 * confirming it, then opens the import screen.
 * Expected behaviour: the history lists both runs newest first, the confirmed one with what it
 * stored, the other as not imported with a Discard that drops it from the engine and the list.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { FfiImportOrigin, FfiImportRunState, type FfiImportHistoryRun } from 'veloqrs';

import { ImportCollection } from '@/features/settings/components/ImportCollection';
import { dropCollectionScan, readImportHistory } from '@/shared/native/collectionImport';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/native/collectionImport', () => ({
  scanCollectionImport: jest.fn(),
  readImportPreview: jest.fn(),
  confirmCollectionImport: jest.fn(() => true),
  cancelCollectionImport: jest.fn(),
  importReadsName: jest.fn(() => true),
  readImportProgress: jest.fn(() => ({ phase: 0, failures: [] })),
  readImportHistory: jest.fn(),
  dropCollectionScan: jest.fn(),
}));

const none = { new: 0, enhances: 0, held: 0, notActivity: 0, unsupported: 0, unreadable: 0 };
const noOutcomes = {
  stored: 0,
  ambiguous: 0,
  linked: 0,
  held: 0,
  notActivity: 0,
  unsupported: 0,
  unreadable: 0,
};

const confirmed: FfiImportHistoryRun = {
  runId: 1,
  origin: FfiImportOrigin.Picker,
  label: 'orchard',
  state: FfiImportRunState.Done,
  startedAt: 1_700_000_000,
  confirmed: true,
  scanned: { ...none, new: 3, held: 1 },
  outcomes: { ...noOutcomes, stored: 3, held: 1 },
};
const dismissed: FfiImportHistoryRun = {
  runId: 2,
  origin: FfiImportOrigin.Folder,
  state: FfiImportRunState.Previewed,
  startedAt: 1_700_100_000,
  confirmed: false,
  scanned: { ...none, new: 2 },
  outcomes: noOutcomes,
};

const history = readImportHistory as jest.Mock;

it('lists both runs newest first and drops the one never confirmed', () => {
  history.mockReturnValue([dismissed, confirmed]);
  render(<ImportCollection isDark={false} />);

  expect(screen.getByTestId('import-collection-history-1')).toHaveTextContent(/^orchard/);
  expect(screen.getByTestId('import-collection-history-1')).toHaveTextContent(
    /"stored":3,"seen":4/
  );
  expect(screen.getByTestId('import-collection-history-2')).toHaveTextContent(
    /importCollection.historyNotImported/
  );
  expect(screen.queryByTestId('import-collection-history-drop-1')).toBeNull();

  history.mockReturnValue([confirmed]);
  fireEvent.press(screen.getByTestId('import-collection-history-drop-2'));

  expect(dropCollectionScan).toHaveBeenCalledWith(2);
  expect(screen.queryByTestId('import-collection-history-2')).toBeNull();
  expect(screen.getByTestId('import-collection-history-1')).toBeTruthy();
});

it('shows no history list when no run was made', () => {
  history.mockReturnValue([]);
  render(<ImportCollection isDark={false} />);
  expect(screen.queryByTestId('import-collection-history')).toBeNull();
});
