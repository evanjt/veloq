import '@/composition/lifecycleRegistrations';
import { Alert, StyleSheet, type AlertButton } from 'react-native';
import { colors, opacity } from '@/theme';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import GarminConnectorScreen from '@/app/garmin-connector';
import { GarminConnector } from '@/features/settings/components/GarminConnector';
import { SourceDetail } from '@/features/settings/components/SourcesList';
import { useAuthStore } from '@/shared/app/AuthStore';
import {
  GARMIN_KEY_STORAGE_KEY,
  secureStoreIo,
  SHARED_KEYCHAIN_OPTIONS,
  type CredentialKeychainIo,
} from '@/shared/app/credentialKeychain';
import * as engineKey from '@/shared/native/garminKey';
import { accountScreen, provider, removal } from '../__shared__/accountScreen';
import {
  FfiProviderAction,
  FfiProviderState,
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
import { removeSetting } from '@/shared/storage';
import {
  GARMIN_KEY_STORAGE_KEY as GARMIN_KEY_STORAGE_KEYGarminConnector,
  connectGarminKey,
  disconnectGarmin,
  readGarminAccount,
  readGarminConnectorState,
  restoreGarminKey,
} from '../../features/settings/lib/garmin/garminConnector';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock('@/features/auth', () => ({
  ...jest.requireActual('@/features/auth'),
  useOAuthLogin: () => ({ handleOAuthLogin: jest.fn(), isLoading: false }),
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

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
        keySheet: null,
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
      useSwitchToApiKey: () => ({ switchToApiKey: jest.fn(), keySheet: null }),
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

function clearPermissionFailure() {
  mockPermission.error = null;
  mockPermission.offersApiKey = false;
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
  fireEvent.press(screen.getByTestId('source-remove-garmin'));
  act(() => lastDialogButton('destructive').onPress?.());
}

/** The page as the route draws it: the source's status and removal around the connector. */
function GarminPage() {
  return (
    <SourceDetail kind={FfiSourceKind.Garmin}>
      <GarminConnector />
    </SourceDetail>
  );
}

/** The engine's account read lists Garmin as connected, which is what offers its removal row. */
function listGarminConnected() {
  jest.mocked(settings.getAccountScreenData).mockImplementation((offers) =>
    accountScreen(offers, [
      provider(FfiSourceKind.Garmin, {
        scheme: FfiSourceScheme.PersonalKey,
        removal: removal([], 0),
      }),
    ])
  );
}

async function connectedScreen(syncsActivities: boolean | undefined) {
  mockProfile.data =
    syncsActivities === undefined ? {} : { garminSyncsActivities: syncsActivities };
  mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
  listGarminConnected();
  const screen = await render(<GarminPage />);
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
  jest.mocked(settings.getAccountScreenData).mockReturnValue(undefined);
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

    describe('the Garmin connector more options', () => {
      beforeEach(() => {
        mockKeychain.clear();
        mockSettings.clear();
        jest.clearAllMocks();
        useAuthStore.setState({ authMethod: 'oauth' });
        useDebugStore.setState({ experimentalFeatures: {} });
      });

      afterEach(() => {
        useAuthStore.setState({ authMethod: null });
      });

      it('draws neither the intro nor More options for a connected key beside intervals.icu', async () => {
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        const screen = await render(<GarminConnector />);
        await waitFor(() => expect(screen.getByTestId('garmin-feed-switch')).toBeTruthy());
        expect(screen.queryByTestId('garmin-read-more')).toBeNull();
        expect(screen.queryByTestId('garmin-more-options')).toBeNull();
      });
    });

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
        fireEvent.press(screen.getByTestId('source-remove-garmin'));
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
        fireEvent.press(screen.getByTestId('source-remove-garmin'));
        act(() => lastDialogButton('cancel').onPress?.());
        expect(screen.getByTestId('source-remove-garmin')).toBeTruthy();
        expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(true);
        expect(engineKey.clearGarminKey).not.toHaveBeenCalled();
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
        expect(screen.queryByTestId('garmin-feed-switch')).toBeNull();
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
        await waitFor(() => expect(screen.getByTestId('garmin-feed-switch')).toBeTruthy());
        expect(mockKeychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(true);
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
        expect(screen.queryByTestId('garmin-feed-switch')).toBeNull();
      });
    });

    describe('the Garmin page', () => {
      beforeEach(() => {
        mockKeychain.clear();
        mockSettings.clear();
        jest.clearAllMocks();
        useAuthStore.setState({ authMethod: 'garmin', athleteId: 'garmin:8841' });
      });

      afterEach(() => {
        useAuthStore.setState({ authMethod: null, athleteId: null });
        useDebugStore.setState({ experimentalFeatures: {} });
        jest.mocked(settings.getAccountScreenData).mockReturnValue(undefined);
      });

      function holds(state: FfiProviderState) {
        jest.mocked(settings.getAccountScreenData).mockImplementation((offers) =>
          accountScreen(offers, [
            provider(FfiSourceKind.Garmin, {
              scheme: FfiSourceScheme.PersonalKey,
              state,
              actions: [FfiProviderAction.Remove],
              removal: removal([[FfiSourceKind.Intervals, 340]], 12),
            }),
          ])
        );
      }

      /** Where a test id first appears in what the page draws, so one is read as above another. */
      function position(screen: ReturnType<typeof render>, testID: string): number {
        return JSON.stringify(screen.toJSON()).indexOf(`"testID":"${testID}"`);
      }

      it('draws one state line and one remove row with its effects when connected', async () => {
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        restoredGarminSource();
        holds(FfiProviderState.Connected.new());
        // More options is drawn only with something behind it, which the experiment gives.
        useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
        const screen = await render(<GarminConnectorScreen />);
        await waitFor(() => expect(screen.getByTestId('garmin-more-options')).toBeTruthy());

        expect(screen.getAllByText('sources.connected')).toHaveLength(1);
        expect(screen.queryByText('garmin.statusConnected')).toBeNull();
        expect(screen.getAllByTestId('source-remove-garmin')).toHaveLength(1);
        expect(screen.getByTestId('source-removal-garmin')).toBeTruthy();
        expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
        expect(position(screen, 'garmin-more-options')).toBeLessThan(
          position(screen, 'source-remove-garmin')
        );
      });

      it('puts the key notice and its button before Remove when a key is needed', async () => {
        restoredGarminSource({ besideIntervals: false });
        holds(FfiProviderState.KeyNeeded.new());
        const screen = await render(<GarminConnectorScreen />);
        await waitFor(() => expect(screen.getByTestId('garmin-key-needed')).toBeTruthy());

        const remove = position(screen, 'source-remove-garmin');
        expect(remove).toBeGreaterThan(-1);
        expect(position(screen, 'garmin-key-needed')).toBeLessThan(remove);
        expect(position(screen, 'garmin-add-key')).toBeLessThan(remove);
        expect(screen.queryByTestId('garmin-disconnect')).toBeNull();
      });

      it('removes Garmin through the one row, after one confirm', async () => {
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        restoredGarminSource({ besideIntervals: false });
        holds(FfiProviderState.Connected.new());
        const removeSource = mockRemoveSource(async () => ({ remoteAccessEnded: true }));
        const screen = await render(<GarminConnectorScreen />);
        fireEvent.press(await screen.findByTestId('source-remove-garmin'));
        expect(removeSource).not.toHaveBeenCalled();
        act(() => lastDialogButton('destructive').onPress?.());
        await waitFor(() =>
          expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Garmin, {
            endRemoteAccess: false,
          })
        );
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
        const removeSource = mockRemoveSource(async () => ({ remoteAccessEnded: true }));
        listGarminConnected();
        const screen = render(<GarminPage />);
        await waitFor(() => expect(screen.getByTestId('source-remove-garmin')).toBeTruthy());
        disconnectAndConfirm(screen);
        await waitFor(() =>
          expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Garmin, expect.anything())
        );
      });

      it('removes Garmin through the store on Disconnect in an intervals.icu session too', async () => {
        useAuthStore.setState({ authMethod: 'apiKey', athleteId: 'i77' });
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        restoredGarminSource();
        const removeSource = mockRemoveSource();
        listGarminConnected();
        const screen = render(<GarminPage />);
        await waitFor(() => expect(screen.getByTestId('source-remove-garmin')).toBeTruthy());
        disconnectAndConfirm(screen);
        await waitFor(() =>
          expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Garmin, expect.anything())
        );
        expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Garmin);
      });

      it('shows the same error as the source screen when the removal is rejected', async () => {
        useAuthStore.setState({ authMethod: 'garmin', athleteId: 'garmin:8841' });
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        mockRemoveSource(async () => {
          throw new Error('invented removal failure');
        });
        listGarminConnected();
        const screen = render(<GarminPage />);
        await waitFor(() => expect(screen.getByTestId('source-remove-garmin')).toBeTruthy());
        disconnectAndConfirm(screen);
        await waitFor(() => expect(screen.getByText('errorState.defaultTitle')).toBeTruthy());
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
        mockProfile.data = { garminSyncsActivities: false };
        mockKeychain.set(GARMIN_KEY_STORAGE_KEY, 'kept-key');
        listGarminConnected();
        const screen = await render(<GarminPage />);
        await waitFor(() => expect(screen.getByTestId('garmin-feed-switch')).toBeTruthy());
        expect(screen.queryByTestId('garmin-more-options')).toBeNull();
        expect(screen.queryByTestId('garmin-upload-switch')).toBeNull();
      });

      it('runs the upgrade for an OAuth athlete without the grant and saves once it is granted', async () => {
        useAuthStore.setState({ authMethod: 'oauth' });
        useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: null });
        const screen = await connectedScreen(false);
        fireEvent(screen.getByTestId('garmin-upload-switch'), 'valueChange', true);
        await waitFor(() => expect(mockSettings.get('veloq-garmin-upload')).toBe('true'));
        expect(mockUpgrade).toHaveBeenCalledTimes(1);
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

      it('says the key was not kept and clears the engine copy when the keychain write fails after Garmin accepted it', async () => {
        (secureStoreIo.write as jest.Mock).mockRejectedValueOnce(
          new Error('invented keychain failure')
        );
        const screen = await render(<GarminConnector />);
        await pasteInSheet(screen, 'invented-key');
        await waitFor(() => expect(screen.getByText('garmin.statusSaveFailed')).toBeTruthy());
        expect(screen.queryByTestId('garmin-feed-switch')).toBeNull();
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

    it('stands on a dimmed backdrop and scrolls its steps, so a tall sheet stays reachable', async () => {
      const screen = await render(<GarminConnector />);
      fireEvent.press(await screen.findByTestId('garmin-add-key'));

      const backdrop = StyleSheet.flatten(
        (await screen.findByTestId('garmin-key-sheet-backdrop')).props.style
      );
      expect(backdrop.backgroundColor).toBe(opacity.overlay.scrim);
      const panel = StyleSheet.flatten(screen.getByTestId('garmin-key-sheet').props.style);
      expect(panel.backgroundColor).not.toBe(colors.surfacePage);
      expect(panel.flexShrink).toBe(1);
      const scroll = within(screen.getByTestId('garmin-key-sheet-scroll'));
      expect(scroll.getByText('login.startGarmin')).toBeTruthy();
      expect(scroll.getByTestId('garmin-sheet-input')).toBeTruthy();
      expect(screen.getByTestId('garmin-key-sheet-scroll').props.keyboardShouldPersistTaps).toBe(
        'handled'
      );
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

      await waitFor(() => expect(screen.getByTestId('garmin-feed-switch')).toBeTruthy());
      expect(screen.queryByTestId('garmin-key-sheet')).toBeNull();
      expect(mockKeychain.get(GARMIN_KEY_STORAGE_KEY)).toBe('invented-key');
    });

    it('keeps the sheet open with the reason when Garmin refuses the key', async () => {
      (engineKey.connectGarmin as jest.Mock).mockResolvedValue(GarminKeyStatus.Rejected);
      const screen = await render(<GarminConnector />);
      await pasteInSheet(screen, 'invented-key');

      await waitFor(() => expect(screen.getByText('garmin.statusRejected')).toBeTruthy());
      expect(screen.getByTestId('garmin-key-sheet')).toBeTruthy();
      expect(screen.queryByTestId('garmin-feed-switch')).toBeNull();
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
          SHARED_KEYCHAIN_OPTIONS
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

    describe('a key of another account pasted in a Garmin-only session', () => {
      afterEach(() => {
        useAuthStore.setState({ athleteId: null, isAuthenticated: false, authMethod: null });
      });

      it('rewrites the session to the account the key belongs to', async () => {
        useAuthStore.setState({
          athleteId: 'garmin:first',
          isAuthenticated: true,
          authMethod: 'garmin',
        });
        const { io } = keychain();
        const e = engine(GarminKeyStatus.Connected, { accountId: 'second' });
        await connectGarminKey('abc', { io, engine: e, setEnabled: jest.fn(), pull: jest.fn() });
        expect(useAuthStore.getState().athleteId).toBe('garmin:second');
      });

      it('leaves an intervals.icu session as it is', async () => {
        useAuthStore.setState({
          athleteId: 'i1',
          isAuthenticated: true,
          authMethod: 'oauth',
        });
        const { io } = keychain();
        const e = engine(GarminKeyStatus.Connected, { accountId: 'second' });
        await connectGarminKey('abc', { io, engine: e, setEnabled: jest.fn(), pull: jest.fn() });
        expect(useAuthStore.getState().athleteId).toBe('i1');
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

    describe('reading the account after a key is connected', () => {
      it('reads as no account when the engine read fails, and the connection stands', async () => {
        const e = engine(GarminKeyStatus.Connected);
        e.garminAccount.mockRejectedValueOnce(new Error('engine closed'));
        expect(await readGarminAccount({ engine: e })).toBeUndefined();
      });
    });
  });
});
