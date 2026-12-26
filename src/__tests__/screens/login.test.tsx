import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react-native';
import LoginScreen from '@/app/login';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { initialiseI18n, i18n } from '@/i18n';
import { Alert, Platform, ScrollView } from 'react-native';
import * as Notice from '@/shared/ui/Notice';
import * as FileSystem from 'expo-file-system/legacy';
import {
  clearWebdavConfig,
  getWebdavConfig,
} from '@/features/settings/lib/autobackup/webdavConfig';
import AccountScreen from '@/app/account';
import { useAuthStore } from '@/shared/app/AuthStore';
import { takePostEntryRoute } from '@/shared/app/postEntryRoute';
import { GarminSetupHost } from '@/features/auth/components/GarminSetupHost';
import { startRows } from '@/features/auth/lib/startComparison';
import { compareStartsAnswer } from '../__shared__/veloqrsStub';
import { readPendingGarminSetup, setPendingGarminSetup } from '@/shared/app/pendingGarminSetup';
import { clearAccountData } from '@/shared/storage';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { navigateTo } from '@/shared/app/navigation';
import { rememberLibraryId, forgetLibraryIdMirror } from '@/shared/storage/libraryMirror';
import { FfiSourceKind, FfiStart, GarminKeyStatus, settings } from 'veloqrs';
import { accountScreen, provider } from '../__shared__/accountScreen';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

const mockRequestStoreAccess = jest.fn(async () => true);
const mockInstalled = jest.fn(async () => true);
jest.mock('@/features/health', () => ({
  ...jest.requireActual('@/features/health'),
  healthConnectInstalled: () => mockInstalled(),
  connectAppleHealth: () => mockRequestStoreAccess(),
  requestHealthConnectAccess: () => mockRequestStoreAccess(),
}));
jest.mock('@/features/settings/lib/autobackup/healthNotice', () => ({
  askThenRequestHealth: (_t: unknown, _kind: unknown, request: () => Promise<boolean>) => request(),
  askHealthBackupNotice: async () => true,
}));

let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockFontScale }),
}));

jest.mock('@/shared/app/NetworkContext', () => ({
  useNetwork: () => ({ isOnline: true }),
  useIsOnline: () => true,
}));

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@tanstack/react-query', () =>
  require('../__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ clear: jest.fn() }),
    }),
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ cancelQueries: jest.fn(async () => {}), clear: jest.fn() }),
    }),
  ])
);

jest.mock('@/features/auth/hooks/useApiKeyLogin', () =>
  require('../__shared__/moduleVariants').variants('@/features/auth/hooks/useApiKeyLogin', [
    () => ({
      useApiKeyLogin: () => ({ handleApiKeyLogin: jest.fn(), isApiKeyLoading: false }),
    }),
    () => jest.requireActual('@/features/auth/hooks/useApiKeyLogin'),
    () => ({
      useApiKeyLogin: ({ setError }: { setError: (message: string | null) => void }) => {
        reportApiKeyError = setError;
        return {
          handleApiKeyLogin: jest.fn(),
          isApiKeyLoading: false,
          queuedMessage: mockHeldKeyNotice,
          discardQueuedKey: jest.fn(),
        };
      },
    }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => null,
      isEngineReady: () => false,
      getNativeModule: () => null,
    }),
    () => ({
      getEngine: () => null,
      isEngineReady: () => false,
    }),
  ])
);

jest.mock('@/features/settings/components/NextcloudQrScanner', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/components/NextcloudQrScanner',
    [
      () => ({
        NextcloudQrScanner: () => null,
      }),
      () => jest.requireActual('@/features/settings/components/NextcloudQrScanner'),
    ]
  )
);

jest.mock('@/shared/storage/cacheFiles', () =>
  require('../__shared__/moduleVariants').variants('@/shared/storage/cacheFiles', [
    () => ({
      ...jest.requireActual('@/shared/storage/cacheFiles'),
      restoreCopyUri: async (name: string) => `file:///cache/restores/${name}`,
    }),
    () => jest.requireActual('@/shared/storage/cacheFiles'),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('../__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      // The server's archive, as its first base64 characters: a zip's PK header.
      downloadAsync: jest.fn(async (_url: string, dest: string) => {
        mockFiles.set(dest, 'UEsDBBQAAAAIAA');
        return { status: 200 };
      }),
      readAsStringAsync: jest.fn(async (uri: string) => mockFiles.get(uri) ?? ''),
      getInfoAsync: jest.fn(async (uri: string) => ({ exists: mockFiles.has(uri) })),
      makeDirectoryAsync: jest.fn(async () => undefined),
      copyAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        mockFiles.set(to, mockFiles.get(from) ?? '');
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        mockFiles.set(to, mockFiles.get(from) ?? '');
        mockFiles.delete(from);
      }),
      deleteAsync: jest.fn(async (uri: string) => {
        mockFiles.delete(uri);
      }),
    }),
    () => jest.requireActual('expo-file-system/legacy'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('../__shared__/i18nMock').fallbackOrKey(),
      () => {
        const en = jest.requireActual('@/i18n/locales/en-GB.json');
        const lookup = (key: string): unknown =>
          key
            .split('.')
            .reduce<unknown>((o, k) => (o == null ? o : (o as Record<string, unknown>)[k]), en);
        return {
          ...jest.requireActual('react-i18next'),
          useTranslation: () => ({
            t: (key: string, opts?: string | Record<string, unknown>) => {
              const raw = lookup(key);
              const options = typeof opts === 'object' && opts !== null ? opts : {};
              const fallback = typeof opts === 'string' ? opts : (options.defaultValue as string);
              let out = typeof raw === 'string' ? raw : (fallback ?? key);
              for (const [name, value] of Object.entries(options)) {
                out = out.replace(`{{${name}}}`, String(value));
              }
              return out;
            },
          }),
        };
      },
    ],
    1
  )
);

jest.mock('@/features/auth/hooks/useOAuthLogin', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/auth/hooks/useOAuthLogin',
    [
      () => jest.requireActual('@/features/auth/hooks/useOAuthLogin'),
      () => ({
        useOAuthLogin: () => ({ handleOAuthLogin: mockHandleOAuthLogin, isLoading: false }),
      }),
      () => ({
        useOAuthLogin: ({ setError }: { setError: (message: string | null) => void }) => {
          reportCardError = setError;
          return { handleOAuthLogin: jest.fn(), isLoading: false };
        },
      }),
      () => ({
        useOAuthLogin: ({ setError }: { setError: (message: string | null) => void }) => {
          reportLoginError = setError;
          return { handleOAuthLogin: jest.fn(), isLoading: false };
        },
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/garmin/garminConnector', () => ({
  ...jest.requireActual('@/features/settings/lib/garmin/garminConnector'),
  connectGarminKey: (key: string) => mockConnect(key),
}));

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [
      () => jest.requireActual('@/shared/app/navigation'),
      () => ({
        ...jest.requireActual('@/shared/app/navigation'),
        navigateTo: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        ...jest.requireActual('@/shared/storage'),
        clearAccountData: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/hooks/exportIndex', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/hooks/exportIndex',
    [
      () => jest.requireActual('@/features/settings/hooks/exportIndex'),
      () => ({
        useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/useAthlete', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/useAthlete',
    [
      () => jest.requireActual('@/shared/app/useAthlete'),
      () => ({ useAthlete: () => ({ data: null }) }),
    ],
    1
  )
);

/** The test IDs of the host nodes drawn, in the order they are drawn. */
function testIdsInOrder(node: unknown): string[] {
  if (node === null || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(testIdsInOrder);
  const json = node as { props?: { testID?: string }; children?: unknown };
  return [...(json.props?.testID ? [json.props.testID] : []), ...testIdsInOrder(json.children)];
}

const mockFiles = new Map<string, string>();

const SERVER = 'https://cloud.example.com/remote.php/dav/files/rider/';

const BACKUP_ID = 'veloq-2026-10-01T08-00-00-000Z.zip';

function response(status: number, body = ''): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

function stubServer() {
  const listing =
    '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' +
    '<d:response><d:href>/remote.php/dav/files/rider/Veloq/</d:href></d:response>' +
    `<d:response><d:href>/remote.php/dav/files/rider/Veloq/${BACKUP_ID}</d:href></d:response>` +
    `<d:response><d:href>/remote.php/dav/files/rider/Veloq/${BACKUP_ID}.meta.json</d:href></d:response>` +
    '</d:multistatus>';
  const sidecar = JSON.stringify({
    id: BACKUP_ID,
    timestamp: '2026-10-01T08:00:00.000Z',
    sizeBytes: 4096,
    appVersion: '0.4.0',
    schemaVersion: 14,
    activityCount: 120,
    athleteId: 'i999',
  });
  const fetchMock = jest.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    if (method === 'PROPFIND') return response(207, listing);
    if (method === 'GET' && url.endsWith('.meta.json')) return response(200, sidecar);
    throw new Error(`Unexpected ${method} ${url}`);
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

async function openChooser() {
  await render(<LoginScreen />);
  await act(async () => {
    await fireEvent.press(screen.getByTestId('login-other-ways-button'));
  });
  await act(async () => {
    await fireEvent.press(screen.getByTestId('login-restore-button'));
  });
}

const setGarminCredentials = jest.fn();
const mockConnect = jest.fn();
const mockHandleOAuthLogin = jest.fn(async () => undefined);

let reportApiKeyError: ((message: string | null) => void) | null = null;

/** The held-key notice the API key hook reports, read at render. */
let mockHeldKeyNotice: string | null = null;

let reportCardError: ((message: string | null) => void) | null = null;

const scrollTo = jest.fn();

let reportLoginError: ((message: string | null) => void) | null = null;

const ATHLETE = 'i123456';

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

/** A library kept on the device for the athlete whose session ended. */
async function keptLibraryOf(athleteId: string) {
  await rememberLibraryId('library-1');
  useAuthStore.setState({ expiredAthleteId: athleteId });
}

async function showExpiry() {
  useAuthStore.setState({ sessionExpired: 'signed_out' });
  await render(<LoginScreen />);
  await settle();
  expect(screen.getByTestId('login-session-notice')).toBeTruthy();
}

function signInWithIntervals() {
  useAuthStore.setState({
    isAuthenticated: true,
    authMethod: 'oauth',
    accessToken: 'token-1',
    athleteId: 'i1',
    setGarminCredentials,
  } as never);
}

afterAll(settleVariants);

describe('login', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('@/features/auth/hooks/useApiKeyLogin', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/settings/components/NextcloudQrScanner', 0);
    useVariant('@/shared/storage/cacheFiles', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('react-i18next', 1);
    useVariant('@/features/auth/hooks/useOAuthLogin', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/features/settings/hooks/exportIndex', 1);
    useVariant('@/shared/app/useAthlete', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('login', () => {
    beforeAll(() => {
      useVariant('@tanstack/react-query', 0);
      useVariant('@/features/auth/hooks/useApiKeyLogin', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/settings/components/NextcloudQrScanner', 0);
      useVariant('@/shared/storage/cacheFiles', 0);
      useVariant('expo-file-system/legacy', 0);
      useVariant('react-i18next', 0);
      useVariant('@/features/auth/hooks/useOAuthLogin', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/features/settings/hooks/exportIndex', 0);
      useVariant('@/shared/app/useAthlete', 0);
    });

    // The engine is closed on the login screen, so no record can be placed yet.

    /** A WebDAV server holding one backup and its metadata sidecar. */

    /**
     * Scenario: an athlete signed out on the login screen, before or after turning the Garmin
     * experimental switch on.
     *
     * Expected behaviour: with the switch off the screen names no Garmin and mounts no Garmin form;
     * with it on, the Garmin-only form is there.
     */

    /**
     * Scenario: an athlete signs in while the library on the device has an upgrade to run, and
     * stays on the login screen until the open ends.
     *
     * Expected behaviour: the screen says the library is being updated while the open runs, and
     * the notice is gone once it ends.
     */
    describe('loginLibraryUpgrade', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      afterEach(() => {
        useEngineStatus.setState({ libraryOpening: false });
      });

      it('shows an updating notice while the library opens and drops it after', async () => {
        await render(<LoginScreen />);
        expect(screen.queryByTestId('login-upgrading-text')).toBeNull();

        act(() => useEngineStatus.setState({ libraryOpening: true }));
        expect(screen.getByTestId('login-upgrading-text')).toBeTruthy();

        act(() => useEngineStatus.setState({ libraryOpening: false }));
        expect(screen.queryByTestId('login-upgrading-text')).toBeNull();
      });
    });

    describe('loginGarminExperimental', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      describe('the Garmin-only sign-in', () => {
        it('opens from its own start, with the other ways collapsed', async () => {
          useDebugStore.setState({ experimentalFeatures: {} });
          await render(<LoginScreen />);
          expect(screen.queryByTestId('login-restore-button')).toBeNull();
          await act(async () => {
            fireEvent.press(screen.getByTestId('login-garmin-start-button'));
          });
          expect(screen.getByTestId('garmin-key-sheet')).toBeTruthy();
        });

        it('states the key life and where the key is kept before a key can be pasted', async () => {
          useDebugStore.setState({ experimentalFeatures: {} });
          await render(<LoginScreen />);
          await act(async () => {
            fireEvent.press(screen.getByTestId('login-garmin-start-button'));
          });
          const sheet = within(screen.getByTestId('garmin-key-sheet'));
          expect(
            sheet.getByText('2. Create a Personal key, choose one year, and copy it.')
          ).toBeTruthy();
          expect(
            sheet.getByText(
              "Your key is kept on this phone and sent only to Garmin, never to our server. Use it within Garmin's terms."
            )
          ).toBeTruthy();
          expect(sheet.getByTestId('garmin-sheet-connect')).toBeDisabled();
        });
      });
    });

    /**
     * Scenario: on a new phone, signed out on the login screen, an athlete taps
     * Restore from Backup. Their backups are on a WebDAV server, and the phone's
     * own backup is the platform's to bring back.
     *
     * Expected behaviour: the screen offers a file and a WebDAV server, with the
     * server's form inline since a fresh install holds no credentials. Listing the
     * server shows its backups, and choosing one holds it until the sign-in, with
     * nothing sent to the closed engine. Neither platform names the phone's own
     * backup: Android's carries nothing of the app, and on iPhone the cloud backup
     * named is iCloud Drive.
     */

    describe('loginRestoreChooser', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        jest.clearAllMocks();
        jest.spyOn(Notice, 'showNotice');
        mockFiles.clear();
        await clearWebdavConfig();
      });

      describe('restore from backup on the login screen', () => {
        it("lists a WebDAV server's backups from the inline form and holds the chosen one for sign-in", async () => {
          const fetchMock = stubServer();
          const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
          await openChooser();

          await act(async () => {
            await fireEvent.press(screen.getByTestId('restore-chooser-webdav'));
          });
          await fireEvent.changeText(screen.getByLabelText(i18n.t('backup.serverUrl')), SERVER);
          await fireEvent.changeText(screen.getByLabelText(i18n.t('backup.username')), 'rider');
          const password = screen.getByLabelText(i18n.t('backup.password'));
          await fireEvent.changeText(password, 'app-password');
          await act(async () => {
            await fireEvent(password, 'blur');
          });

          await act(async () => {
            await fireEvent.press(screen.getByTestId('restore-chooser-list'));
          });
          expect(fetchMock).toHaveBeenCalledWith(
            `${SERVER}Veloq`,
            expect.objectContaining({ method: 'PROPFIND' })
          );
          const entry = screen.getByTestId(`restore-chooser-entry-${BACKUP_ID}`);

          await act(async () => {
            void fireEvent.press(entry);
          });
          await act(async () => {
            const confirm = alert.mock.calls
              .at(-1)?.[2]
              ?.find((button) => button.text === i18n.t('backup.replaceSettings'));
            confirm?.onPress?.();
          });

          expect(FileSystem.downloadAsync).toHaveBeenCalledWith(
            `${SERVER}Veloq/${BACKUP_ID}`,
            expect.any(String),
            expect.anything()
          );
          expect(mockFiles.get('file:///docs/held-import/veloq-held-import.zip')).toBe(
            'UEsDBBQAAAAIAA'
          );
          expect(Notice.showNotice).toHaveBeenCalledWith(
            expect.objectContaining({ message: i18n.t('backup.heldUntilSignIn') })
          );
          expect(alert).not.toHaveBeenCalledWith(
            i18n.t('backup.notRestoredTitle'),
            expect.anything(),
            undefined,
            expect.anything()
          );
        });
      });

      describe('restoring from a WebDAV server typed in without leaving the last field', () => {
        async function typeServer(fields: { url?: string; user?: string; password?: string }) {
          await act(async () => {
            await fireEvent.press(screen.getByTestId('restore-chooser-webdav'));
          });
          if (fields.url !== undefined)
            await fireEvent.changeText(
              screen.getByLabelText(i18n.t('backup.serverUrl')),
              fields.url
            );
          if (fields.user !== undefined)
            await fireEvent.changeText(
              screen.getByLabelText(i18n.t('backup.username')),
              fields.user
            );
          if (fields.password !== undefined)
            await fireEvent.changeText(
              screen.getByLabelText(i18n.t('backup.password')),
              fields.password
            );
        }

        async function pressList() {
          await act(async () => {
            await fireEvent.press(screen.getByTestId('restore-chooser-list'));
          });
        }

        it('stores what the form shows and lists the server, on the first press and the second', async () => {
          const fetchMock = stubServer();
          const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
          await openChooser();
          await typeServer({ url: SERVER, user: 'rider', password: 'app-password' });

          await pressList();

          expect(getWebdavConfig()).toEqual({
            url: SERVER,
            username: 'rider',
            password: 'app-password',
          });
          expect(fetchMock).toHaveBeenCalledWith(
            `${SERVER}Veloq`,
            expect.objectContaining({ method: 'PROPFIND' })
          );
          expect(screen.getByTestId(`restore-chooser-entry-${BACKUP_ID}`)).toBeTruthy();
          expect(alert).not.toHaveBeenCalled();

          await pressList();

          const listings = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PROPFIND');
          expect(listings).toHaveLength(2);
          expect(screen.getByTestId(`restore-chooser-entry-${BACKUP_ID}`)).toBeTruthy();
          expect(alert).not.toHaveBeenCalled();
        });

        it('refuses an address that is neither http nor https', async () => {
          const fetchMock = stubServer();
          const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
          await openChooser();
          await typeServer({ url: 'ftp://cloud.example.com/dav/', user: 'rider', password: 'pw' });

          await pressList();

          expect(alert).toHaveBeenCalledWith(
            i18n.t('backup.notListedTitle'),
            i18n.t('backup.webdavSchemeRequired'),
            undefined,
            expect.anything()
          );
          expect(getWebdavConfig()).toBeNull();
          expect(fetchMock).not.toHaveBeenCalled();
        });
      });
    });
  });

  /**
   * Scenario: an athlete chose to set up intervals.icu and a Garmin key together, and the
   * intervals.icu sign-in has landed.
   * Expected behaviour: the key sheet opens once, the key is added through the connector, and
   * the intervals.icu token and its push registration are untouched.
   */
  describe('GarminSetupHost', () => {
    beforeEach(async () => {
      jest.clearAllMocks();
      await setPendingGarminSetup(false);
    });

    it('opens nothing when no choice was kept', async () => {
      signInWithIntervals();
      render(<GarminSetupHost />);
      await act(async () => {});
      expect(screen.queryByTestId('garmin-key-sheet')).toBeNull();
    });

    it('waits for the intervals.icu sign-in before opening', async () => {
      await setPendingGarminSetup(true);
      useAuthStore.setState({ isAuthenticated: false, authMethod: null } as never);
      render(<GarminSetupHost />);
      await act(async () => {});
      expect(screen.queryByTestId('garmin-key-sheet')).toBeNull();
      expect(await readPendingGarminSetup()).toBe(true);
    });

    it('connects the key beside the intervals.icu token and clears the choice', async () => {
      await setPendingGarminSetup(true);
      mockConnect.mockResolvedValue(GarminKeyStatus.Connected);
      signInWithIntervals();
      render(<GarminSetupHost />);
      await screen.findByTestId('garmin-key-sheet');

      fireEvent.changeText(screen.getByTestId('garmin-sheet-input'), 'pasted-key');
      await act(async () => {
        fireEvent.press(screen.getByTestId('garmin-sheet-connect'));
      });

      expect(mockConnect).toHaveBeenCalledWith('pasted-key');
      expect(setGarminCredentials).not.toHaveBeenCalled();
      expect(useAuthStore.getState()).toMatchObject({
        authMethod: 'oauth',
        accessToken: 'token-1',
      });
      await waitFor(async () => expect(await readPendingGarminSetup()).toBe(false));
      expect(screen.queryByTestId('garmin-key-sheet')).toBeNull();
    });

    it('keeps the sheet open and names the refusal when Garmin rejects the key', async () => {
      await setPendingGarminSetup(true);
      mockConnect.mockResolvedValue(GarminKeyStatus.Rejected);
      signInWithIntervals();
      render(<GarminSetupHost />);
      await screen.findByTestId('garmin-key-sheet');

      fireEvent.changeText(screen.getByTestId('garmin-sheet-input'), 'wrong');
      await act(async () => {
        fireEvent.press(screen.getByTestId('garmin-sheet-connect'));
      });

      expect(screen.getByTestId('garmin-sheet-error')).toBeTruthy();
      expect(await readPendingGarminSetup()).toBe(true);
    });

    it('skips without connecting and clears the choice', async () => {
      await setPendingGarminSetup(true);
      signInWithIntervals();
      render(<GarminSetupHost />);
      await screen.findByTestId('garmin-key-sheet');

      await act(async () => {
        fireEvent.press(screen.getByTestId('garmin-sheet-dismiss'));
      });

      expect(mockConnect).not.toHaveBeenCalled();
      expect(await readPendingGarminSetup()).toBe(false);
    });
  });

  describe('startRows', () => {
    it('lists the starts the engine answers, naming what each brings and when it alerts', () => {
      const rows = startRows(
        compareStartsAnswer(FfiSourceKind.HealthConnect),
        FfiSourceKind.HealthConnect
      );
      expect(rows.map((r) => r.start)).toEqual([
        FfiStart.Record,
        FfiStart.Intervals,
        FfiStart.Garmin,
        FfiStart.Files,
        FfiStart.PlatformStore,
      ]);
      const garmin = rows.find((r) => r.start === FfiStart.Garmin);
      expect(garmin?.notifyKey).toBe('login.compareNotifyOnOpen');
      expect(garmin?.kindKeys).not.toContain('login.compareKindCalendar');
      const intervals = rows.find((r) => r.start === FfiStart.Intervals);
      expect(intervals?.notifyKey).toBe('login.compareNotifyPush');
      expect(intervals?.kindKeys).toContain('login.compareKindCalendar');
    });

    it('names fitness for intervals.icu alone', () => {
      const rows = startRows(
        compareStartsAnswer(FfiSourceKind.HealthConnect),
        FfiSourceKind.HealthConnect
      );
      const naming = rows.filter((r) => r.kindKeys.includes('login.compareKindFitness'));
      expect(naming.map((r) => r.start)).toEqual([FfiStart.Intervals]);
    });

    it('keeps the write kind out of what a start brings and names it on its own line', () => {
      const rows = startRows(
        compareStartsAnswer(FfiSourceKind.HealthConnect),
        FfiSourceKind.HealthConnect
      );
      const intervals = rows.find((r) => r.start === FfiStart.Intervals);
      expect(intervals?.kindKeys).not.toContain('login.compareKindWriteBack');
      expect(intervals?.writeKey).toBe('login.compareWriteBack');
      const garmin = rows.find((r) => r.start === FfiStart.Garmin);
      expect(garmin?.writeKey).toBeUndefined();
    });

    it('names the platform store a phone has and lists none when it has none', () => {
      const ios = startRows(
        compareStartsAnswer(FfiSourceKind.AppleHealth),
        FfiSourceKind.AppleHealth
      );
      expect(ios.find((r) => r.start === FfiStart.PlatformStore)?.storeKey).toBe(
        'sources.kind.appleHealth'
      );
      const none = startRows(compareStartsAnswer(undefined), undefined);
      expect(none.some((r) => r.start === FfiStart.PlatformStore)).toBe(false);
    });
  });

  describe('filesSourceScreens', () => {
    beforeAll(() => {
      useVariant('@tanstack/react-query', 1);
      useVariant('@/features/auth/hooks/useApiKeyLogin', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/components/NextcloudQrScanner', 1);
      useVariant('@/shared/storage/cacheFiles', 1);
      useVariant('expo-file-system/legacy', 1);
      useVariant('react-i18next', 1);
      useVariant('@/features/auth/hooks/useOAuthLogin', 1);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/storage', 1);
      useVariant('@/features/settings/hooks/exportIndex', 1);
      useVariant('@/shared/app/useAthlete', 1);
    });

    /**
     * Scenario: an athlete with no account opens the app. The sign-in screen offers
     * to fill the library from files or to link a browser, and Settings > Account
     * offers the ways to add an account later.
     *
     * Expected behaviour: each sign-in entry starts the files source and names the
     * screen to open over the tabs, a files library signs out to the sign-in screen
     * with its library kept beside Delete library, and the connect rows keep the
     * files library: intervals.icu signs in from its row, Garmin opens the connector.
     */

    beforeEach(() => {
      takePostEntryRoute();
      useDebugStore.setState({ experimentalFeatures: {} });
      useAuthStore.setState({
        isLoading: false,
        isAuthenticated: false,
        isDemoMode: false,
        authMethod: null,
        athleteId: null,
      });
    });

    describe('the sign-in screen', () => {
      it('starts the files source from first paint, without opening the other ways', async () => {
        await render(<LoginScreen />);

        await act(async () => {
          fireEvent.press(screen.getByTestId('login-start-without-account-button'));
        });

        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          authMethod: 'files',
          athleteId: null,
        });
        expect(takePostEntryRoute()).toBe('/import-collection?pick=1');
      });

      it('enters files mode with the record screen as its landing for the recording start', async () => {
        await render(<LoginScreen />);

        await act(async () => {
          fireEvent.press(screen.getByTestId('login-record-start-button'));
        });

        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          authMethod: 'files',
          athleteId: null,
        });
        expect(takePostEntryRoute()).toBe('/record');
      });

      it('leads with Try demo above every start and keeps the rest behind Other ways in', async () => {
        await render(<LoginScreen />);

        const drawn = testIdsInOrder(screen.toJSON());
        const at = (id: string) => drawn.indexOf(id);
        for (const start of [
          'login-record-start-button',
          'login-oauth-button',
          'login-garmin-start-button',
          'login-start-without-account-button',
        ]) {
          expect(at('login-demo-button')).toBeGreaterThanOrEqual(0);
          expect(at('login-demo-button')).toBeLessThan(at(start));
        }
        for (const hidden of [
          'login-restore-button',
          'login-both-button',
          'login-link-browser-button',
          'login-create-account-button',
          'login-apikey-section',
        ]) {
          expect(screen.queryByTestId(hidden)).toBeNull();
        }

        await act(async () => {
          fireEvent.press(screen.getByTestId('login-other-ways-button'));
        });
        for (const reachable of [
          'login-restore-button',
          'login-both-button',
          'login-link-browser-button',
          'login-create-account-button',
          'login-apikey-section',
        ]) {
          expect(screen.getByTestId(reachable)).toBeTruthy();
        }
      });

      it('explains each start on its own tile, read aloud with it', async () => {
        await render(<LoginScreen />);

        const hints = [
          'login-oauth-button',
          'login-garmin-start-button',
          'login-start-without-account-button',
        ].map((id) => screen.getByTestId(id).props.accessibilityHint as string);
        for (const hint of hints) expect(hint).toBeTruthy();
        expect(new Set(hints).size).toBe(hints.length);
      });

      it('gives every start the engine lists a tile, and the health store one enters the library and asks for access', async () => {
        mockRequestStoreAccess.mockClear();
        await render(<LoginScreen />);
        const controls = [
          'login-record-start-button',
          'login-oauth-button',
          'login-garmin-start-button',
          'login-start-without-account-button',
          'login-store-start-button',
        ];
        for (const id of controls) expect(screen.getByTestId(id)).toBeTruthy();

        await act(async () => {
          fireEvent.press(screen.getByTestId('login-store-start-button'));
        });

        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          authMethod: 'files',
        });
        expect(mockRequestStoreAccess).not.toHaveBeenCalled();
        await act(async () => {
          useEngineStatus.getState().markEngineReady();
        });
        await waitFor(() => expect(mockRequestStoreAccess).toHaveBeenCalledTimes(1));
      });

      it('does not offer the watch start on iOS', async () => {
        const realOs = Platform.OS;
        Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
        try {
          await render(<LoginScreen />);
          expect(screen.queryByTestId('login-watch-start-button')).toBeNull();
        } finally {
          Object.defineProperty(Platform, 'OS', { value: realOs, configurable: true });
        }
      });

      describe('on Android', () => {
        const realOs = Platform.OS;
        beforeEach(() => {
          Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
          useEngineStatus.getState().markEngineReady();
        });
        afterEach(() => {
          Object.defineProperty(Platform, 'OS', { value: realOs, configurable: true });
          mockInstalled.mockImplementation(async () => true);
          mockRequestStoreAccess.mockImplementation(async () => true);
        });

        it('lists the health store start once the phone says it has Health Connect', async () => {
          await render(<LoginScreen />);
          expect(await screen.findByTestId('login-store-start-button')).toBeTruthy();
        });

        it('does not list the health store start on a phone without Health Connect', async () => {
          mockInstalled.mockImplementation(async () => false);
          await render(<LoginScreen />);
          await waitFor(() => expect(mockInstalled).toHaveBeenCalled());
          expect(screen.queryByTestId('login-store-start-button')).toBeNull();
        });

        it('starts a local library with watch import on and lands on the watch screen', async () => {
          await render(<LoginScreen />);

          await act(async () => {
            fireEvent.press(await screen.findByTestId('login-watch-start-button'));
          });

          expect(useAuthStore.getState()).toMatchObject({
            isAuthenticated: true,
            authMethod: 'files',
            athleteId: null,
          });
          await waitFor(() =>
            expect(useDebugStore.getState().experimentalFeatures.usbWatch).toBe(true)
          );
          expect(takePostEntryRoute()).toBe('/watch-import');
        });

        it('leaves the other starts working beside the watch start', async () => {
          await render(<LoginScreen />);
          await screen.findByTestId('login-watch-start-button');

          await act(async () => {
            fireEvent.press(screen.getByTestId('login-start-without-account-button'));
          });

          expect(takePostEntryRoute()).toBe('/import-collection?pick=1');
          expect(useDebugStore.getState().experimentalFeatures.usbWatch).toBeFalsy();
        });

        it('says so when the access request is refused', async () => {
          mockRequestStoreAccess.mockImplementation(async () => false);
          const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
          await render(<LoginScreen />);
          const start = await screen.findByTestId('login-store-start-button');
          await act(async () => {
            fireEvent.press(start);
          });
          await act(async () => {
            useEngineStatus.getState().markEngineReady();
          });
          await waitFor(() => expect(alert).toHaveBeenCalled());
          expect(alert.mock.calls[0][0]).toBe('sources.accessRefused');
          alert.mockRestore();
        });

        it('says so, without an unhandled rejection, when the access request throws', async () => {
          mockRequestStoreAccess.mockImplementation(async () => {
            throw new Error('denied');
          });
          jest.spyOn(console, 'warn').mockImplementation(() => {});
          const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
          await render(<LoginScreen />);
          const start = await screen.findByTestId('login-store-start-button');
          await act(async () => {
            fireEvent.press(start);
          });
          await act(async () => {
            useEngineStatus.getState().markEngineReady();
          });
          await waitFor(() => expect(alert).toHaveBeenCalled());
          expect(alert.mock.calls[0][0]).toBe('errorState.defaultTitle');
          alert.mockRestore();
        });
      });

      it('sets up both by keeping the choice and running the intervals.icu sign-in', async () => {
        await render(<LoginScreen />);
        await act(async () => {
          fireEvent.press(screen.getByTestId('login-other-ways-button'));
        });
        await act(async () => {
          fireEvent.press(screen.getByTestId('login-both-button'));
        });

        expect(await readPendingGarminSetup()).toBe(true);
        expect(mockHandleOAuthLogin).toHaveBeenCalledTimes(1);
      });

      it('clears the kept choice when only intervals.icu is chosen', async () => {
        await setPendingGarminSetup(true);
        await render(<LoginScreen />);
        await act(async () => {
          fireEvent.press(screen.getByTestId('login-oauth-button'));
        });

        expect(await readPendingGarminSetup()).toBe(false);
      });

      it('offers the computer import beside the files start, with the other ways collapsed, and asks for its screen', async () => {
        await render(<LoginScreen />);
        expect(screen.queryByTestId('login-restore-button')).toBeNull();
        await act(async () => {
          fireEvent.press(screen.getByTestId('login-other-ways-button'));
        });
        await act(async () => {
          fireEvent.press(screen.getByTestId('login-link-browser-button'));
        });

        expect(useAuthStore.getState().authMethod).toBe('files');
        expect(takePostEntryRoute()).toBe('/linked-devices');
      });
    });

    describe('Settings > Account in a files library', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      beforeEach(() => {
        useAuthStore.getState().enterFilesMode();
        jest
          .mocked(settings.getAccountScreenData)
          .mockImplementation((offers) => accountScreen(offers, [provider(FfiSourceKind.Files)]));
      });

      it('offers a sign-out that keeps the library beside Delete library', async () => {
        await render(<AccountScreen />);

        expect(screen.getByTestId('settings-logout-button')).toBeTruthy();
        expect(screen.getByTestId('settings-logout-clear-button')).toBeTruthy();
        expect(screen.getByText('settings.deleteLibrary')).toBeTruthy();
      });

      it('draws both rows after the sources card, outside the profile card, each saying what it keeps or deletes', async () => {
        await render(<AccountScreen />);

        const profile = within(screen.getByTestId('settings-profile-section'));
        expect(profile.queryByTestId('settings-logout-button')).toBeNull();
        expect(profile.queryByTestId('settings-logout-clear-button')).toBeNull();

        const drawn = testIdsInOrder(screen.toJSON());
        expect(drawn.indexOf('settings-logout-button')).toBeGreaterThan(
          drawn.indexOf('sources-screen')
        );
        expect(
          within(screen.getByTestId('settings-library-actions')).getByTestId(
            'settings-logout-clear-button'
          )
        ).toBeTruthy();
        expect(screen.getByTestId('settings-logout-subtitle')).toHaveTextContent(
          'settings.signOutKeeps'
        );
        expect(screen.getByTestId('settings-logout-clear-subtitle')).toHaveTextContent(
          'settings.deleteLibraryDeletes'
        );
      });

      it('signs out to the sign-in screen without the wipe, and the library stays on the phone', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        try {
          await render(<AccountScreen />);

          fireEvent.press(screen.getByTestId('settings-logout-button'));
          const buttons = alert.mock.calls[0][2];
          await act(async () => {
            buttons?.find((b) => b.style === 'destructive')?.onPress?.();
          });

          await waitFor(() =>
            expect(useAuthStore.getState()).toMatchObject({
              isAuthenticated: false,
              authMethod: null,
            })
          );
          expect(clearAccountData).not.toHaveBeenCalled();
        } finally {
          alert.mockRestore();
        }
      });

      it('offers one Add a source row, with no connect row of its own, that opens the sheet', async () => {
        await render(<AccountScreen />);

        expect(screen.queryByTestId('source-add-intervals')).toBeNull();
        expect(screen.queryByTestId('source-add-garmin')).toBeNull();
        fireEvent.press(screen.getByTestId('sources-add'));

        expect(navigateTo).toHaveBeenCalledWith('/sheets/add-source');
        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          authMethod: 'files',
        });
      });

      it('opens the Garmin section collapsed when the sign-in screen is reached any other way', async () => {
        useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
        await render(<LoginScreen />);

        expect(screen.queryByTestId('login-garmin-input')).toBeNull();
      });

      it('keeps every other account its plain sign-out', async () => {
        useAuthStore.setState({ authMethod: 'apiKey', isAuthenticated: true, athleteId: 'i1' });
        jest
          .mocked(settings.getAccountScreenData)
          .mockImplementation((offers) =>
            accountScreen(offers, [provider(FfiSourceKind.Intervals)])
          );
        await render(<AccountScreen />);

        expect(screen.getByTestId('settings-logout-button')).toBeTruthy();
      });
    });
  });

  describe('loginErrorInView', () => {
    beforeAll(() => {
      useVariant('@tanstack/react-query', 0);
      useVariant('@/features/auth/hooks/useApiKeyLogin', 2);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/components/NextcloudQrScanner', 1);
      useVariant('@/shared/storage/cacheFiles', 1);
      useVariant('expo-file-system/legacy', 1);
      useVariant('react-i18next', 2);
      useVariant('@/features/auth/hooks/useOAuthLogin', 2);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/features/settings/hooks/exportIndex', 1);
      useVariant('@/shared/app/useAthlete', 0);
    });

    /**
     * Scenario: the athlete opens the other ways to sign in, taps connect with an API key and the
     * server refuses the key. A failed OAuth or demo start is a card-level error.
     *
     * Expected behaviour: an API key refusal sits beside its own field, where the athlete is
     * looking, and the card does not scroll. A card-level error sits at the top of the card, so
     * the screen scrolls back to it. An error above the fold is an error nobody sees.
     */

    // The engine is closed at the login screen on a cold start, so identity comes
    // from the AsyncStorage mirror. That is the shape SB10 left behind.

    beforeEach(() => {
      scrollTo.mockClear();
      jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(scrollTo);
    });

    describe('a card-level login error', () => {
      it('scrolls the screen back to the top so the error is in view', async () => {
        await render(<LoginScreen />);

        await act(() => reportCardError?.('Sign in failed. Please try again.'));

        expect(screen.getByTestId('login-error-text')).toBeTruthy();
        expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
      });

      it('does not scroll when there is no error', async () => {
        await render(<LoginScreen />);

        await act(() => reportCardError?.('Sign in failed. Please try again.'));
        scrollTo.mockClear();
        await act(() => reportCardError?.(null));

        expect(scrollTo).not.toHaveBeenCalled();
      });
    });

    describe('an API key refusal', () => {
      it('shows beside the API key field and leaves the card top alone', async () => {
        await render(<LoginScreen />);
        await act(async () => {
          fireEvent.press(screen.getByTestId('login-other-ways-button'));
        });

        await act(() => reportApiKeyError?.('Invalid API key'));

        expect(screen.getByTestId('login-apikey-error')).toBeTruthy();
        expect(screen.queryByTestId('login-error-text')).toBeNull();
        expect(scrollTo).not.toHaveBeenCalled();
      });
    });

    describe('a held API key notice', () => {
      afterEach(() => {
        mockHeldKeyNotice = null;
      });

      it('stays on screen with its discard button when a card-level error shows', async () => {
        mockHeldKeyNotice = 'login.queuedOffline';
        await render(<LoginScreen />);

        await act(() => reportCardError?.('Sign in failed. Please try again.'));

        expect(screen.getByTestId('login-error-text')).toBeTruthy();
        expect(screen.getByTestId('login-queued-text')).toBeTruthy();
        expect(screen.getByTestId('login-discard-queued-key')).toBeTruthy();
      });
    });
  });

  describe('loginSessionExpiryNotice', () => {
    beforeAll(() => {
      useVariant('@tanstack/react-query', 0);
      useVariant('@/features/auth/hooks/useApiKeyLogin', 0);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/components/NextcloudQrScanner', 1);
      useVariant('@/shared/storage/cacheFiles', 1);
      useVariant('expo-file-system/legacy', 1);
      useVariant('react-i18next', 2);
      useVariant('@/features/auth/hooks/useOAuthLogin', 3);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/features/settings/hooks/exportIndex', 1);
      useVariant('@/shared/app/useAthlete', 0);
    });

    /**
     * Scenario: an OAuth token expires or is revoked, so the athlete is dropped
     * back to the login screen with a full database still on the device.
     *
     * Expected behaviour: the expiry is not dressed as a login failure. It gets
     * its own notice, that notice says the activities, sections and settings are
     * still here, and it names the athlete a sign-in will restore. A genuine
     * login failure keeps the red error slot to itself.
     */

    // The binding registers a TurboModule at import time. A hook on this screen's
    // import path compares against one of its generated enums, so the stub is the
    // module here.

    // The engine is closed at the login screen on a cold start, so identity comes
    // from the AsyncStorage mirror. That is the shape SB10 left behind.

    beforeEach(async () => {
      reportLoginError = null;
      useAuthStore.setState({ sessionExpired: null, expiredAthleteId: null });
      await forgetLibraryIdMirror();
    });

    /**
     * The screen reads the cached athlete id before it can name anyone, so the
     * notice arrives on the microtask that read resolves on. Flushing it is
     * deterministic; polling for it with `waitFor` made the assertion a race
     * against however busy the machine was.
     */

    describe('a signed-out session', () => {
      it('does not use the login failure slot', async () => {
        await keptLibraryOf(ATHLETE);
        await showExpiry();

        expect(screen.queryByTestId('login-error-text')).toBeNull();
      });

      it('clears the flag so a later visit to the screen is clean', async () => {
        await keptLibraryOf(ATHLETE);
        await showExpiry();

        expect(useAuthStore.getState().sessionExpired).toBeNull();

        await screen.unmount();
        await render(<LoginScreen />);
        await settle();
        expect(screen.queryByTestId('login-session-notice')).toBeNull();
      });
    });

    describe('a login failure', () => {
      it('keeps the red error slot to itself', async () => {
        await keptLibraryOf(ATHLETE);
        await render(<LoginScreen />);

        await act(() => reportLoginError?.('Sign in failed. Please try again.'));

        expect(screen.getByTestId('login-error-text')).toHaveTextContent(
          'Sign in failed. Please try again.'
        );
        expect(screen.queryByTestId('login-session-notice')).toBeNull();
      });

      it('takes the slot back from a notice that came first', async () => {
        await keptLibraryOf(ATHLETE);
        await showExpiry();

        await act(() => reportLoginError?.('Sign in failed. Please try again.'));

        expect(screen.queryByTestId('login-session-notice')).toBeNull();
        expect(screen.getByTestId('login-error-text')).toHaveTextContent(
          'Sign in failed. Please try again.'
        );
      });

      it('does not survive an expiry that arrives after it', async () => {
        await keptLibraryOf(ATHLETE);
        await render(<LoginScreen />);
        await act(() => reportLoginError?.('Sign in failed. Please try again.'));

        await act(() => useAuthStore.setState({ sessionExpired: 'signed_out' }));
        await settle();

        expect(screen.getByTestId('login-session-notice')).toBeTruthy();
        expect(screen.queryByTestId('login-error-text')).toBeNull();
      });
    });
  });
});
