/**
 * Scenario: the collection import screen shows a scanned pick, a running job, and the counts of a
 * job that stored every file or of one where a file failed.
 *
 * Expected behaviour: the screen shows the totals by class, Import stores only on press, and a
 * running job shows its total. A clean import shows one stored-of-seen line and no row for a zero
 * count. A failure is counted once, in the failures heading, and has no Failed row once that list
 * shows. A running job keeps its Failed row, because no list is shown yet.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { FfiImportClass, FfiImportPhase } from 'veloqrs';

import { ImportCollection } from '@/features/settings/components/ImportCollection';
import { useImportCollection } from '@/features/settings/hooks/useImportCollection';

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

describe('import counts', () => {
  const empty = {
    seen: 0,
    stored: 0,
    alreadyStored: 0,
    linked: 0,
    ambiguous: 0,
    notActivity: 0,
    failed: 0,
    otherFormat: 0,
    skipped: 0,
    current: undefined,
    halt: undefined,
    failures: [],
  };

  function showProgress(progress: object, running = false) {
    (useImportCollection as jest.Mock).mockReturnValue({
      progress,
      running,
      history: [],
      refused: false,
      pickFiles: jest.fn(),
      pickArchive: jest.fn(),
      pickFolder: jest.fn(),
      cancel: jest.fn(),
    });
    return render(<ImportCollection isDark={false} />);
  }

  vaultIt(
    'shows one stored-of-seen line and no row for the zero counts after a clean import',
    () => {
      showProgress({ ...empty, phase: FfiImportPhase.Done, seen: 5, stored: 5 });

      expect(screen.getByTestId('import-collection-summary')).toHaveTextContent(
        'importCollection.storedOfSeen:{"stored":5,"seen":5}'
      );
      expect(screen.queryByTestId('import-collection-seen')).toBeNull();
      expect(screen.queryByTestId('import-collection-stored')).toBeNull();
      expect(screen.queryByTestId('import-collection-alreadyStored')).toBeNull();
      expect(screen.queryByTestId('import-collection-failed')).toBeNull();
      expect(screen.queryByTestId('import-collection-otherFormat')).toBeNull();
    }
  );

  vaultIt('shows only the non-zero already-stored and another-format rows', () => {
    showProgress({
      ...empty,
      phase: FfiImportPhase.Done,
      seen: 4,
      stored: 2,
      alreadyStored: 2,
      otherFormat: 0,
    });

    expect(screen.getByTestId('import-collection-alreadyStored')).toHaveTextContent(/2$/);
    expect(screen.queryByTestId('import-collection-otherFormat')).toBeNull();
  });

  vaultIt('counts one failure once, in the failures heading', () => {
    showProgress({
      ...empty,
      phase: FfiImportPhase.Done,
      seen: 5,
      stored: 4,
      failed: 1,
      failures: [{ name: 'd.fit', key: 'k', reason: 'truncated record' }],
    });

    expect(screen.queryByTestId('import-collection-failed')).toBeNull();
    expect(screen.queryByText('importCollection.failed')).toBeNull();
    expect(screen.getByTestId('import-collection-failures')).toBeTruthy();
    expect(screen.getByText('importCollection.failedHeading:{"failed":1}')).toBeTruthy();
  });

  vaultIt('keeps the Failed row while the job runs, before any failures list shows', () => {
    showProgress(
      { ...empty, phase: FfiImportPhase.Running, seen: 3, stored: 1, failed: 2, current: 'c.fit' },
      true
    );

    expect(screen.getByTestId('import-collection-failed')).toHaveTextContent(/2$/);
    expect(screen.queryByTestId('import-collection-failures')).toBeNull();
  });
});
