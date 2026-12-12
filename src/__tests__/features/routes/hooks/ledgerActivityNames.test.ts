/**
 * Scenario: the section history panel draws three chips per change and a count
 * that opens the rest in place, and a long-lived section carries many changes.
 *
 * Expected behaviour: one read covers every chip the panel can draw, the ones
 * behind a count included, so no opened ride falls back to its id.
 */

import { renderHook } from '@testing-library/react-native';
import { ledgerChipIds, NO_EVENT_DETAILS } from '@/features/routes/lib/sectionLedger';
import { useLedgerActivityNames } from '@/features/routes/hooks/useLedgerActivityNames';
import type { FfiSectionEventDetails } from 'veloqrs';
import type { SectionHistoryEvent } from '@/features/routes/hooks/useSectionLedger';

const mockGetActivityNames = jest.fn();

jest.mock('veloqrs', () => ({
  ...require('@/__tests__/__shared__/veloqrsStub'),
  activities: { getActivityNames: (...args: unknown[]) => mockGetActivityNames(...args) },
}));
jest.mock('@/shared/native/useEngineSubscription', () => ({
  useEngineRead: () => (read: (engine: unknown) => unknown) => read({}),
}));

const event = (id: number, details: Partial<FfiSectionEventDetails>): SectionHistoryEvent => ({
  id,
  at: '2026-08-20 00:00:00',
  kind: 'recut',
  details: { ...NO_EVENT_DETAILS, ...details },
  geometryVersion: null,
});

describe('ledgerChipIds', () => {
  it('gathers the ids off every change and leaves the fork list, which is not drawn', () => {
    const history = [
      event(1, { around: ['a', 'b'], forkAround: ['f'] }),
      event(2, { around: ['c'] }),
    ];

    expect(ledgerChipIds(history)).toEqual(['a', 'b', 'c']);
  });

  vaultIt('asks for each id once, however many changes name it', () => {
    const history = [event(1, { around: ['a', 'b'] }), event(2, { around: ['b', 'a'] })];

    expect(ledgerChipIds(history)).toEqual(['a', 'b']);
  });

  it('asks for every ride a change names, since its count opens them all', () => {
    const history = [event(1, { around: ['a', 'b', 'c', 'd'] })];

    expect(ledgerChipIds(history)).toEqual(['a', 'b', 'c', 'd']);
  });

  vaultIt('reads nothing out of a change with no details', () => {
    const history: SectionHistoryEvent[] = [
      { id: 1, at: '2026-08-20 00:00:00', kind: 'formed', details: undefined, geometryVersion: 1 },
    ];

    expect(ledgerChipIds(history)).toEqual([]);
  });
});

describe('useLedgerActivityNames', () => {
  it('reads the name of every ride a change names, the ones behind its count too', () => {
    mockGetActivityNames.mockReturnValue([]);
    const history = [event(1, { around: ['a', 'b', 'c', 'd', 'e'] })];

    renderHook(() => useLedgerActivityNames(history));

    expect(mockGetActivityNames).toHaveBeenCalledWith(['a', 'b', 'c', 'd', 'e']);
  });
});
