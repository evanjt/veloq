/**
 * Scenario: a finished library export left out originals that failed their check.
 *
 * Expected behaviour: the export section states how many were left out and names their rides,
 * and shows nothing when every original was read.
 */
import React from 'react';
import { configure, render, screen } from '@testing-library/react-native';

import { ExportUnreadableOriginals } from '@/features/settings/components/ExportUnreadableOriginals';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

it('states the count and names the ride', () => {
  render(
    <ExportUnreadableOriginals
      unreadable={[{ key: 'ride-a', source: 'import', start: Date.UTC(2026, 10, 3, 7, 5) / 1000 }]}
    />
  );

  expect(screen.getByTestId('backup-export-unreadable')).toHaveTextContent(
    'backup.exportUnreadable:{"count":1,"activities":"2026-11-03 07:05 (import)"}'
  );
});

it('shows nothing when every original was read', () => {
  render(<ExportUnreadableOriginals unreadable={[]} />);

  expect(screen.queryByTestId('backup-export-unreadable')).toBeNull();
});
