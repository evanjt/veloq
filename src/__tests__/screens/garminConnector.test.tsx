/**
 * Scenario: the athlete has connected a Garmin key. intervals.icu may import
 * Garmin activities itself, and uploading originals from Veloq would then
 * duplicate them.
 *
 * Expected behaviour: the duplicate warning and the intervals.icu connections
 * link show only when the upload switch is on while intervals.icu's import is
 * on, and Veloq makes no write to intervals.icu's settings either way.
 */

import React from 'react';
import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { GarminConnector } from '@/features/settings/components/GarminConnector';
import { useAuthStore } from '@/shared/app/AuthStore';
import { GARMIN_KEY_STORAGE_KEY, secureStoreIo } from '@/shared/app/credentialKeychain';
import * as engineKey from '@/shared/native/garminKey';
import { FfiSourceKind, FfiSourceScheme, GarminKeyStatus, settings } from 'veloqrs';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { removeSetting, setSetting } from '@/shared/storage';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

const mockProfile: { data: { garminSyncsActivities?: boolean } | null } = { data: null };
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => mockProfile }));

const mockSettings = new Map<string, string>();
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
  setSetting: jest.fn(async (key: string, value: string) => {
    mockSettings.set(key, value);
  }),
  removeSetting: jest.fn(async (key: string) => {
    mockSettings.delete(key);
  }),
}));

const mockKeychain = new Map<string, string>();
jest.mock('@/shared/app/credentialKeychain', () => ({
  ...jest.requireActual('@/shared/app/credentialKeychain'),
  secureStoreIo: {
    read: async (key: string) => mockKeychain.get(key) ?? null,
    write: jest.fn(async (key: string, value: string) => {
      mockKeychain.set(key, value);
    }),
    remove: jest.fn(async (key: string) => {
      mockKeychain.delete(key);
    }),
  },
}));

jest.mock('@/shared/native/garminKey', () => ({
  connectGarmin: jest.fn(),
  garminAccount: jest.fn(async () => undefined),
  holdGarminKey: jest.fn(),
  clearGarminKey: jest.fn(),
}));

const mockUpgrade = jest.fn(async () => ({ granted: true, error: null }));
jest.mock('@/features/recording', () => ({
  usePermissionUpgrade: () => ({ upgradePermissions: mockUpgrade }),
  useUploadPermissionStore: jest.requireActual('@/features/recording/stores/UploadPermissionStore')
    .useUploadPermissionStore,
  useWriteAccessMissing: jest.requireActual('@/features/recording/hooks/useWriteAccessMissing')
    .useWriteAccessMissing,
}));

const fetchSpy = jest.spyOn(global, 'fetch');
const alertSpy = jest.spyOn(Alert, 'alert');

/** The button of the dialog raised last, by its style. */
function lastDialogButton(style: 'cancel' | 'destructive'): AlertButton {
  const buttons = alertSpy.mock.calls.at(-1)?.[2] ?? [];
  const button = buttons.find((candidate) => candidate.style === style);
  if (!button) throw new Error(`the last dialog has no ${style} button`);
  return button;
}

/** Presses Disconnect and answers its dialog with the confirm, as the athlete does. */
function disconnectAndConfirm(screen: Awaited<ReturnType<typeof connectedScreen>>) {
  fireEvent.press(screen.getByTestId('garmin-disconnect'));
  act(() => lastDialogButton('destructive').onPress?.());
}

async function connectedScreen(syncsActivities: boolean | undefined) {
  mockProfile.data =
    syncsActivities === undefined ? {} : { garminSyncsActivities: syncsActivities };
  mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
  const screen = await render(<GarminConnector />);
  await waitFor(() => expect(screen.getByTestId('garmin-more-options')).toBeTruthy());
  fireEvent.press(screen.getByTestId('garmin-more-options'));
  return screen;
}

describe('the Garmin connector duplicate warning', () => {
  beforeEach(() => {
    mockKeychain.clear();
    mockSettings.clear();
    jest.clearAllMocks();
    useAuthStore.setState({ authMethod: 'oauth' });
    useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: true });
  });

  it('warns and links to the connections page when uploading while the import is on, writing nothing', async () => {
    const screen = await connectedScreen(true);
    fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
    await waitFor(() => expect(screen.getByTestId('garmin-duplicate-warning')).toBeTruthy());
    expect(screen.getByTestId('garmin-open-connections')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the duplicate warning with the upload switch on, without opening More options', async () => {
    mockProfile.data = { garminSyncsActivities: true };
    mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
    mockSettings.set('veloq-garmin-upload', 'true');
    const screen = await render(<GarminConnector />);
    await waitFor(() => expect(screen.getByTestId('garmin-duplicate-warning')).toBeTruthy());
    expect(screen.getByTestId('garmin-open-connections')).toBeTruthy();
    expect(screen.getByTestId('garmin-more-options')).toBeTruthy();
    expect(screen.queryByTestId('garmin-upload-switch')).toBeNull();
  });

  it('asks before disconnecting and removes nothing until the dialog is confirmed', async () => {
    const screen = await connectedScreen(true);
    fireEvent.press(screen.getByTestId('garmin-disconnect'));
    expect(alertSpy).toHaveBeenCalledWith(
      'garmin.disconnectConfirmTitle',
      'garmin.disconnectConfirmMessage',
      expect.any(Array),
      expect.anything()
    );
    expect(engineKey.clearGarminKey).not.toHaveBeenCalled();
    expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(true);
    act(() => lastDialogButton('destructive').onPress?.());
    await waitFor(() => expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(false));
    expect(engineKey.clearGarminKey).toHaveBeenCalledTimes(1);
  });

  it('stays connected, with the key kept, when the disconnect dialog is cancelled', async () => {
    const screen = await connectedScreen(true);
    fireEvent.press(screen.getByTestId('garmin-disconnect'));
    act(() => lastDialogButton('cancel').onPress?.());
    expect(screen.getByTestId('garmin-disconnect')).toBeTruthy();
    expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(true);
    expect(engineKey.clearGarminKey).not.toHaveBeenCalled();
  });

  vaultIt('shows neither while uploading is off, with the import on', async () => {
    const screen = await connectedScreen(true);
    expect(screen.queryByTestId('garmin-duplicate-warning')).toBeNull();
    expect(screen.queryByTestId('garmin-open-connections')).toBeNull();
  });

  vaultIt('shows neither when the import is off', async () => {
    const screen = await connectedScreen(false);
    fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
    await waitFor(() => expect(mockSettings.get('veloq-garmin-upload')).toBe('true'));
    expect(screen.queryByTestId('garmin-duplicate-warning')).toBeNull();
    expect(screen.queryByTestId('garmin-open-connections')).toBeNull();
  });

  it('clears the keychain entry and the engine key on disconnect', async () => {
    const screen = await connectedScreen(true);
    disconnectAndConfirm(screen);
    await waitFor(() => expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(false));
    expect(engineKey.clearGarminKey).toHaveBeenCalledTimes(1);
  });

  it('shows Connect again when a disconnect step fails after the key is gone, and nothing escapes unhandled', async () => {
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    const screen = await connectedScreen(true);
    (removeSetting as jest.Mock).mockRejectedValueOnce(new Error('invented storage failure'));
    disconnectAndConfirm(screen);
    await waitFor(() => expect(screen.getByTestId('garmin-get-key')).toBeTruthy());
    expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
    expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('shows the connected state still held when the key could not be removed', async () => {
    const screen = await connectedScreen(true);
    (secureStoreIo.remove as jest.Mock)
      .mockRejectedValueOnce(new Error('invented keychain failure'))
      .mockRejectedValueOnce(new Error('invented keychain failure'));
    disconnectAndConfirm(screen);
    await waitFor(() => expect(engineKey.clearGarminKey).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('garmin-disconnect')).toBeTruthy());
    expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(true);
  });

  vaultIt('shows the stored feed choice again when saving the switch fails', async () => {
    const screen = await connectedScreen(true);
    (setSetting as jest.Mock).mockRejectedValueOnce(new Error('invented storage failure'));
    fireEvent(screen.getByTestId('garmin-feed-switch'), 'valueChange', false);
    await waitFor(() =>
      expect(screen.getByTestId('garmin-feed-switch').props.accessibilityState.checked).toBe(true)
    );
    expect(mockSettings.has('veloq-garmin-feed')).toBe(false);
  });
});

/** The library lists its Garmin source as connected, as a restore of a record that carried it does. */
function restoredGarminSource() {
  jest.mocked(settings.getLibrarySources).mockReturnValue([
    {
      kind: FfiSourceKind.Garmin,
      scheme: FfiSourceScheme.PersonalKey,
      enabled: true,
      addedAt: 1_765_000_000,
    },
  ]);
}

describe('the Garmin connector after a restore', () => {
  beforeEach(() => {
    mockKeychain.clear();
    mockSettings.clear();
    jest.clearAllMocks();
    jest.mocked(settings.getLibrarySources).mockReturnValue(undefined);
  });

  it('asks for the key again when the connector was on and the device holds no key', async () => {
    restoredGarminSource();
    const screen = await render(<GarminConnector />);
    await waitFor(() => expect(screen.getByTestId('garmin-key-needed')).toBeTruthy());
    expect(screen.getByTestId('garmin-key-input')).toBeTruthy();
    expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
  });

  vaultIt('shows no request once a key is kept', async () => {
    restoredGarminSource();
    mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
    const screen = await render(<GarminConnector />);
    await waitFor(() => expect(screen.getByTestId('garmin-disconnect')).toBeTruthy());
    expect(screen.queryByTestId('garmin-key-needed')).toBeNull();
  });
});

describe('the Garmin connector upload switch', () => {
  beforeEach(() => {
    mockKeychain.clear();
    mockSettings.clear();
    jest.clearAllMocks();
    mockUpgrade.mockResolvedValue({ granted: true, error: null });
  });

  vaultIt('turns on at once for an API-key athlete, which carries every permission', async () => {
    useAuthStore.setState({ authMethod: 'apiKey' });
    useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
    const screen = await connectedScreen(false);
    fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
    await waitFor(() => expect(mockSettings.get('veloq-garmin-upload')).toBe('true'));
    expect(mockUpgrade).not.toHaveBeenCalled();
  });

  it('runs the upgrade for an OAuth athlete without the grant and saves once it is granted', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
    const screen = await connectedScreen(false);
    fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
    await waitFor(() => expect(mockSettings.get('veloq-garmin-upload')).toBe('true'));
    expect(mockUpgrade).toHaveBeenCalledTimes(1);
  });

  vaultIt('shows the upload switch off again when saving it fails', async () => {
    useAuthStore.setState({ authMethod: 'apiKey' });
    useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
    const screen = await connectedScreen(false);
    (setSetting as jest.Mock).mockRejectedValueOnce(new Error('invented storage failure'));
    fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
    await waitFor(() => expect(setSetting).toHaveBeenCalledWith('veloq-garmin-upload', 'true'));
    await waitFor(() =>
      expect(screen.getByTestId('garmin-upload-switch').props.accessibilityState.checked).toBe(
        false
      )
    );
  });

  it('leaves the switch off and saves nothing when the OAuth upgrade is refused', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
    mockUpgrade.mockResolvedValue({ granted: false, error: null });
    const screen = await connectedScreen(false);
    fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
    await waitFor(() => expect(mockUpgrade).toHaveBeenCalledTimes(1));
    expect(mockSettings.has('veloq-garmin-upload')).toBe(false);
  });

  vaultIt(
    'turns on without the upgrade for an OAuth athlete who already holds the grant',
    async () => {
      useAuthStore.setState({ authMethod: 'oauth' });
      useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: true });
      const screen = await connectedScreen(false);
      fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
      await waitFor(() => expect(mockSettings.get('veloq-garmin-upload')).toBe('true'));
      expect(mockUpgrade).not.toHaveBeenCalled();
    }
  );
});

describe('the Garmin connector automatic swap switch', () => {
  beforeEach(() => {
    mockKeychain.clear();
    mockSettings.clear();
    jest.clearAllMocks();
    useAuthStore.setState({ authMethod: 'apiKey' });
    useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
    useDebugStore.setState({
      experimentalFeatures: { garminUpdate: true },
    });
  });

  afterEach(() => {
    useDebugStore.setState({
      experimentalFeatures: {},
    });
  });

  vaultIt('is absent while the experimental switch is off', async () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    const screen = await connectedScreen(false);
    expect(screen.queryByTestId('garmin-auto-swap-switch')).toBeNull();
    expect(screen.getByTestId('garmin-upload-switch')).toBeTruthy();
  });

  vaultIt('is absent when the Garmin entry is off under the experimental switch', async () => {
    useDebugStore.setState({ experimentalFeatures: { garminUpdate: false } });
    const screen = await connectedScreen(false);
    expect(screen.queryByTestId('garmin-auto-swap-switch')).toBeNull();
  });

  vaultIt('is off and labelled Experimental until the athlete turns it on', async () => {
    const screen = await connectedScreen(false);
    expect(screen.getByTestId('garmin-auto-swap-experimental')).toBeTruthy();
    expect(screen.getByTestId('garmin-auto-swap-switch').props.accessibilityState.checked).toBe(
      false
    );
    expect(mockSettings.has('veloq-garmin-auto-swap')).toBe(false);
  });

  vaultIt('stores the moment it was turned on, and false when turned off', async () => {
    const screen = await connectedScreen(false);
    const before = Date.now();
    fireEvent(screen.getByTestId('garmin-auto-swap-switch'), 'valueChange', true);
    await waitFor(() => expect(mockSettings.has('veloq-garmin-auto-swap')).toBe(true));
    const stored = Date.parse(mockSettings.get('veloq-garmin-auto-swap') ?? '');
    expect(stored).toBeGreaterThanOrEqual(before);
    fireEvent(screen.getByTestId('garmin-auto-swap-switch'), 'valueChange', false);
    await waitFor(() => expect(mockSettings.get('veloq-garmin-auto-swap')).toBe('false'));
  });

  vaultIt(
    'shows why the engine switched it off, and clears that reason when it is turned on again',
    async () => {
      mockSettings.set('veloq-garmin-auto-swap', 'false');
      mockSettings.set('veloq-garmin-auto-swap-stopped', 'intervals.icu holds a different file');
      const screen = await connectedScreen(false);
      expect(screen.getByTestId('garmin-auto-swap-stopped')).toBeTruthy();
      fireEvent(screen.getByTestId('garmin-auto-swap-switch'), 'valueChange', true);
      await waitFor(() => expect(screen.queryByTestId('garmin-auto-swap-stopped')).toBeNull());
      expect(mockSettings.has('veloq-garmin-auto-swap-stopped')).toBe(false);
    }
  );

  vaultIt('shows the switch off again when saving it fails', async () => {
    const screen = await connectedScreen(false);
    (setSetting as jest.Mock).mockRejectedValueOnce(new Error('invented storage failure'));
    fireEvent(screen.getByTestId('garmin-auto-swap-switch'), 'valueChange', true);
    await waitFor(() =>
      expect(setSetting).toHaveBeenCalledWith('veloq-garmin-auto-swap', expect.any(String))
    );
    await waitFor(() =>
      expect(screen.getByTestId('garmin-auto-swap-switch').props.accessibilityState.checked).toBe(
        false
      )
    );
  });

  it('asks for write access first and stays off when it is refused', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    mockUpgrade.mockResolvedValue({ granted: false, error: null });
    const screen = await connectedScreen(false);
    fireEvent(screen.getByTestId('garmin-auto-swap-switch'), 'valueChange', true);
    await waitFor(() => expect(mockUpgrade).toHaveBeenCalledTimes(1));
    expect(mockSettings.has('veloq-garmin-auto-swap')).toBe(false);
  });

  it('shows the automatic swap stopped notice without opening More options', async () => {
    mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
    mockSettings.set('veloq-garmin-auto-swap', 'false');
    mockSettings.set('veloq-garmin-auto-swap-stopped', 'intervals.icu holds a different file');
    const screen = await render(<GarminConnector />);
    await waitFor(() => expect(screen.getByTestId('garmin-auto-swap-stopped')).toBeTruthy());
    expect(screen.queryByTestId('garmin-auto-swap-switch')).toBeNull();
  });

  it('is forgotten with the rest of the connector on disconnect', async () => {
    mockSettings.set('veloq-garmin-auto-swap', '2026-10-26T09:00:00.000Z');
    mockSettings.set('veloq-garmin-auto-swap-stopped', 'why');
    const screen = await connectedScreen(false);
    disconnectAndConfirm(screen);
    await waitFor(() => expect(mockSettings.has('veloq-garmin-auto-swap')).toBe(false));
    expect(mockSettings.has('veloq-garmin-auto-swap-stopped')).toBe(false);
  });
});

describe('the Garmin connector account line after a paste', () => {
  beforeEach(() => {
    mockKeychain.clear();
    mockSettings.clear();
    jest.clearAllMocks();
    (engineKey.connectGarmin as jest.Mock).mockResolvedValue(GarminKeyStatus.Connected);
  });

  async function pasteAndConnect(account: unknown) {
    (engineKey.garminAccount as jest.Mock).mockResolvedValueOnce(account);
    const screen = await render(<GarminConnector />);
    fireEvent.changeText(screen.getByTestId('garmin-key-input'), 'invented-key');
    fireEvent.press(screen.getByTestId('garmin-connect'));
    await waitFor(() => expect(screen.getByTestId('garmin-disconnect')).toBeTruthy());
    return screen;
  }

  vaultIt(
    'names the account and never renders a match count or a wrong-account warning',
    async () => {
      const screen = await pasteAndConnect({ displayName: 'Invented Athlete' });
      expect(screen.getByText('garmin.statusConnectedAs')).toBeTruthy();
      expect(screen.queryByText('garmin.statusMatched')).toBeNull();
      expect(screen.queryByText('garmin.statusMatchedOf')).toBeNull();
      expect(screen.queryByTestId('garmin-account-warning')).toBeNull();
    }
  );

  vaultIt('shows the plain connected line when the engine gives no account', async () => {
    const screen = await pasteAndConnect(undefined);
    expect(screen.getByText('garmin.statusConnected')).toBeTruthy();
  });

  vaultIt(
    'says the key cannot read the activities, and keeps nothing, when Garmin refuses them',
    async () => {
      (engineKey.connectGarmin as jest.Mock).mockResolvedValue(GarminKeyStatus.NoActivityAccess);
      const screen = await render(<GarminConnector />);
      fireEvent.changeText(screen.getByTestId('garmin-key-input'), 'invented-key');
      fireEvent.press(screen.getByTestId('garmin-connect'));
      await waitFor(() => expect(screen.getByText('garmin.statusNoActivityAccess')).toBeTruthy());
      expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
      expect(mockKeychain.size).toBe(0);
    }
  );

  it('says the key was not kept and clears the engine copy when the keychain write fails after Garmin accepted it', async () => {
    (secureStoreIo.write as jest.Mock).mockRejectedValueOnce(
      new Error('invented keychain failure')
    );
    const screen = await render(<GarminConnector />);
    fireEvent.changeText(screen.getByTestId('garmin-key-input'), 'invented-key');
    fireEvent.press(screen.getByTestId('garmin-connect'));
    await waitFor(() => expect(screen.getByText('garmin.statusSaveFailed')).toBeTruthy());
    expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
    expect(screen.getByTestId('garmin-key-input')).toBeTruthy();
    expect(mockKeychain.size).toBe(0);
    expect(engineKey.clearGarminKey).toHaveBeenCalledTimes(1);
  });
});
