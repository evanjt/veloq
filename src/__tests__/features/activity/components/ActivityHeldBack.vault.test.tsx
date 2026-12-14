/**
 * Scenario: intervals.icu holds an activity but does not serve it to apps, and
 * the engine reports that on the activity's detail read.
 *
 * Expected behaviour: the ride shows one row, "Not shared by intervals.icu".
 * Its explanation sits behind the row's expand. A Garmin import also offers
 * Connect Garmin on the row. Any other source offers no action.
 */

import React from 'react';
import { configure, fireEvent, render, screen } from '@testing-library/react-native';

import { ActivityHeldBackNotice } from '@/features/activity/components/ActivityHeldBack';
import { navigateTo } from '@/shared/app/navigation';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

describe('ActivityHeldBackNotice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ authMethod: null, isDemoMode: false });
    useDebugStore.setState({
      experimentalFeatures: { garminUpdate: true },
    });
  });

  it("names no Garmin and offers no connector in a demo while Garmin's switch is off", () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
    render(
      <ActivityHeldBackNotice
        activityId="h1"
        heldBack={{ source: 'GARMIN_CONNECT', externalId: '5550001' }}
      />
    );
    fireEvent.press(screen.getByTestId('activity-h1-held-back'));

    expect(screen.getByText('activity.heldBack.detail')).toBeTruthy();
    expect(screen.queryByTestId('activity-h1-held-back-connect-garmin')).toBeNull();
  });

  it('offers the connector to an intervals.icu library with the choices empty', () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    useAuthStore.setState({ authMethod: 'oauth', isDemoMode: false });
    render(
      <ActivityHeldBackNotice
        activityId="h1"
        heldBack={{ source: 'GARMIN_CONNECT', externalId: '5550001' }}
      />
    );

    expect(screen.getByTestId('activity-h1-held-back-connect-garmin')).toBeTruthy();
  });

  it('keeps the explanation behind the row until it is expanded', () => {
    render(
      <ActivityHeldBackNotice
        activityId="h1"
        heldBack={{ source: 'GARMIN_CONNECT', externalId: '5550001' }}
      />
    );
    expect(screen.queryByText('activity.heldBack.detailGarmin')).toBeNull();

    fireEvent.press(screen.getByTestId('activity-h1-held-back'));

    expect(screen.getByText('activity.heldBack.detailGarmin')).toBeTruthy();
  });

  it('offers Connect Garmin on the row for a Garmin import', () => {
    render(
      <ActivityHeldBackNotice
        activityId="h1"
        heldBack={{ source: 'GARMIN_CONNECT', externalId: '5550001' }}
      />
    );

    expect(screen.getByTestId('activity-h1-held-back')).toBeTruthy();
    expect(screen.getByText('activity.heldBack.connectGarmin')).toBeTruthy();
  });

  it('shows the intervals.icu explanation and no action for another source', () => {
    render(
      <ActivityHeldBackNotice activityId="h2" heldBack={{ source: 'STRAVA', externalId: '9' }} />
    );
    fireEvent.press(screen.getByTestId('activity-h2-held-back'));

    expect(screen.getByText('activity.heldBack.detail')).toBeTruthy();
    expect(screen.queryByText('activity.heldBack.connectGarmin')).toBeNull();
    expect(screen.queryByTestId('activity-h2-held-back-connect-garmin')).toBeNull();
  });
});

describe('the held-back notice connector action', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
  });

  it('opens the Garmin connector from Connect Garmin', () => {
    render(
      <ActivityHeldBackNotice
        activityId="h1"
        heldBack={{ source: 'GARMIN_CONNECT', externalId: '5550001' }}
      />
    );

    fireEvent.press(screen.getByTestId('activity-h1-held-back-connect-garmin'));

    expect(navigateTo).toHaveBeenCalledWith('/garmin-connector');
    expect(screen.queryByText('activity.heldBack.detailGarmin')).toBeNull();
  });
});
