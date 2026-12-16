/**
 * Scenario: intervals.icu holds an activity but does not serve it to apps, and
 * the engine reports that on the activity's detail read, with its verdict on
 * the stub.
 *
 * Expected behaviour: the ride shows one row, "Not shared by intervals.icu".
 * Its explanation sits behind the row's expand. A Garmin stub with no key
 * connected offers Connect Garmin on the row, in any library the Garmin account
 * shows in. With a key connected it offers the update, which waits on Garmin's
 * switch. Any other source offers no action.
 */

import React from 'react';
import { configure, fireEvent, render, screen } from '@testing-library/react-native';
import { FfiStubVerdict } from 'veloqrs';

import { ActivityHeldBackNotice } from '@/features/activity/components/ActivityHeldBack';
import { navigateTo } from '@/shared/app/navigation';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { usePermissionUpgrade } from '@/features/recording';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/native/syncRefresh', () => ({ requestSyncRefresh: jest.fn() }));
jest.mock('@/shared/native/garminSwap', () => ({
  garminSwapState: jest.fn(),
  garminSwapReplace: jest.fn(),
  garminSwapUndo: jest.fn(),
}));
jest.mock('@/shared/ui/dialog', () => ({ confirmAction: jest.fn() }));
jest.mock('@/features/recording', () => ({
  useWriteAccessMissing: () => false,
  usePermissionUpgrade: jest.fn(),
}));

describe('ActivityHeldBackNotice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ authMethod: null, isDemoMode: false });
    jest.mocked(usePermissionUpgrade).mockReturnValue({
      upgradePermissions: jest.fn(),
      isUpgrading: false,
      error: null,
      offersApiKey: false,
    });
    useDebugStore.setState({
      experimentalFeatures: { garminUpdate: true },
    });
  });

  it("names no Garmin and offers no connector in a demo while Garmin's switch is off", () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
    render(<ActivityHeldBackNotice activityId="h1" stub={FfiStubVerdict.NoKey} />);
    fireEvent.press(screen.getByTestId('activity-h1-held-back'));

    expect(screen.getByText('activity.heldBack.detail')).toBeTruthy();
    expect(screen.queryByTestId('activity-h1-held-back-connect-garmin')).toBeNull();
  });

  it('offers the connector to an intervals.icu library with the choices empty', () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    useAuthStore.setState({ authMethod: 'oauth', isDemoMode: false });
    render(<ActivityHeldBackNotice activityId="h1" stub={FfiStubVerdict.NoKey} />);

    expect(screen.getByTestId('activity-h1-held-back-connect-garmin')).toBeTruthy();
  });

  it('keeps the explanation behind the row until it is expanded', () => {
    render(<ActivityHeldBackNotice activityId="h1" stub={FfiStubVerdict.NoKey} />);
    expect(screen.queryByText('activity.heldBack.detailGarmin')).toBeNull();

    fireEvent.press(screen.getByTestId('activity-h1-held-back'));

    expect(screen.getByText('activity.heldBack.detailGarmin')).toBeTruthy();
  });

  it('offers Connect Garmin on the row when no key is connected', () => {
    render(<ActivityHeldBackNotice activityId="h1" stub={FfiStubVerdict.NoKey} />);

    expect(screen.getByTestId('activity-h1-held-back')).toBeTruthy();
    expect(screen.getByText('activity.heldBack.connectGarmin')).toBeTruthy();
  });

  it('offers the update, not Connect Garmin, when a key is connected', () => {
    render(<ActivityHeldBackNotice activityId="h1" stub={FfiStubVerdict.GarminUpdatable} />);

    expect(screen.queryByTestId('activity-h1-held-back-connect-garmin')).toBeNull();
    expect(screen.getByTestId('activity-card-h1-stub-update')).toBeTruthy();
  });

  it("offers no update while Garmin's switch is off, even with a key connected", () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    render(<ActivityHeldBackNotice activityId="h1" stub={FfiStubVerdict.GarminUpdatable} />);

    expect(screen.queryByTestId('activity-card-h1-stub-update')).toBeNull();
  });

  it('shows the intervals.icu explanation and no action for another source', () => {
    render(<ActivityHeldBackNotice activityId="h2" stub={FfiStubVerdict.OtherSource} />);
    fireEvent.press(screen.getByTestId('activity-h2-held-back'));

    expect(screen.getByText('activity.heldBack.detail')).toBeTruthy();
    expect(screen.queryByText('activity.heldBack.connectGarmin')).toBeNull();
    expect(screen.queryByTestId('activity-h2-held-back-connect-garmin')).toBeNull();
    expect(screen.queryByTestId('activity-card-h2-stub-update')).toBeNull();
  });
});

describe('the held-back notice connector action', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
  });

  it('opens the Garmin connector from Connect Garmin', () => {
    render(<ActivityHeldBackNotice activityId="h1" stub={FfiStubVerdict.NoKey} />);

    fireEvent.press(screen.getByTestId('activity-h1-held-back-connect-garmin'));

    expect(navigateTo).toHaveBeenCalledWith('/sheets/add-source');
    expect(screen.queryByText('activity.heldBack.detailGarmin')).toBeNull();
  });
});
