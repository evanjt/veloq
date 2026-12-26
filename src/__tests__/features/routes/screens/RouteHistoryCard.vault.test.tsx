/**
 * Scenario: a route that merged away holds two pages of history: a moved line and a folded run of
 * quiet joins, then the route forming.
 *
 * Expected behaviour: the card says how the route left and opens the survivor, lists the first
 * page, folds the quiet run into one muted line, reads the older page from the engine's cursor
 * when asked, and ends with when recording began. Opened on the oldest change, it reads every
 * page up to it and marks it.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { RouteHistoryCard } from '@/features/routes/screens/RouteHistoryCard';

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
jest.mock('@/features/routes/components', () => ({ DetailFallback: () => null }));
jest.mock('@/features/routes/screens/SheetCardScroll', () => ({
  SheetCardScroll: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/features/routes/hooks/useRouteDetailData', () => ({
  useRouteDetailData: () => ({
    status: { kind: 'missing' },
    data: null,
    retirement: {
      kind: 'merged',
      at: '2026-09-12 08:00:00',
      into: 'r_7',
      intoName: 'River loop',
    },
  }),
}));

const line = (id: number, kind: string, extra: object = {}) => ({
  id,
  at: '2026-08-03 08:00:00',
  kind,
  quietCount: 0,
  countBefore: null,
  countAfter: null,
  activitiesIn: [],
  activitiesOut: [],
  routes: [],
  referenceAfter: null,
  lengthBefore: null,
  lengthAfter: null,
  nameBefore: null,
  nameAfter: null,
  ...extra,
});

const mockGetRouteHistory = jest.fn((_id: string, before: number | undefined, _limit: number) =>
  before === undefined
    ? {
        events: [
          line(9, 'reference_moved', { referenceAfter: { id: 'a2', name: 'Tuesday lap' } }),
          line(5, 'joined', { quietCount: 3 }),
        ],
        nextBefore: 5,
      }
    : { events: [line(2, 'formed', { countAfter: 3 })], nextBefore: null }
);
jest.mock('veloqrs', () =>
  require('../../../__shared__/veloqrsStub').withOverrides({
    routes: {
      getRouteHistory: (id: string, before: number | undefined, limit: number) =>
        mockGetRouteHistory(id, before, limit),
    },
  })
);

beforeEach(() => jest.clearAllMocks());

describe('the history card for a route that merged away', () => {
  it('says where the route went and opens the survivor', () => {
    const screen = render(<RouteHistoryCard id="r_1" />);

    expect(screen.getByTestId('route-history-retirement')).toHaveTextContent(/retired_merged/);
    fireEvent.press(screen.getByTestId('route-history-retirement-open'));
    expect(mockOpenDetail).toHaveBeenCalledWith({ kind: 'route', id: 'r_7' });
  });

  it('folds the quiet run, then reads the older page from the cursor', () => {
    const screen = render(<RouteHistoryCard id="r_1" />);

    expect(screen.getByTestId('route-history-event-9')).toHaveTextContent(/Tuesday lap/);
    expect(screen.getByTestId('route-history-event-5')).toHaveTextContent(
      /routeHistory\.quiet:\{"count":3\}/
    );
    expect(screen.queryByTestId('route-history-event-2')).toBeNull();

    fireEvent.press(screen.getByTestId('route-history-older'));

    expect(mockGetRouteHistory).toHaveBeenLastCalledWith('r_1', 5, expect.any(Number));
    expect(screen.getByTestId('route-history-event-2')).toBeTruthy();
    expect(screen.queryByTestId('route-history-older')).toBeNull();
  });

  it('reads up to the change it was opened on and marks it', () => {
    const screen = render(<RouteHistoryCard id="r_1" event="2" />);

    expect(screen.getByTestId('route-history-event-2').props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByTestId('route-history-event-9').props.accessibilityState).toBeUndefined();
  });
});
