/**
 * Scenario: the section history card repeated its title under the native header of its route,
 * and the laps card in a map sheet had no title at all, because both cards were told to leave
 * theirs off everywhere.
 *
 * Expected behaviour: a card names itself in the map sheet and leaves the title to the native
 * header on its route, so each screen shows its title once.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { i18n, initialiseI18n } from '@/i18n';
import { SectionHistoryCard } from '@/features/routes/screens/SectionHistoryCard';

const mockParams: { id: string } = { id: 'section-1' };

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: { text: '#000', textSecondary: '#888' } }),
  useMetricSystem: () => true,
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/features/routes/hooks/useSectionDetailData', () => ({
  useSectionDetailData: () => ({
    data: { section: { activityPortions: [] }, history: [], geometryVersions: [] },
    status: { kind: 'open' },
  }),
}));
jest.mock('@/features/routes/hooks/useSectionLedger', () => ({
  useSectionLedger: () => ({
    history: [
      {
        id: 1,
        at: '2026-08-01 00:00:00',
        kind: 'formed',
        details: undefined,
        geometryVersion: 1,
      },
    ],
    versions: [],
    pinnedVersion: null,
    isReverting: false,
    revert: jest.fn(),
    unpin: jest.fn(),
  }),
}));
jest.mock('@/features/routes/hooks/useLedgerActivityNames', () => ({
  useLedgerActivityNames: () => ({}),
}));

const Route = () => {
  const History = require('@/app/section/history/[id]').default;
  return <History />;
};

beforeAll(async () => {
  await initialiseI18n('en-AU');
});

describe('the section history card', () => {
  it('titles itself in a map sheet', async () => {
    const { getAllByRole } = await render(<SectionHistoryCard id="section-1" />);

    expect(getAllByRole('header', { name: i18n.t('sectionHistory.title') })).toHaveLength(1);
  });

  it('leaves the title to the native header on its route', async () => {
    const { getByTestId, queryByRole, queryByText } = await render(<Route />);

    expect(getByTestId('section-history-event-formed')).toBeTruthy();
    expect(queryByRole('header')).toBeNull();
    expect(queryByText(i18n.t('sectionHistory.title'))).toBeNull();
  });
});
