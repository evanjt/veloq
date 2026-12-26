/**
 * Scenario: the history card opens for a section that merged away, so its row is gone.
 *
 * Expected behaviour: the card heads the ledger with how and when the section left and a link
 * to the survivor, lists the ledger rows, and offers no Revert or Unpin.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { SectionHistoryCard } from '@/features/routes/screens/SectionHistoryCard';

jest.mock('react-i18next', () => require('../../../__shared__/i18nMock').keysWithValues());
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: {} }),
  useMetricSystem: () => true,
}));

const mockOpenDetail = jest.fn();
jest.mock('@/shared/app/MapSheetCards', () => ({
  useOpenDetail: () => mockOpenDetail,
}));
jest.mock('@/shared/app/MapSheetHost', () => ({ useMapSheetCard: () => null }));
jest.mock('@/features/routes/components', () => ({ DetailFallback: () => null }));
jest.mock('@/features/routes/screens/SheetCardScroll', () => ({
  SheetCardScroll: ({ children }: { children: React.ReactNode }) => children,
}));

const mockDetail = {
  data: null as unknown,
  status: { kind: 'missing' },
  ledger: undefined,
  retirement: {
    kind: 'merged',
    at: '2026-09-12 08:00:00',
    into: 'sec-2',
    intoName: 'Hill climb',
    restorableVersion: 2,
  },
};
jest.mock('@/features/routes/hooks/useSectionDetailData', () => ({
  useSectionDetailData: () => mockDetail,
}));
jest.mock('@/features/routes/hooks/useSectionLedger', () => ({
  useSectionLedger: () => ({
    versions: [1, 2, 3].map((version) => ({
      version,
      createdAt: '2026-08-01 06:00:00',
      milestone: false,
      pinned: version === 1,
    })),
    pinnedVersion: 1,
    isReverting: false,
    revert: jest.fn(),
    unpin: jest.fn(),
  }),
}));
jest.mock('@/features/routes/hooks/useLedgerActivityNames', () => ({
  useLedgerActivityNames: () => ({}),
}));
jest.mock('@/features/routes/hooks/useSectionHistory', () => ({
  useSectionHistory: () => [
    { id: 2, at: '2026-09-12 08:00:00', kind: 'merged', details: undefined, geometryVersion: null },
    { id: 1, at: '2026-08-03 08:00:00', kind: 'recut', details: undefined, geometryVersion: 2 },
  ],
}));

beforeEach(() => jest.clearAllMocks());

describe('the history card for a section that has left', () => {
  it('draws the ledger and how the section left, not Section not found', () => {
    const screen = render(<SectionHistoryCard id="sec-1" />);

    expect(screen.getByTestId('section-history-panel')).toBeTruthy();
    expect(screen.getByTestId('section-history-event-merged')).toBeTruthy();
    expect(screen.getByTestId('section-history-event-recut')).toBeTruthy();
    expect(screen.getByTestId('section-history-retirement')).toBeTruthy();
    expect(screen.getByTestId('section-history-retirement')).toHaveTextContent(/kind_merged/);
  });

  it('links the survivor and offers no Revert or Unpin', () => {
    const screen = render(<SectionHistoryCard id="sec-1" />);

    fireEvent.press(screen.getByTestId('section-history-retirement-open'));
    expect(mockOpenDetail).toHaveBeenCalledWith({ kind: 'section', id: 'sec-2' });
    expect(screen.queryByTestId('section-history-unpin')).toBeNull();
    expect(screen.queryByTestId('section-version-2-revert')).toBeNull();
    expect(screen.queryByTestId('section-version-3-revert')).toBeNull();
  });

  it('offers Restore when the engine names a version, and not otherwise', () => {
    const screen = render(<SectionHistoryCard id="sec-1" />);
    expect(screen.getByTestId('retired-row-restore-sec-1')).toBeTruthy();
    screen.unmount();

    const kept = mockDetail.retirement.restorableVersion;
    delete (mockDetail.retirement as { restorableVersion?: number }).restorableVersion;
    const bare = render(<SectionHistoryCard id="sec-1" />);
    expect(bare.queryByTestId('retired-row-restore-sec-1')).toBeNull();
    mockDetail.retirement.restorableVersion = kept;
  });
});
