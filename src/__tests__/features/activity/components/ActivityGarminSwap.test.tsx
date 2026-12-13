/**
 * Scenario: an activity intervals.icu imported from Garmin, opened with a
 * Garmin key connected.
 *
 * Expected behaviour: nothing renders unless the engine offers the swap; the
 * button asks before it replaces anything; a swap that landed says so and
 * reads the engine's state again; and Undo shows once a swap has kept the
 * earlier file.
 */

import React from 'react';
import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { FfiSwapOutcome, FfiSwapState } from 'veloqrs';

import { ActivityGarminSwap } from '@/features/activity/components/ActivityGarminSwap';
import * as engine from '@/shared/native/garminSwap';
import { confirmAction } from '@/shared/ui/dialog';
import * as recording from '@/features/recording';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import enGB from '@/i18n/locales/en-GB.json';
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
const match = engine.garminSwapMatch as jest.Mock;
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
  vaultIt.each([
    ['the Garmin entry is off', { experimentalFeatures: { garminUpdate: false } }],
    ['the Garmin entry was never chosen', { experimentalFeatures: {} }],
  ])('renders nothing and asks the engine nothing when %s', async (_name, change) => {
    useDebugStore.setState(change);
    state.mockResolvedValue(FfiSwapState.Available);
    render(<ActivityGarminSwap activityId="i1" />);
    await new Promise((resolve) => setImmediate(resolve));
    expect(screen.queryByTestId('activity-i1-garmin-swap')).toBeNull();
    expect(state).not.toHaveBeenCalled();
  });

  vaultIt('renders nothing while the engine offers nothing', async () => {
    state.mockResolvedValue(FfiSwapState.Hidden);
    render(<ActivityGarminSwap activityId="i1" />);
    await waitFor(() => expect(state).toHaveBeenCalledWith('i1'));
    expect(screen.queryByTestId('activity-i1-garmin-swap')).toBeNull();
  });

  vaultIt('renders nothing when the engine read fails', async () => {
    state.mockRejectedValue(new Error('closed'));
    render(<ActivityGarminSwap activityId="i1" />);
    await waitFor(() => expect(state).toHaveBeenCalled());
    expect(screen.queryByTestId('activity-i1-garmin-swap')).toBeNull();
  });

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

  vaultIt('says Garmin holds nothing more when the check finds the files alike', async () => {
    state.mockResolvedValue(FfiSwapState.Checkable);
    check.mockResolvedValue(FfiSwapState.Unchanged);
    render(<ActivityGarminSwap activityId="i1" />);

    fireEvent.press(await screen.findByTestId('activity-i1-garmin-check-button'));

    expect(await screen.findByTestId('activity-i1-garmin-nothing-more')).toBeTruthy();
    expect(screen.queryByTestId('activity-i1-garmin-swap-button')).toBeNull();
  });

  it('keeps Check Garmin and says so when the check call fails', async () => {
    state.mockResolvedValue(FfiSwapState.Checkable);
    check.mockRejectedValue(new Error('closed'));
    render(<ActivityGarminSwap activityId="i1" />);

    fireEvent.press(await screen.findByTestId('activity-i1-garmin-check-button'));

    expect(await screen.findByText('activity.garminSwap.failed')).toBeTruthy();
    expect(screen.getByTestId('activity-i1-garmin-check-button')).toBeTruthy();
  });

  vaultIt('tells the athlete the confirmation marks the intervals as edited', async () => {
    state.mockResolvedValue(FfiSwapState.Available);
    render(<ActivityGarminSwap activityId="i1" />);
    fireEvent.press(await screen.findByTestId('activity-i1-garmin-swap-button'));

    expect(confirm.mock.calls[0][0].message).toBe('activity.garminSwap.confirmMessage');
    expect(enGB.activity.garminSwap.confirmMessage).toContain('edited by you');
  });

  vaultIt(
    'asks with the no-undo wording for a fillable activity, and says so under the button',
    async () => {
      state.mockResolvedValue(FfiSwapState.Fillable);
      render(<ActivityGarminSwap activityId="i1" />);
      fireEvent.press(await screen.findByTestId('activity-i1-garmin-swap-button'));

      expect(confirm.mock.calls[0][0].message).toBe('activity.garminSwap.confirmStub');
      expect(screen.getByText('activity.garminSwap.detailStub')).toBeTruthy();
      expect(screen.queryByText('activity.garminSwap.detail')).toBeNull();
      expect(enGB.activity.garminSwap.confirmStub).toContain('cannot be undone');
      expect(enGB.activity.garminSwap.confirmStub).toContain('hidden from apps');
      expect(enGB.activity.garminSwap.confirmMessage).toContain('hidden from apps');
    }
  );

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

describe('the match a check found', () => {
  const found = {
    garminId: '18342901776',
    garmin: {
      sizeBytes: 123_456,
      startUnix: 1_773_471_600,
      device: 'Garmin 3122',
      recordCount: 3600,
    },
    intervals: {
      sizeBytes: 98_000,
      startUnix: 1_773_471_600,
      device: undefined,
      recordCount: 3600,
    },
    missingFields: ['record.position_lat', 'record.altitude'],
  };

  vaultIt(
    'shows Match found, the Garmin id, both files and the fields Garmin holds alone',
    async () => {
      state.mockResolvedValue(FfiSwapState.Available);
      match.mockResolvedValue(found);
      render(<ActivityGarminSwap activityId="i1" />);

      expect(await screen.findByText('activity.garminSwap.matchFound')).toBeTruthy();
      expect(match).toHaveBeenCalledWith('i1');
      expect(screen.getByTestId('activity-i1-garmin-match-id')).toHaveTextContent(
        'activity.garminSwap.matchId'
      );
      expect(screen.getByText('123.5 KB')).toBeTruthy();
      expect(screen.getByText('98.0 KB')).toBeTruthy();
      expect(screen.getByText('Garmin 3122')).toBeTruthy();
      expect(screen.getAllByText('3,600').length).toBe(2);
      expect(screen.getByText('activity.garminSwap.compare.intervals')).toBeTruthy();
      expect(screen.getByTestId('activity-i1-garmin-match-fields')).toHaveTextContent(
        'activity.garminSwap.compare.missing'
      );
    }
  );

  vaultIt(
    'keeps the match beside Undo and heads the second column as the earlier file',
    async () => {
      state.mockResolvedValue(FfiSwapState.Undoable);
      match.mockResolvedValue(found);
      render(<ActivityGarminSwap activityId="i1" />);

      expect(await screen.findByText('activity.garminSwap.compare.earlier')).toBeTruthy();
      expect(screen.getByTestId('activity-i1-garmin-swap-undo')).toBeTruthy();
    }
  );

  vaultIt('shows no match before a check has been made or when the engine has none', async () => {
    state.mockResolvedValue(FfiSwapState.Checkable);
    match.mockResolvedValue(found);
    render(<ActivityGarminSwap activityId="i1" />);
    await screen.findByTestId('activity-i1-garmin-check-button');
    expect(screen.queryByText('activity.garminSwap.matchFound')).toBeNull();
    expect(match).not.toHaveBeenCalled();
  });

  vaultIt('says no field is missing when the files hold the same fields', async () => {
    state.mockResolvedValue(FfiSwapState.Unchanged);
    match.mockResolvedValue({ ...found, missingFields: [] });
    render(<ActivityGarminSwap activityId="i1" />);
    expect(await screen.findByText('activity.garminSwap.matchFound')).toBeTruthy();
    expect(screen.getByTestId('activity-i1-garmin-match-fields')).toHaveTextContent(
      'activity.garminSwap.compare.noneMissing'
    );
  });
});
