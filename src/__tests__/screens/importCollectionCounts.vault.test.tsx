/**
 * Scenario: the collection import screen shows the counts of a job that stored every file, and of a
 * job where one file failed.
 *
 * Expected behaviour: a clean import shows one stored-of-seen line and no row for a zero count. A
 * failure is counted once, in the failures heading, and has no Failed row once that list shows. A
 * running job keeps its Failed row, because no list is shown yet.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { FfiImportPhase } from 'veloqrs';

import { ImportCollection } from '@/features/settings/components/ImportCollection';
import { useImportCollection } from '@/features/settings/hooks/useImportCollection';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());
jest.mock('@/features/settings/hooks/useImportCollection', () => ({
  useImportCollection: jest.fn(),
}));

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

it('shows one stored-of-seen line and no row for the zero counts after a clean import', () => {
  showProgress({ ...empty, phase: FfiImportPhase.Done, seen: 5, stored: 5 });

  expect(screen.getByTestId('import-collection-summary')).toHaveTextContent(
    'importCollection.storedOfSeen:{"stored":5,"seen":5}'
  );
  expect(screen.queryByTestId('import-collection-seen')).toBeNull();
  expect(screen.queryByTestId('import-collection-stored')).toBeNull();
  expect(screen.queryByTestId('import-collection-alreadyStored')).toBeNull();
  expect(screen.queryByTestId('import-collection-failed')).toBeNull();
  expect(screen.queryByTestId('import-collection-otherFormat')).toBeNull();
});

it('shows only the non-zero already-stored and another-format rows', () => {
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

it('counts one failure once, in the failures heading', () => {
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

it('keeps the Failed row while the job runs, before any failures list shows', () => {
  showProgress(
    { ...empty, phase: FfiImportPhase.Running, seen: 3, stored: 1, failed: 2, current: 'c.fit' },
    true
  );

  expect(screen.getByTestId('import-collection-failed')).toHaveTextContent(/2$/);
  expect(screen.queryByTestId('import-collection-failures')).toBeNull();
});
