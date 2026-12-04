/**
 * Scenario: an opened Garmin import that intervals.icu holds. The row's Connect
 * Garmin action is the only way from the ride to the connector that fills it.
 *
 * Expected behaviour: pressing Connect Garmin opens the Garmin connector, and
 * the press does not also open the row's explanation.
 */

import React from 'react';
import { configure, fireEvent, render, screen } from '@testing-library/react-native';

import { ActivityHeldBackNotice } from '@/features/activity/components/ActivityHeldBack';
import { navigateTo } from '@/shared/app/navigation';
import { useDebugStore } from '@/features/settings/stores/DebugStore';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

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
