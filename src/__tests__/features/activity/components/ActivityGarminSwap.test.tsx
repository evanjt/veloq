/**
 * Scenario: an activity intervals.icu imported from Garmin, opened with a
 * Garmin key connected.
 *
 * Expected behaviour: nothing renders unless the engine offers the swap; the
 * button asks before it replaces anything; a swap that landed says so and
 * reads the engine's state again; and Undo shows once a swap has kept the
 * earlier file.
 */

import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { FfiSwapOutcome, FfiSwapState } from 'veloqrs';

import { ActivityGarminSwap } from '@/features/activity/components/ActivityGarminSwap';
import * as engine from '@/shared/native/garminSwap';
import { confirmAction } from '@/shared/ui/dialog';
import * as recording from '@/features/recording';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { switchToApiKeySignIn } from '@/features/auth';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/format/format', () => ({
  ...jest.requireActual('@/shared/format/format'),
  formatDateTime: (ms: number) => `at ${ms}`,
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/native/syncRefresh', () => ({ requestSyncRefresh: jest.fn() }));
jest.mock('@/shared/native/garminSwap', () => ({
  garminSwapState: jest.fn(),
  garminSwapCheck: jest.fn(),
  garminSwapMatch: jest.fn(),
  garminSwapReplace: jest.fn(),
  garminSwapUndo: jest.fn(),
}));
jest.mock('@/shared/ui/dialog', () => ({ confirmAction: jest.fn() }));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({}),
}));
jest.mock('@/features/auth', () => ({ switchToApiKeySignIn: jest.fn() }));
jest.mock('@/features/recording', () => {
  const { Pressable, Text } = require('react-native');
  const R = require('react');
  return {
    useWriteAccessMissing: jest.fn(),
    usePermissionUpgrade: jest.fn(),
    useSwitchToApiKey: jest.requireActual('@/features/recording/hooks/useSwitchToApiKey')
      .useSwitchToApiKey,
    UseApiKeyButton: jest.requireActual('@/features/recording/components/UseApiKeyButton')
      .UseApiKeyButton,
    GrantAccessButton: ({ onPress, testID }: { onPress: () => void; testID?: string }) =>
      R.createElement(
        Pressable,
        { onPress, testID },
        R.createElement(Text, null, 'recording.grantAccess')
      ),
  };
});

const state = engine.garminSwapState as jest.Mock;
const check = engine.garminSwapCheck as jest.Mock;
const replace = engine.garminSwapReplace as jest.Mock;
const undo = engine.garminSwapUndo as jest.Mock;
const confirm = confirmAction as jest.Mock;

const writeMissing = recording.useWriteAccessMissing as jest.Mock;
const upgradeHook = recording.usePermissionUpgrade as jest.Mock;
const upgrade = jest.fn();
const switchMock = jest.mocked(switchToApiKeySignIn);

beforeEach(() => {
  jest.resetAllMocks();
  useDebugStore.setState({
    experimentalFeatures: { garminUpdate: true },
  });
  writeMissing.mockReturnValue(false);
  upgrade.mockResolvedValue({ granted: true, error: null });
  upgradeHook.mockReturnValue({
    upgradePermissions: upgrade,
    isUpgrading: false,
    error: null,
    offersApiKey: false,
  });
  switchMock.mockResolvedValue(undefined);
});

describe('ActivityGarminSwap', () => {
  it('offers the swap marked experimental, and replaces only after the confirmation', async () => {
    state.mockResolvedValueOnce(FfiSwapState.Available).mockResolvedValue(FfiSwapState.Undoable);
    replace.mockResolvedValue({ outcome: FfiSwapOutcome.Replaced });
    render(<ActivityGarminSwap activityId="i1" />);

    const button = await screen.findByTestId('activity-i1-garmin-swap-button');
    expect(screen.getByText('activity.garminSwap.badge')).toBeTruthy();
    expect(screen.getByText('activity.garminSwap.detail')).toBeTruthy();

    fireEvent.press(button);
    expect(replace).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(1);

    confirm.mock.calls[0][0].onConfirm();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('i1'));
    expect(await screen.findByText('activity.garminSwap.replaced')).toBeTruthy();
    expect(await screen.findByTestId('activity-i1-garmin-swap-undo')).toBeTruthy();
    expect(screen.queryByTestId('activity-i1-garmin-swap-button')).toBeNull();
  });

  it('offers Check Garmin for an unchecked import and the swap only once the check finds more', async () => {
    state.mockResolvedValue(FfiSwapState.Checkable);
    check.mockResolvedValue(FfiSwapState.Available);
    render(<ActivityGarminSwap activityId="i1" />);

    const button = await screen.findByTestId('activity-i1-garmin-check-button');
    expect(screen.queryByTestId('activity-i1-garmin-swap-button')).toBeNull();
    expect(check).not.toHaveBeenCalled();

    fireEvent.press(button);
    expect(await screen.findByTestId('activity-i1-garmin-swap-button')).toBeTruthy();
    expect(check).toHaveBeenCalledWith('i1');
    expect(screen.queryByTestId('activity-i1-garmin-check-button')).toBeNull();
  });

  it('keeps Check Garmin and says so when the check call fails', async () => {
    state.mockResolvedValue(FfiSwapState.Checkable);
    check.mockRejectedValue(new Error('closed'));
    render(<ActivityGarminSwap activityId="i1" />);

    fireEvent.press(await screen.findByTestId('activity-i1-garmin-check-button'));

    expect(await screen.findByText('activity.garminSwap.failed')).toBeTruthy();
    expect(screen.getByTestId('activity-i1-garmin-check-button')).toBeTruthy();
  });

  it('says a refusal changed nothing and keeps the offer', async () => {
    state.mockResolvedValue(FfiSwapState.Available);
    replace.mockResolvedValue({ outcome: FfiSwapOutcome.Refused, detail: 'no' });
    render(<ActivityGarminSwap activityId="i1" />);
    await screen.findByTestId('activity-i1-garmin-swap-button');
    fireEvent.press(screen.getByTestId('activity-i1-garmin-swap-button'));
    confirm.mock.calls[0][0].onConfirm();

    expect(await screen.findByText('activity.garminSwap.refused')).toBeTruthy();
    expect(screen.getByTestId('activity-i1-garmin-swap-button')).toBeTruthy();
  });

  it('says a swap in doubt may have gone through, never that nothing changed, and offers the undo', async () => {
    state.mockResolvedValueOnce(FfiSwapState.Available).mockResolvedValue(FfiSwapState.Undoable);
    replace.mockResolvedValue({ outcome: FfiSwapOutcome.InDoubt });
    render(<ActivityGarminSwap activityId="i1" />);
    await screen.findByTestId('activity-i1-garmin-swap-button');
    fireEvent.press(screen.getByTestId('activity-i1-garmin-swap-button'));
    confirm.mock.calls[0][0].onConfirm();

    expect(await screen.findByText('activity.garminSwap.inDoubt')).toBeTruthy();
    expect(screen.queryByText('activity.garminSwap.failed')).toBeNull();
    expect(await screen.findByTestId('activity-i1-garmin-swap-undo')).toBeTruthy();
  });

  it('undoes a swap and goes back to nothing offered when the files match again', async () => {
    state.mockResolvedValueOnce(FfiSwapState.Undoable).mockResolvedValue(FfiSwapState.Available);
    undo.mockResolvedValue({ outcome: FfiSwapOutcome.Restored });
    render(<ActivityGarminSwap activityId="i1" />);

    fireEvent.press(await screen.findByTestId('activity-i1-garmin-swap-undo'));

    await waitFor(() => expect(undo).toHaveBeenCalledWith('i1'));
    expect(await screen.findByText('activity.garminSwap.restored')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  describe('write access', () => {
    const tap = async () => {
      state.mockResolvedValue(FfiSwapState.Available);
      render(<ActivityGarminSwap activityId="i1" />);
      fireEvent.press(await screen.findByTestId('activity-i1-garmin-swap-button'));
    };

    it('asks for write access at the tap on a session without it, then confirms', async () => {
      writeMissing.mockReturnValue(true);
      await tap();
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      expect(upgrade).toHaveBeenCalledTimes(1);
      expect(replace).not.toHaveBeenCalled();
    });

    it('goes no further when the upgrade is cancelled, and shows no error', async () => {
      writeMissing.mockReturnValue(true);
      upgrade.mockResolvedValue({ granted: false, error: null });
      await tap();
      await waitFor(() => expect(upgrade).toHaveBeenCalled());
      expect(confirm).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      expect(screen.queryByTestId('activity-i1-garmin-swap-upgrade-error')).toBeNull();
      expect(screen.getByTestId('activity-i1-garmin-swap-button')).toBeTruthy();
    });

    it('shows the upgrade error and does not swap when the upgrade fails', async () => {
      writeMissing.mockReturnValue(true);
      upgrade.mockResolvedValue({ granted: false, error: 'not granted' });
      upgradeHook.mockReturnValue({
        upgradePermissions: upgrade,
        isUpgrading: false,
        error: 'not granted',
      });
      await tap();
      await waitFor(() => expect(upgrade).toHaveBeenCalled());
      expect(confirm).not.toHaveBeenCalled();
      expect(await screen.findByText('not granted')).toBeTruthy();
    });

    it('runs no upgrade for a session that already can write', async () => {
      await tap();
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(upgrade).not.toHaveBeenCalled();
    });

    it('offers Grant access beside a swap the engine reports as permission blocked', async () => {
      state.mockResolvedValue(FfiSwapState.Available);
      replace.mockResolvedValue({ outcome: FfiSwapOutcome.PermissionBlocked });
      render(<ActivityGarminSwap activityId="i1" />);
      fireEvent.press(await screen.findByTestId('activity-i1-garmin-swap-button'));
      confirm.mock.calls[0][0].onConfirm();

      expect(await screen.findByText('activity.garminSwap.permission')).toBeTruthy();
      fireEvent.press(screen.getByTestId('activity-i1-garmin-swap-grant-access'));
      expect(upgrade).toHaveBeenCalledTimes(1);
    });
  });
});

describe('the API key route on a failed upgrade', () => {
  const failedUpgrade = (offersApiKey: boolean) =>
    upgradeHook.mockReturnValue({
      upgradePermissions: upgrade,
      isUpgrading: false,
      error: 'login.oauthUnreachable',
      offersApiKey,
    });

  it('offers the API key route beneath the upgrade error when the sign-in service is down', async () => {
    failedUpgrade(true);
    state.mockResolvedValue(FfiSwapState.Available);
    render(<ActivityGarminSwap activityId="i1" />);

    expect(await screen.findByText('login.oauthUnreachable')).toBeTruthy();
    fireEvent.press(screen.getByText('recording.signOutForApiKey'));

    await waitFor(() => expect(switchMock).toHaveBeenCalledTimes(1));
  });

  it('offers no API key route when the sign-in service answered', async () => {
    failedUpgrade(false);
    state.mockResolvedValue(FfiSwapState.Available);
    render(<ActivityGarminSwap activityId="i1" />);

    expect(await screen.findByText('login.oauthUnreachable')).toBeTruthy();
    expect(screen.queryByText('recording.signOutForApiKey')).toBeNull();
  });

  it('shows a failed sign-out in the same status line in place of the upgrade error', async () => {
    failedUpgrade(true);
    state.mockResolvedValue(FfiSwapState.Available);
    switchMock.mockRejectedValueOnce(new Error('storage unavailable'));
    render(<ActivityGarminSwap activityId="i1" />);

    fireEvent.press(await screen.findByText('recording.signOutForApiKey'));

    expect(await screen.findByText('alerts.failedToDisconnect')).toBeTruthy();
    expect(screen.queryByText('login.oauthUnreachable')).toBeNull();
  });
});
