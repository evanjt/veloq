/**
 * Scenario: a licence entry names a package, expands its licence text and
 * links to its repository.
 *
 * Expected behaviour: the entry's name block is the shared row, with the
 * repository link as its accessory, and pressing the row shows the licence
 * text.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import LicensesScreen from '@/app/licenses';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

async function firstEntry() {
  await render(<LicensesScreen />);
  await fireEvent.press(screen.getByTestId('license-section-0'));
  return screen.getByTestId('license-entry-0');
}

describe('the licences screen', () => {
  it('draws an entry as a shared row beside its repository link', async () => {
    const entry = await firstEntry();

    expect(within(entry).getByTestId('license-entry-0-row')).toBeTruthy();
    expect(within(entry).getByRole('link')).toBeTruthy();
  });

  it('shows the licence text when the row is pressed', async () => {
    const entry = await firstEntry();

    await fireEvent.press(within(entry).getByTestId('license-entry-0-row'));

    expect(within(entry).getByText(/Permission is hereby granted/)).toBeTruthy();
  });
});
