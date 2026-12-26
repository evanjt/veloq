/**
 * Scenario: an activity joined a route, and another of its routes has since merged away. The
 * Route tab lists each change that names it through i18next's real en-GB bundle, with or without a
 * route the activity matches now.
 * Expected behaviour: a change row draws under the performance block, and alone under the empty
 * state when no route matches. A press opens that entry in the route's history.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import type { ActivityRouteChange } from 'veloqrs';
import { ActivityRoutesSection } from '@/features/activity/components/ActivityRoutesSection';
import { resolvedLocale } from '../../../i18n/resolvedLocale';

const mockOpenDetail = jest.fn();
jest.mock('@/shared/app/MapSheetCards', () => ({
  useOpenDetail: () => mockOpenDetail,
}));
jest.mock('@/features/routes', () => ({
  ...jest.requireActual('@/features/routes/lib/sectionLedger'),
  ...jest.requireActual('@/features/routes/lib/routeChangeCopy'),
  RoutePerformanceSection: () => null,
  DataRangeFooter: () => null,
}));

const joined = {
  routeId: 'r_2',
  routeName: 'River loop',
  available: true,
  survivor: null,
  relation: 'joined',
  matchPercentage: 96,
  referenceBefore: null,
  event: {
    id: 14,
    at: '2026-09-12 08:15:00',
    kind: 'joined',
    quietCount: 0,
    countBefore: 1,
    countAfter: 2,
    activitiesIn: [{ id: 'a1', name: 'Morning ride' }],
    activitiesOut: [],
    routes: [{ id: 'r_1', name: 'Long river loop', available: false }],
    referenceAfter: null,
  },
} as unknown as ActivityRouteChange;

async function renderTab(hasMatchedRoute: boolean, routeChanges: ActivityRouteChange[]) {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en-GB',
    resources: { 'en-GB': { translation: resolvedLocale('en-GB') } },
    interpolation: { escapeValue: false },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <ActivityRoutesSection
        activityId="a1"
        activityType="Ride"
        hasMatchedRoute={hasMatchedRoute}
        routeImprovementSeconds={null}
        routeGapSeconds={null}
        routeUsualGapSeconds={null}
        cacheDays={90}
        isDark={false}
        routeGroups={[]}
        routeChanges={routeChanges}
      />
    </I18nextProvider>
  );
}

describe('ActivityRoutesSection route changes', () => {
  beforeEach(() => mockOpenDetail.mockClear());

  it('draws a change with a matched route, with its match', async () => {
    const screen = await renderTab(true, [joined]);
    expect(screen.getByText('River loop')).toBeTruthy();
    expect(screen.getByText('1 activity joined from Long river loop')).toBeTruthy();
    expect(screen.getByText('96% match')).toBeTruthy();
  });

  it('draws a change of a route that has gone, with no route matched now', async () => {
    const { matchPercentage: _held, ...rest } = joined;
    const gone = { ...rest, available: false } as unknown as ActivityRouteChange;
    const screen = await renderTab(false, [gone]);
    expect(screen.getByText('No route match yet')).toBeTruthy();
    expect(screen.getByTestId('activity-route-change-14')).toBeTruthy();
    expect(screen.queryByText(/% match/)).toBeNull();
  });

  it('opens the route history at the change', async () => {
    const screen = await renderTab(true, [joined]);
    fireEvent.press(screen.getByTestId('activity-route-change-14'));
    expect(mockOpenDetail).toHaveBeenCalledWith({
      kind: 'route-history',
      id: 'r_2',
      params: { event: '14' },
    });
  });

  it('draws nothing when no change names the activity', async () => {
    const screen = await renderTab(true, []);
    expect(screen.queryByTestId('activity-route-changes')).toBeNull();
  });
});
