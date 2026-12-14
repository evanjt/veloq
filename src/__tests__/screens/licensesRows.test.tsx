import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import LicensesScreen from '@/app/licenses';
import { LICENSE_DATA } from '@/features/settings/lib/licences';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/TopSafeAreaContext', [
    () => ({
      ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
      useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
      useScreenSafeAreaEdges: () => [],
    }),
    () => jest.requireActual('@/shared/app/TopSafeAreaContext'),
  ])
);

async function firstEntry() {
  await render(<LicensesScreen />);
  await fireEvent.press(screen.getByTestId('license-section-0'));
  return screen.getByTestId('license-entry-0');
}

afterAll(settleVariants);

describe('licensesRows', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
  });

  /**
   * Scenario: a licence entry names a package, expands its licence text and
   * links to its repository.
   *
   * Expected behaviour: the entry's name block is the shared row, with the
   * repository link as its accessory, and pressing the row shows the licence
   * text.
   */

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
});

vaultDescribe('licenseEntriesUnique', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
  });

  /**
   * Scenario: the Licences screen listed one crate twice in the same section, so
   * its row rendered twice.
   *
   * Expected behaviour: each section of the licence data names each entry once.
   */

  describe('the licence data', () => {
    it.each(LICENSE_DATA.map((section) => [section.title, section] as const))(
      '%s names each entry once',
      (_title, section) => {
        const names = section.entries.map((entry) => entry.name);
        expect(new Set(names).size).toBe(names.length);
      }
    );
  });
});

describe('licence data under a mocked maps barrel', () => {
  /**
   * Scenario: a test replaces the maps barrel with a stub that exports nothing.
   *
   * Expected behaviour: the licence data still loads and carries the map data
   * entries, because it reads them from their own module.
   */
  it('loads the map data entries without the barrel export', () => {
    jest.isolateModules(() => {
      jest.doMock('@/features/maps', () => ({}));
      const { LICENSE_DATA: data } = require('@/features/settings/lib/licences');
      const mapSection = data.find((section: { entries: unknown[] }) => section.entries.length > 0);
      expect(mapSection).toBeTruthy();
    });
    jest.dontMock('@/features/maps');
  });
});
