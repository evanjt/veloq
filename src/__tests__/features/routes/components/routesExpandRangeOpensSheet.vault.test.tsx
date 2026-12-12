/**
 * Scenario: the routes header's synced span and the routes footer each offer to widen the downloaded range.
 *
 * Expected behaviour: pressing either opens the history sheet in place and navigates nowhere.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { DataRangeFooter } from '@/features/routes/components/DataRangeFooter';
import { CatalogueListHeader } from '@/features/routes/components/CatalogueListHeader';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/historyRange', () => ({ openHistoryRange: jest.fn() }));

const { navigateTo } = jest.requireMock('@/shared/app/navigation') as { navigateTo: jest.Mock };
const { openHistoryRange } = jest.requireMock('@/shared/app/historyRange') as {
  openHistoryRange: jest.Mock;
};

beforeEach(() => jest.clearAllMocks());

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
