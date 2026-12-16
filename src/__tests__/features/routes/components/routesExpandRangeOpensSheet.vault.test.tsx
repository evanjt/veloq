/**
 * Scenario: the routes header's synced span and the routes footer each offer to widen the downloaded range.
 *
 * Expected behaviour: pressing either opens the history sheet in place and navigates nowhere.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { FfiSourceKind } from 'veloqrs';

import { DataRangeFooter } from '@/features/routes/components/DataRangeFooter';
import { CatalogueListHeader } from '@/features/routes/components/CatalogueListHeader';
import { holdSources } from '../../../__shared__/librarySources';

jest.mock('veloqrs', () => require('../../../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/historyRange', () => ({
  ...jest.requireActual('@/shared/app/historyRange'),
  openHistoryRange: jest.fn(),
}));

const { navigateTo } = jest.requireMock('@/shared/app/navigation') as { navigateTo: jest.Mock };
const { openHistoryRange } = jest.requireMock('@/shared/app/historyRange') as {
  openHistoryRange: jest.Mock;
};

beforeEach(() => {
  jest.clearAllMocks();
  holdSources(FfiSourceKind.Intervals);
});

it('opens the history sheet from the header span', async () => {
  const view = await render(
    <CatalogueListHeader
      kind="routes"
      searchQuery=""
      onSearchChange={jest.fn()}
      searchPlaceholder="Search"
      searchLabel="Search"
      countLabel="12 routes"
      span={{ oldestDate: '2026-09-06', newestDate: '2026-12-05' }}
      sportOptions={[]}
      sportType={undefined}
    />
  );

  await fireEvent.press(view.getByLabelText('routesScreen.expandDateRange'));

  expect(openHistoryRange).toHaveBeenCalledTimes(1);
  expect(navigateTo).not.toHaveBeenCalled();
});

it('opens the history sheet from the footer', async () => {
  const view = await render(<DataRangeFooter days={90} />);

  await fireEvent.press(view.getByText('routes.expandInSettings'));

  expect(openHistoryRange).toHaveBeenCalledTimes(1);
  expect(navigateTo).not.toHaveBeenCalled();
});

it.each([FfiSourceKind.Garmin, FfiSourceKind.Files])(
  'offers neither in a library fed by source %s alone, and keeps what they report',
  async (kind) => {
    holdSources(kind);

    const header = await render(
      <CatalogueListHeader
        kind="routes"
        searchQuery=""
        onSearchChange={jest.fn()}
        searchPlaceholder="Search"
        searchLabel="Search"
        countLabel="12 routes"
        span={{ oldestDate: '2026-09-06', newestDate: '2026-12-05' }}
        sportOptions={[]}
        sportType={undefined}
      />
    );
    const footer = await render(<DataRangeFooter days={90} />);

    expect(header.queryByLabelText('routesScreen.expandDateRange')).toBeNull();
    expect(header.getByText('12 routes')).toBeTruthy();
    expect(footer.queryByText('routes.expandInSettings')).toBeNull();
    expect(footer.getByTestId('data-range-footer')).toBeTruthy();
  }
);
