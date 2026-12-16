/**
 * Scenario: the feed holds a stub intervals.icu does not serve, with the
 * engine's verdict on its card.
 *
 * Expected behaviour: a Garmin stub with a key offers the update and asks
 * before running it, one without a key points at the connector, a stub from
 * another source carries a plain line, a served card carries nothing, and
 * with the experimental switch off none of them draws.
 */

import React from 'react';
import { configure, fireEvent, render, screen } from '@testing-library/react-native';
import { FfiStubVerdict } from 'veloqrs';

import { ActivityStubAction } from '@/features/activity/components/ActivityStubAction';
import { navigateTo } from '@/shared/app/navigation';
import { confirmAction } from '@/shared/ui/dialog';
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

const garminState = require('@/shared/native/garminSwap').garminSwapState as jest.Mock;
const upgradeHook = jest.mocked(usePermissionUpgrade);
const idleUpgrade = {
  upgradePermissions: jest.fn(),
  isUpgrading: false,
  error: null,
  offersApiKey: false,
};

const draw = (verdict: FfiStubVerdict) =>
  render(<ActivityStubAction activityId="a1" verdict={verdict} />);

beforeEach(() => {
  jest.clearAllMocks();
  upgradeHook.mockReturnValue(idleUpgrade);
  useDebugStore.setState({
    experimentalFeatures: { garminUpdate: true },
  });
});

it('offers the update for a Garmin stub, asks first, and reads no state to draw it', async () => {
  await draw(FfiStubVerdict.GarminUpdatable);
  fireEvent.press(screen.getByText('activity.stubCard.update'));
  await screen.findByTestId('activity-card-a1-stub-update');
  expect(confirmAction).toHaveBeenCalledTimes(1);
  expect(garminState).not.toHaveBeenCalled();
});

vaultIt('confirms with the wording that says the update cannot be undone', async () => {
  await draw(FfiStubVerdict.GarminUpdatable);
  fireEvent.press(screen.getByText('activity.stubCard.update'));
  await screen.findByTestId('activity-card-a1-stub-update');
  expect((confirmAction as jest.Mock).mock.calls[0][0].message).toBe(
    'activity.garminSwap.confirmStub'
  );
});

it('shows a failed upgrade on the card line, so a failed tap is not silent', async () => {
  upgradeHook.mockReturnValue({ ...idleUpgrade, error: 'login.oauthUnreachable' });
  await draw(FfiStubVerdict.GarminUpdatable);
  expect(screen.getByText('login.oauthUnreachable')).toBeTruthy();
  expect(screen.queryByText('recording.signOutForApiKey')).toBeNull();
});

vaultIt('points a stub with no key at the connector', async () => {
  await draw(FfiStubVerdict.NoKey);
  fireEvent.press(screen.getByText('activity.stubCard.noKey'));
  expect(navigateTo).toHaveBeenCalledWith('/sheets/add-source');
  expect(screen.queryByText('activity.stubCard.update')).toBeNull();
});

vaultIt('draws a plain line with no action for a stub from another source', async () => {
  await draw(FfiStubVerdict.OtherSource);
  expect(screen.getByText('activity.stubCard.otherSource')).toBeTruthy();
  expect(screen.queryByText('activity.stubCard.update')).toBeNull();
  expect(screen.queryByTestId('activity-card-a1-stub-connect')).toBeNull();
});

vaultIt('draws nothing for a served card', async () => {
  await draw(FfiStubVerdict.NotStub);
  expect(screen.toJSON()).toBeNull();
});

vaultIt('draws nothing while the experimental switch is off', async () => {
  useDebugStore.setState({ experimentalFeatures: {} });
  await draw(FfiStubVerdict.GarminUpdatable);
  expect(screen.toJSON()).toBeNull();
});
