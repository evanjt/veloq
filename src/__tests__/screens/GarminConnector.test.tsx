import React from 'react';
import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { GarminConnector } from '@/features/settings/components/GarminConnector';
import { useAuthStore } from '@/shared/app/AuthStore';
import {
  GARMIN_KEY_STORAGE_KEY,
  secureStoreIo,
  CREDENTIAL_KEYCHAIN_OPTIONS,
  type CredentialKeychainIo,
} from '@/shared/app/credentialKeychain';
import * as engineKey from '@/shared/native/garminKey';
import {
  FfiSourceKind,
  FfiSourceRun,
  FfiSourceState,
  FfiSourceScheme,
  GarminKeyStatus,
  settings,
  type GarminAccount,
} from 'veloqrs';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { removeSetting, setSetting } from '@/shared/storage';
import {
  GARMIN_KEY_STORAGE_KEY as GARMIN_KEY_STORAGE_KEYGarminConnector,
  connectGarminKey,
  disconnectGarmin,
  garminConnectorState,
  garminDuplicateWarning,
  readGarminAccount,
  readGarminConnectorState,
  restoreGarminKey,
  GARMIN_FORUM_THREAD,
} from '../../features/settings/lib/garmin/garminConnector';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { openExternal } from '@/shared/app/openExternal';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub'),
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app/useAthlete', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/useAthlete', [
    () => ({ useAthlete: () => mockProfile }),
    () => jest.requireActual('@/shared/app/useAthlete'),
    () => ({ useAthlete: () => ({ data: null }) }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
      setSetting: jest.fn(async (key: string, value: string) => {
        mockSettings.set(key, value);
      }),
      removeSetting: jest.fn(async (key: string) => {
        mockSettings.delete(key);
      }),
    }),
    () => ({
      ...jest.requireActual('@/shared/storage'),
      setSetting: (...args: unknown[]) => mockSetSetting(...args),
    }),
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
      removeSetting: jest.fn().mockResolvedValue(undefined),
    }),
  ])
);

jest.mock('@/shared/app/credentialKeychain', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/credentialKeychain', [
    () => ({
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
    }),
    () => jest.requireActual('@/shared/app/credentialKeychain'),
  ])
);

jest.mock('@/shared/native/garminKey', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/garminKey', [
    () => ({
      connectGarmin: jest.fn(),
      garminAccount: jest.fn(async () => undefined),
      holdGarminKey: jest.fn(),
      clearGarminKey: jest.fn(),
    }),
    () => jest.requireActual('@/shared/native/garminKey'),
  ])
);

jest.mock('@/features/recording', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording', [
    () => ({
      usePermissionUpgrade: () => ({ upgradePermissions: mockUpgrade, ...mockPermission }),
      useSwitchToApiKey: () => ({
        switchToApiKey: mockSwitchToApiKey,
        error: mockSwitchError.error,
      }),
      UseApiKeyButton: jest.requireActual('@/features/recording/components/UseApiKeyButton')
        .UseApiKeyButton,
      useUploadPermissionStore: jest.requireActual(
        '@/features/recording/stores/UploadPermissionStore'
      ).useUploadPermissionStore,
      useWriteAccessMissing: jest.requireActual('@/features/recording/hooks/useWriteAccessMissing')
        .useWriteAccessMissing,
    }),
    () => jest.requireActual('@/features/recording'),
    () => ({
      usePermissionUpgrade: () => ({ upgradePermissions: jest.fn() }),
      useSwitchToApiKey: () => ({ switchToApiKey: jest.fn(), error: null }),
      useWriteAccessMissing: () => false,
    }),
  ])
);

jest.mock('@/shared/app/openExternal', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/openExternal',
    [() => jest.requireActual('@/shared/app/openExternal'), () => ({ openExternal: jest.fn() })],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app',
    [() => jest.requireActual('@/shared/app'), () => ({ useTheme: () => ({ isDark: false }) })],
    1
  )
);

jest.mock('@/features/settings/lib/garmin/garminConnector', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/lib/garmin/garminConnector',
    [
      () => jest.requireActual('@/features/settings/lib/garmin/garminConnector'),
      () => ({
        ...jest.requireActual('@/features/settings/lib/garmin/garminConnector'),
        readGarminConnectorState: jest.fn().mockResolvedValue('off'),
        readGarminAccount: jest.fn().mockResolvedValue(undefined),
        connectGarminKey: jest.fn().mockResolvedValue(0),
      }),
    ],
    1
  )
);

const mockProfile: { data: { garminSyncsActivities?: boolean } | null } = { data: null };

const mockSettings = new Map<string, string>();

const mockKeychain = new Map<string, string>();

const mockUpgrade = jest.fn(async (): Promise<{ granted: boolean; error: string | null }> => ({
  granted: true,
  error: null,
}));

/** What the permission upgrade hook holds after a failed attempt. */
const mockPermission: { error: string | null; offersApiKey: boolean } = {
  error: null,
  offersApiKey: false,
};

const mockSwitchToApiKey = jest.fn(async () => {});

const mockSwitchError: { error: string | null } = { error: null };

function clearPermissionFailure() {
  mockPermission.error = null;
  mockPermission.offersApiKey = false;
  mockSwitchError.error = null;
}

const fetchSpy = jest.spyOn(global, 'fetch');

const alertSpy = jest.spyOn(Alert, 'alert');

function lastDialogButton(style: 'cancel' | 'destructive'): AlertButton {
  const buttons = alertSpy.mock.calls.at(-1)?.[2] ?? [];
  const button = buttons.find((candidate) => candidate.style === style);
  if (!button) throw new Error(`the last dialog has no ${style} button`);
  return button;
}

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

/** Opens the key sheet from the connector and pastes the key into it. */
async function pasteInSheet(screen: ReturnType<typeof render>, key: string) {
  fireEvent.press(screen.getByTestId('garmin-add-key'));
  fireEvent.changeText(await screen.findByTestId('garmin-sheet-input'), key);
  fireEvent.press(screen.getByTestId('garmin-sheet-connect'));
}

function restoredGarminSource({ besideIntervals = true } = {}) {
  const entry = (kind: FfiSourceKind, scheme: FfiSourceScheme) => ({
    kind,
    scheme,
    enabled: true,
    state: FfiSourceState.Connected,
    addedAt: 1_765_000_000,
    needsAccess: false,
    run: FfiSourceRun.Idle.new(),
  });
  const garmin = entry(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey);
  jest
    .mocked(settings.getLibrarySources)
    .mockReturnValue(
      besideIntervals ? [entry(FfiSourceKind.Intervals, FfiSourceScheme.Oauth), garmin] : [garmin]
    );
}

function keychain(initial: Record<string, string> = {}) {
  const held = new Map(Object.entries(initial));
  const io: CredentialKeychainIo = {
    read: jest.fn(async (key) => held.get(key) ?? null),
    write: jest.fn(async (key, value) => {
      held.set(key, value);
    }),
    remove: jest.fn(async (key) => {
      held.delete(key);
    }),
  };
  return { io, held };
}

function engine(status: GarminKeyStatus, account?: GarminAccount) {
  return {
    connectGarmin: jest.fn(async () => status),
    garminAccount: jest.fn(async () => account),
    holdGarminKey: jest.fn(),
    clearGarminKey: jest.fn(),
  };
}

const mockSetSetting = jest.fn();

const storeRemoveSource = useAuthStore.getState().removeSource;

/** The store's removeSource, replaced by a mock that runs the real one unless given another. */
function mockRemoveSource(implementation: typeof storeRemoveSource = storeRemoveSource) {
  const mock = jest.fn(implementation);
  useAuthStore.setState({ removeSource: mock });
  return mock;
}

afterEach(() => {
  useAuthStore.setState({ removeSource: storeRemoveSource });
  jest.mocked(settings.getLibrarySources).mockReturnValue(undefined);
});

afterAll(settleVariants);

describe('GarminConnector', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/app/credentialKeychain', 0);
    useVariant('@/shared/native/garminKey', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/shared/app/openExternal', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/settings/lib/garmin/garminConnector', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('GarminConnector', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/credentialKeychain', 0);
      useVariant('@/shared/native/garminKey', 0);
      useVariant('@/features/recording', 0);
    });

    /**
     * Scenario: the athlete has connected a Garmin key. intervals.icu may import
     * Garmin activities itself, and uploading originals from Veloq would then
     * duplicate them.
     *
     * Expected behaviour: the duplicate warning and the intervals.icu connections
     * link show only when the upload switch is on while intervals.icu's import is
     * on, and Veloq makes no write to intervals.icu's settings either way.
     */

    /** The button of the dialog raised last, by its style. */

    /** Presses Disconnect and answers its dialog with the confirm, as the athlete does. */

    describe('the Garmin connector duplicate warning', () => {
      beforeEach(() => {
        mockKeychain.clear();
        mockSettings.clear();
        jest.clearAllMocks();
        useAuthStore.setState({ authMethod: 'oauth' });
        useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: true });
        useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
      });

      afterEach(() => {
        useDebugStore.setState({ experimentalFeatures: {} });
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
        restoredGarminSource();
        const screen = await connectedScreen(true);
        fireEvent.press(screen.getByTestId('garmin-disconnect'));
        expect(alertSpy).toHaveBeenCalledWith(
          'sources.removeTitle',
          'sources.removeMessage\n\ngarmin.removeKey',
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
        restoredGarminSource();
        const screen = await connectedScreen(true);
        disconnectAndConfirm(screen);
        await waitFor(() => expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(false));
        expect(engineKey.clearGarminKey).toHaveBeenCalledTimes(1);
      });

      it('shows Connect again when a disconnect step fails after the key is gone, and nothing escapes unhandled', async () => {
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        restoredGarminSource();
        const screen = await connectedScreen(true);
        (removeSetting as jest.Mock).mockRejectedValueOnce(new Error('invented storage failure'));
        disconnectAndConfirm(screen);
        await waitFor(() => expect(screen.getByTestId('garmin-add-key')).toBeTruthy());
        expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
        expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 0));
        process.off('unhandledRejection', unhandled);
        expect(unhandled).not.toHaveBeenCalled();
      });

      it('shows the connected state still held when the key could not be removed', async () => {
        restoredGarminSource();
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
          expect(screen.getByTestId('garmin-feed-switch').props.accessibilityState.checked).toBe(
            true
          )
        );
        expect(mockSettings.has('veloq-garmin-feed')).toBe(false);
      });
    });

    /** The library lists its Garmin source as connected, as a restore of a record that carried it does. */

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
        expect(screen.getByTestId('garmin-add-key')).toBeTruthy();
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

    describe('the Garmin connector disconnect', () => {
      beforeEach(() => {
        mockKeychain.clear();
        mockSettings.clear();
        jest.clearAllMocks();
      });

      afterEach(() => {
        useAuthStore.setState({ authMethod: null, athleteId: null });
      });

      it('offers Disconnect in a Garmin session, which removes Garmin through the store', async () => {
        useAuthStore.setState({ authMethod: 'garmin', athleteId: 'garmin:8841' });
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        const removeSource = mockRemoveSource(async () => {});
        const screen = render(<GarminConnector />);
        await waitFor(() => expect(screen.getByTestId('garmin-disconnect')).toBeTruthy());
        disconnectAndConfirm(screen);
        await waitFor(() => expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Garmin));
      });

      it('removes Garmin through the store on Disconnect in an intervals.icu session too', async () => {
        useAuthStore.setState({ authMethod: 'apiKey', athleteId: 'i77' });
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        restoredGarminSource();
        const removeSource = mockRemoveSource();
        const screen = render(<GarminConnector />);
        await waitFor(() => expect(screen.getByTestId('garmin-disconnect')).toBeTruthy());
        disconnectAndConfirm(screen);
        await waitFor(() => expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Garmin));
        expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Garmin);
      });

      vaultIt('reloads what the device holds when the store removal throws', async () => {
        useAuthStore.setState({ authMethod: 'garmin', athleteId: 'garmin:8841' });
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        mockRemoveSource(async () => {
          mockKeychain.delete(GARMIN_KEY_STORAGE_KEY);
          throw new Error('invented store failure');
        });
        const screen = render(<GarminConnector />);
        await waitFor(() => expect(screen.getByTestId('garmin-disconnect')).toBeTruthy());
        disconnectAndConfirm(screen);
        await waitFor(() => expect(screen.getByTestId('garmin-add-key')).toBeTruthy());
        expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
      });
    });

    describe('the Garmin connector upload switch', () => {
      beforeEach(() => {
        mockKeychain.clear();
        mockSettings.clear();
        jest.clearAllMocks();
        clearPermissionFailure();
        mockUpgrade.mockResolvedValue({ granted: true, error: null });
        useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
      });

      afterEach(() => {
        useDebugStore.setState({ experimentalFeatures: {} });
      });

      it('is absent while the experimental switch is off, since uploading originals writes to intervals.icu', async () => {
        useDebugStore.setState({ experimentalFeatures: {} });
        useAuthStore.setState({ authMethod: 'apiKey' });
        const screen = await connectedScreen(false);
        expect(screen.queryByTestId('garmin-upload-switch')).toBeNull();
      });

      vaultIt(
        'turns on at once for an API-key athlete, which carries every permission',
        async () => {
          useAuthStore.setState({ authMethod: 'apiKey' });
          useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
          const screen = await connectedScreen(false);
          fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
          await waitFor(() => expect(mockSettings.get('veloq-garmin-upload')).toBe('true'));
          expect(mockUpgrade).not.toHaveBeenCalled();
        }
      );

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

      it('shows why the upgrade failed and offers the API key route beside the upload switch', async () => {
        useAuthStore.setState({ authMethod: 'oauth' });
        useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
        mockUpgrade.mockResolvedValue({ granted: false, error: 'invented upgrade failure' });
        mockPermission.error = 'invented upgrade failure';
        mockPermission.offersApiKey = true;
        const screen = await connectedScreen(false);
        fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
        await waitFor(() => expect(mockUpgrade).toHaveBeenCalledTimes(1));
        expect(screen.getByTestId('garmin-upload-switch').props.accessibilityState.checked).toBe(
          false
        );
        expect(screen.getByText('invented upgrade failure')).toBeTruthy();
        fireEvent.press(screen.getByTestId('garmin-use-api-key'));
        await waitFor(() => expect(mockSwitchToApiKey).toHaveBeenCalledTimes(1));
      });

      it('shows the upgrade failure without the API key route when the sign-in service is reachable', async () => {
        useAuthStore.setState({ authMethod: 'oauth' });
        useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
        mockUpgrade.mockResolvedValue({ granted: false, error: 'invented write scope failure' });
        mockPermission.error = 'invented write scope failure';
        mockPermission.offersApiKey = false;
        const screen = await connectedScreen(false);
        expect(screen.getByText('invented write scope failure')).toBeTruthy();
        expect(screen.queryByTestId('garmin-use-api-key')).toBeNull();
      });

      it('shows a failed sign-out in the same line in place of the upgrade failure', async () => {
        useAuthStore.setState({ authMethod: 'oauth' });
        useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
        mockPermission.error = 'invented upgrade failure';
        mockPermission.offersApiKey = true;
        mockSwitchError.error = 'invented sign-out failure';
        const screen = await connectedScreen(false);
        expect(screen.getByText('invented sign-out failure')).toBeTruthy();
        expect(screen.queryByText('invented upgrade failure')).toBeNull();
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
        clearPermissionFailure();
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
        expect(screen.queryByTestId('garmin-upload-switch')).toBeNull();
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
          mockSettings.set('veloq-garmin-auto-swap-stopped', 'mismatch');
          const screen = await connectedScreen(false);
          expect(screen.getByTestId('garmin-auto-swap-stopped')).toBeTruthy();
          fireEvent(screen.getByTestId('garmin-auto-swap-switch'), 'valueChange', true);
          await waitFor(() => expect(screen.queryByTestId('garmin-auto-swap-stopped')).toBeNull());
          expect(mockSettings.has('veloq-garmin-auto-swap-stopped')).toBe(false);
        }
      );

      vaultIt('words the stopped reason as the line for its outcome, in every locale', async () => {
        mockSettings.set('veloq-garmin-auto-swap', 'false');
        mockSettings.set('veloq-garmin-auto-swap-stopped', 'mismatch');
        const screen = await connectedScreen(false);
        expect(screen.getByText('activity.garminSwap.mismatch')).toBeTruthy();
      });

      vaultIt(
        'words a stopped row that holds the engine English as the failed line, never the raw text',
        async () => {
          const english = 'intervals.icu holds a different file than the one sent';
          mockSettings.set('veloq-garmin-auto-swap', 'false');
          mockSettings.set('veloq-garmin-auto-swap-stopped', english);
          const screen = await connectedScreen(false);
          expect(screen.getByText('activity.garminSwap.failed')).toBeTruthy();
          expect(screen.queryByText(english)).toBeNull();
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
          expect(
            screen.getByTestId('garmin-auto-swap-switch').props.accessibilityState.checked
          ).toBe(false)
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

      it('shows why the upgrade failed and offers the API key route beside the automatic swap switch', async () => {
        useAuthStore.setState({ authMethod: 'oauth' });
        mockUpgrade.mockResolvedValue({ granted: false, error: 'invented upgrade failure' });
        mockPermission.error = 'invented upgrade failure';
        mockPermission.offersApiKey = true;
        const screen = await connectedScreen(false);
        fireEvent(screen.getByTestId('garmin-auto-swap-switch'), 'valueChange', true);
        await waitFor(() => expect(mockUpgrade).toHaveBeenCalledTimes(1));
        expect(mockSettings.has('veloq-garmin-auto-swap')).toBe(false);
        expect(screen.getByText('invented upgrade failure')).toBeTruthy();
        fireEvent.press(screen.getByTestId('garmin-use-api-key'));
        await waitFor(() => expect(mockSwitchToApiKey).toHaveBeenCalledTimes(1));
      });

      it('shows the automatic swap stopped notice without opening More options', async () => {
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        mockSettings.set('veloq-garmin-auto-swap', 'false');
        mockSettings.set('veloq-garmin-auto-swap-stopped', 'mismatch');
        const screen = await render(<GarminConnector />);
        await waitFor(() => expect(screen.getByTestId('garmin-auto-swap-stopped')).toBeTruthy());
        expect(screen.queryByTestId('garmin-auto-swap-switch')).toBeNull();
      });

      it('is forgotten with the rest of the connector on disconnect', async () => {
        mockSettings.set('veloq-garmin-auto-swap', '2026-10-26T09:00:00.000Z');
        mockSettings.set('veloq-garmin-auto-swap-stopped', 'why');
        restoredGarminSource();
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
        await pasteInSheet(screen, 'invented-key');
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
          (engineKey.connectGarmin as jest.Mock).mockResolvedValue(
            GarminKeyStatus.NoActivityAccess
          );
          const screen = await render(<GarminConnector />);
          await pasteInSheet(screen, 'invented-key');
          await waitFor(() =>
            expect(screen.getByText('garmin.statusNoActivityAccess')).toBeTruthy()
          );
          expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
          expect(mockKeychain.size).toBe(0);
        }
      );

      it('says the key was not kept and clears the engine copy when the keychain write fails after Garmin accepted it', async () => {
        (secureStoreIo.write as jest.Mock).mockRejectedValueOnce(
          new Error('invented keychain failure')
        );
        const screen = await render(<GarminConnector />);
        await pasteInSheet(screen, 'invented-key');
        await waitFor(() => expect(screen.getByText('garmin.statusSaveFailed')).toBeTruthy());
        expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
        expect(screen.getByTestId('garmin-sheet-input')).toBeTruthy();
        expect(mockKeychain.size).toBe(0);
        expect(engineKey.clearGarminKey).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('the Garmin key sheet in the connector', () => {
    beforeEach(() => {
      mockKeychain.clear();
      mockSettings.clear();
      jest.clearAllMocks();
      (engineKey.connectGarmin as jest.Mock).mockResolvedValue(GarminKeyStatus.Connected);
    });

    it('opens the key sheet from Add your Garmin key, and the connector holds no key field', async () => {
      const screen = await render(<GarminConnector />);
      await waitFor(() => expect(screen.getByTestId('garmin-add-key')).toBeTruthy());
      expect(screen.queryByTestId('garmin-key-sheet')).toBeNull();
      expect(screen.queryByTestId('garmin-key-input')).toBeNull();

      fireEvent.press(screen.getByTestId('garmin-add-key'));

      const sheet = within(await screen.findByTestId('garmin-key-sheet'));
      expect(sheet.getByTestId('garmin-sheet-input')).toBeTruthy();
    });

    it('titles the sheet for an athlete who already has intervals.icu, not as a Garmin-only start', async () => {
      const screen = await render(<GarminConnector />);
      fireEvent.press(await screen.findByTestId('garmin-add-key'));

      const sheet = within(await screen.findByTestId('garmin-key-sheet'));
      expect(sheet.getByText('login.startGarmin')).toBeTruthy();
      expect(sheet.queryByText('login.useGarminOnly')).toBeNull();
      expect(sheet.queryByText('login.garminOnlyDescription')).toBeNull();
    });

    it('keeps a key Garmin accepts in the sheet, and closes the sheet', async () => {
      const screen = await render(<GarminConnector />);
      await pasteInSheet(screen, 'invented-key');

      await waitFor(() => expect(screen.getByTestId('garmin-disconnect')).toBeTruthy());
      expect(screen.queryByTestId('garmin-key-sheet')).toBeNull();
      expect(mockKeychain.get(GARMIN_KEY_STORAGE_KEY)).toBe('invented-key');
    });

    it('keeps the sheet open with the reason when Garmin refuses the key', async () => {
      (engineKey.connectGarmin as jest.Mock).mockResolvedValue(GarminKeyStatus.Rejected);
      const screen = await render(<GarminConnector />);
      await pasteInSheet(screen, 'invented-key');

      await waitFor(() => expect(screen.getByText('garmin.statusRejected')).toBeTruthy());
      expect(screen.getByTestId('garmin-key-sheet')).toBeTruthy();
      expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
      expect(mockKeychain.size).toBe(0);
    });

    it('forgets the key pasted into the sheet when the sheet is dismissed', async () => {
      const screen = await render(<GarminConnector />);
      fireEvent.press(screen.getByTestId('garmin-add-key'));
      fireEvent.changeText(await screen.findByTestId('garmin-sheet-input'), 'invented-key');
      fireEvent.press(screen.getByTestId('garmin-sheet-dismiss'));
      await waitFor(() => expect(screen.queryByTestId('garmin-key-sheet')).toBeNull());

      fireEvent.press(screen.getByTestId('garmin-add-key'));

      expect((await screen.findByTestId('garmin-sheet-input')).props.value).toBe('');
      expect(mockKeychain.size).toBe(0);
    });
  });

  describe('garminConnector', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/useAthlete', 1);
      useVariant('@/shared/storage', 1);
      useVariant('@/shared/app/credentialKeychain', 1);
      useVariant('@/shared/native/garminKey', 1);
      useVariant('@/features/recording', 1);
    });

    /**
     * Scenario: the athlete pastes a Garmin Personal key. It is a credential, so
     * it lives in the keychain under the shared options and in the engine's
     * memory, and in no store or setting.
     */

    describe('where the key goes', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      it('reaches the keychain alone: no setting and no console line carries it', async () => {
        const secret = 'invented-key-91b2c7';
        const logs = (['log', 'info', 'warn', 'error'] as const).map((m) =>
          jest.spyOn(console, m).mockImplementation(() => {})
        );
        const { io, held } = keychain();
        await connectGarminKey(secret, { io, engine: engine(GarminKeyStatus.Connected) });
        await connectGarminKey(secret, { io, engine: engine(GarminKeyStatus.Rejected) });
        expect([...held.values()]).toEqual([secret]);
        expect(JSON.stringify(mockSetSetting.mock.calls)).not.toContain(secret);
        expect(JSON.stringify(logs.map((l) => l.mock.calls))).not.toContain(secret);
        logs.forEach((l) => l.mockRestore());
      });

      it('is removed with the engine copy on disconnect, whatever the settings do', async () => {
        const { io, held } = keychain({
          [GARMIN_KEY_STORAGE_KEYGarminConnector]: 'invented-key-91b2c7',
        });
        const e = engine(GarminKeyStatus.Connected);
        await disconnectGarmin({ io, engine: e, removeSetting: jest.fn() });
        expect(held.size).toBe(0);
        expect(e.clearGarminKey).toHaveBeenCalledTimes(1);
      });
    });

    describe('connecting a Garmin key', () => {
      it('keeps an accepted key in the keychain under the credential options, trimmed', async () => {
        const { io } = keychain();
        const e = engine(GarminKeyStatus.Connected);
        const result = await connectGarminKey('  abc123 \n', { io, engine: e });
        expect(result).toBe(GarminKeyStatus.Connected);
        expect(e.connectGarmin).toHaveBeenCalledWith('abc123');
        expect(io.write).toHaveBeenCalledWith(
          GARMIN_KEY_STORAGE_KEYGarminConnector,
          'abc123',
          CREDENTIAL_KEYCHAIN_OPTIONS
        );
      });

      it('marks the connector enabled once the key is kept', async () => {
        const { io } = keychain();
        const setEnabled = jest.fn();
        await connectGarminKey('abc', {
          io,
          engine: engine(GarminKeyStatus.Connected),
          setEnabled,
        });
        expect(setEnabled).toHaveBeenCalledWith(true);
      });

      it.each([GarminKeyStatus.Rejected, GarminKeyStatus.Malformed, GarminKeyStatus.Unreachable])(
        'writes nothing when Garmin answers %s',
        async (status) => {
          const { io, held } = keychain();
          const e = engine(status);
          const setEnabled = jest.fn();
          expect(await connectGarminKey('abc', { io, engine: e, setEnabled })).toBe(status);
          expect(io.write).not.toHaveBeenCalled();
          expect(held.size).toBe(0);
          expect(setEnabled).not.toHaveBeenCalled();
        }
      );

      it('clears the engine copy and reports the failure when the keychain write fails after Garmin accepted the key', async () => {
        const { io, held } = keychain();
        io.write = jest.fn(async () => {
          throw new Error('invented keychain failure');
        });
        const e = engine(GarminKeyStatus.Connected);
        const setEnabled = jest.fn();
        await expect(connectGarminKey('abc', { io, engine: e, setEnabled })).rejects.toThrow(
          'invented keychain failure'
        );
        expect(e.clearGarminKey).toHaveBeenCalledTimes(1);
        expect(setEnabled).not.toHaveBeenCalled();
        expect(held.size).toBe(0);
      });

      it('does not ask Garmin about an empty paste', async () => {
        const { io } = keychain();
        const e = engine(GarminKeyStatus.Connected);
        expect(await connectGarminKey('   ', { io, engine: e })).toBe(GarminKeyStatus.Malformed);
        expect(e.connectGarmin).not.toHaveBeenCalled();
        expect(io.write).not.toHaveBeenCalled();
      });
    });

    describe('a disconnect that lands while the key is being written', () => {
      it('leaves no key in the keychain and does not enable the connector', async () => {
        const { io, held } = keychain();
        let finishWrite: () => void = () => {};
        const write = io.write as jest.Mock;
        write.mockImplementationOnce(
          (key: string, value: string) =>
            new Promise<void>((resolve) => {
              finishWrite = () => {
                held.set(key, value);
                resolve();
              };
            })
        );
        const e = engine(GarminKeyStatus.Connected);
        const setEnabled = jest.fn();
        const connecting = connectGarminKey('abc', { io, engine: e, setEnabled });
        await Promise.resolve();
        await Promise.resolve();
        await disconnectGarmin({ io, engine: e, removeSetting: jest.fn(), setEnabled: jest.fn() });
        finishWrite();
        const status = await connecting;
        expect(held.size).toBe(0);
        expect(setEnabled).not.toHaveBeenCalled();
        expect(status).not.toBe(GarminKeyStatus.Connected);
      });

      it('still keeps the key when the disconnect came before the connect began', async () => {
        const { io, held } = keychain();
        const e = engine(GarminKeyStatus.Connected);
        await disconnectGarmin({ io, engine: e, removeSetting: jest.fn(), setEnabled: jest.fn() });
        expect(await connectGarminKey('abc', { io, engine: e, setEnabled: jest.fn() })).toBe(
          GarminKeyStatus.Connected
        );
        expect([...held.values()]).toEqual(['abc']);
      });
    });

    describe('disconnecting', () => {
      it('clears the keychain entry, the engine key and the device choices', async () => {
        const { io, held } = keychain({ [GARMIN_KEY_STORAGE_KEYGarminConnector]: 'abc' });
        const e = engine(GarminKeyStatus.Connected);
        const removeSetting = jest.fn();
        const setEnabled = jest.fn();
        await disconnectGarmin({ io, engine: e, removeSetting, setEnabled });
        expect(held.has(GARMIN_KEY_STORAGE_KEYGarminConnector)).toBe(false);
        expect(e.clearGarminKey).toHaveBeenCalledTimes(1);
        expect(removeSetting.mock.calls.map(([k]) => k).sort()).toEqual([
          'veloq-garmin-auto-swap',
          'veloq-garmin-auto-swap-handled',
          'veloq-garmin-auto-swap-stopped',
          'veloq-garmin-feed',
          'veloq-garmin-offer-declined-at',
          'veloq-garmin-upload',
        ]);
        expect(setEnabled).toHaveBeenCalledWith(false);
      });
    });

    describe('the connector state', () => {
      vaultIt('reads "Key needed" when the connector was enabled and no key is kept', () => {
        expect(garminConnectorState({ enabled: true, keyKept: false })).toBe('keyNeeded');
      });

      vaultIt('reads "connected" whenever a key is kept', () => {
        expect(garminConnectorState({ enabled: true, keyKept: true })).toBe('connected');
        expect(garminConnectorState({ enabled: false, keyKept: true })).toBe('connected');
      });

      vaultIt('reads "off" when it was never enabled or was disconnected', () => {
        expect(garminConnectorState({ enabled: false, keyKept: false })).toBe('off');
      });

      it('reads the flag and the keychain from the device, as a restored install finds them', async () => {
        const { io } = keychain();
        const readEnabled = jest.fn(async () => 'true');
        expect(await readGarminConnectorState({ io, readEnabled })).toBe('keyNeeded');
        expect(readEnabled).toHaveBeenCalledTimes(1);
      });

      it('reads "connected" after the key is pasted on the restored install', async () => {
        const { io } = keychain({ [GARMIN_KEY_STORAGE_KEYGarminConnector]: 'abc' });
        expect(await readGarminConnectorState({ io, readEnabled: async () => 'true' })).toBe(
          'connected'
        );
      });
    });

    describe('disconnecting when one place fails', () => {
      it('still clears the others and then reports the failure', async () => {
        const { io, held } = keychain({ [GARMIN_KEY_STORAGE_KEYGarminConnector]: 'abc' });
        const e = engine(GarminKeyStatus.Connected);
        e.clearGarminKey.mockImplementation(() => {
          throw new Error('engine closed');
        });
        const removeSetting = jest.fn();
        await expect(disconnectGarmin({ io, engine: e, removeSetting })).rejects.toThrow(
          'engine closed'
        );
        expect(held.has(GARMIN_KEY_STORAGE_KEYGarminConnector)).toBe(false);
        expect(removeSetting).toHaveBeenCalledTimes(6);
      });
    });

    describe('restoring at launch', () => {
      it('hands the keychain key to the engine without asking Garmin', async () => {
        const { io } = keychain({ [GARMIN_KEY_STORAGE_KEYGarminConnector]: 'abc' });
        const e = engine(GarminKeyStatus.Connected);
        await restoreGarminKey({ io, engine: e });
        expect(e.holdGarminKey).toHaveBeenCalledWith('abc');
        expect(e.connectGarmin).not.toHaveBeenCalled();
      });

      it('hands over nothing when no key is kept', async () => {
        const { io } = keychain();
        const e = engine(GarminKeyStatus.Connected);
        await restoreGarminKey({ io, engine: e });
        expect(e.holdGarminKey).not.toHaveBeenCalled();
      });
    });

    describe('the duplicate warning', () => {
      vaultIt('shows only when uploads are on while intervals.icu imports Garmin itself', () => {
        expect(garminDuplicateWarning({ syncsActivities: true, uploadOn: true })).toBe(true);
        expect(garminDuplicateWarning({ syncsActivities: true, uploadOn: false })).toBe(false);
        expect(garminDuplicateWarning({ syncsActivities: false, uploadOn: true })).toBe(false);
        expect(garminDuplicateWarning({ syncsActivities: null, uploadOn: true })).toBe(false);
      });
    });

    describe('reading the account after a key is connected', () => {
      vaultIt(
        'hands back the engine reading, and none when the engine has no account to give',
        async () => {
          const account = {
            displayName: 'Invented Athlete',
          };
          expect(
            await readGarminAccount({ engine: engine(GarminKeyStatus.Connected, account) })
          ).toEqual(account);
          expect(
            await readGarminAccount({ engine: engine(GarminKeyStatus.Connected, undefined) })
          ).toBeUndefined();
        }
      );

      it('reads as no account when the engine read fails, and the connection stands', async () => {
        const e = engine(GarminKeyStatus.Connected);
        e.garminAccount.mockRejectedValueOnce(new Error('engine closed'));
        expect(await readGarminAccount({ engine: e })).toBeUndefined();
      });
    });
  });
});

vaultDescribe('GarminConnectorScreen', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useAthlete', 2);
    useVariant('@/shared/storage', 2);
    useVariant('@/shared/app/credentialKeychain', 1);
    useVariant('@/shared/native/garminKey', 1);
    useVariant('@/features/recording', 2);
    useVariant('@/shared/app/openExternal', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/features/settings/lib/garmin/garminConnector', 1);
  });

  // Mock split: storage, recording, useAthlete and garminConnector have their own factories
  /**
   * Scenario: an athlete opens the Garmin connector, reads why it is offered and
   * pastes a key.
   *
   * Expected behaviour: the explanation links the forum thread that tracks the
   * data-sharing change, no key expiry field is shown, and connecting writes no
   * expiry setting.
   */

  describe('the Garmin connector screen', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      jest.mocked(settings.getLibrarySources).mockReturnValue(undefined);
      useAuthStore.setState({ authMethod: 'oauth', athleteId: 'i1' });
    });

    it('opens the forum thread from the Read more link', async () => {
      const screen = render(<GarminConnector />);
      fireEvent.press(await screen.findByTestId('garmin-read-more'));
      expect(openExternal).toHaveBeenCalledWith(GARMIN_FORUM_THREAD);
      expect(GARMIN_FORUM_THREAD).toBe(
        'https://forum.intervals.icu/t/api-access-to-intervals-icu/609/75'
      );
    });

    it('shows no key expiry field and writes no expiry when a key connects', async () => {
      expect(GarminKeyStatus.Connected).toBe(0);
      const screen = render(<GarminConnector />);
      expect(screen.queryByTestId('garmin-expiry-input')).toBeNull();
      await pasteInSheet(screen, 'abc');
      await waitFor(() => expect(screen.queryByTestId('garmin-disconnect')).not.toBeNull());
      const written = (setSetting as jest.Mock).mock.calls.map(([key]) => key);
      expect(written).not.toContain('veloq-garmin-key-expiry');
    });

    describe('as the only source', () => {
      beforeEach(() => {
        useAuthStore.setState({ authMethod: 'garmin', athleteId: 'garmin:8841' });
        (readGarminConnectorState as jest.Mock).mockResolvedValue('connected');
      });
      afterEach(() => {
        useAuthStore.setState({ authMethod: null, athleteId: null });
        (readGarminConnectorState as jest.Mock).mockResolvedValue('off');
      });

      it('offers nothing that belongs to an intervals.icu account', async () => {
        const screen = render(<GarminConnector />);
        await screen.findByTestId('garmin-feed-switch');
        expect(screen.queryByTestId('garmin-read-more')).toBeNull();
        expect(screen.queryByTestId('garmin-more-options')).toBeNull();
        expect(screen.queryByTestId('garmin-upload-switch')).toBeNull();
        expect(screen.queryByTestId('garmin-auto-swap-switch')).toBeNull();
        expect(screen.queryByTestId('garmin-duplicate-warning')).toBeNull();
      });
    });

    it('explains nothing about intervals.icu to a files library holding a Garmin key', async () => {
      useAuthStore.setState({ authMethod: 'files', athleteId: null });
      (readGarminConnectorState as jest.Mock).mockResolvedValue('connected');
      restoredGarminSource({ besideIntervals: false });
      const screen = render(<GarminConnector />);
      await screen.findByTestId('garmin-feed-switch');
      expect(screen.queryByTestId('garmin-read-more')).toBeNull();
      expect(screen.queryByTestId('garmin-more-options')).toBeNull();
      jest.mocked(settings.getLibrarySources).mockReturnValue(undefined);
      (readGarminConnectorState as jest.Mock).mockResolvedValue('off');
    });

    it('still offers the intervals.icu options beside an intervals.icu account', async () => {
      useAuthStore.setState({ authMethod: 'apiKey', athleteId: 'i77' });
      (readGarminConnectorState as jest.Mock).mockResolvedValue('connected');
      const screen = render(<GarminConnector />);
      await screen.findByTestId('garmin-feed-switch');
      expect(screen.queryByTestId('garmin-more-options')).not.toBeNull();
      expect(screen.queryByTestId('garmin-disconnect')).not.toBeNull();
      useAuthStore.setState({ authMethod: null, athleteId: null });
      (readGarminConnectorState as jest.Mock).mockResolvedValue('off');
    });
  });
});
