import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import LoginScreen from '@/app/login';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { initialiseI18n, i18n } from '@/i18n';
import { StyleSheet, Alert, Platform, ScrollView } from 'react-native';
import { layout } from '@/theme/layout';
import * as Notice from '@/shared/ui/Notice';
import * as FileSystem from 'expo-file-system/legacy';
import {
  clearWebdavConfig,
  getWebdavConfig,
} from '@/features/settings/lib/autobackup/webdavConfig';
import { ScreenScrollView } from '@/shared/ui/ScreenScrollView';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('@/shared/app/NetworkContext', () => ({
  useNetwork: () => ({ isOnline: true }),
  useIsOnline: () => true,
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ clear: jest.fn() }),
}));
jest.mock('@/features/auth/hooks/useApiKeyLogin', () => ({
  useApiKeyLogin: () => ({ handleApiKeyLogin: jest.fn(), isApiKeyLoading: false }),
}));
// The engine is closed on the login screen, so no record can be placed yet.
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => null,
  isEngineReady: () => false,
  getNativeModule: () => null,
}));
jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));
jest.mock('@/shared/storage/cacheFiles', () => ({
  ...jest.requireActual('@/shared/storage/cacheFiles'),
  restoreCopyUri: async (name: string) => `file:///cache/restores/${name}`,
}));
jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  // The server's archive, as its first base64 characters: a zip's PK header.
  downloadAsync: jest.fn(async (_url: string, dest: string) => {
    mockFiles.set(dest, 'UEsDBBQAAAAIAA');
    return { status: 200 };
  }),
  readAsStringAsync: jest.fn(async (uri: string) => mockFiles.get(uri) ?? ''),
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
}));

type Slop = { top?: number; bottom?: number; left?: number; right?: number } | undefined;

function reach(node: { props: { style?: unknown; hitSlop?: Slop } }) {
  const resolved =
    typeof node.props.style === 'function'
      ? (node.props.style as (state: { pressed: boolean }) => unknown)({ pressed: false })
      : node.props.style;
  const style = StyleSheet.flatten(resolved as never) as { minHeight?: number; height?: number };
  const slop = node.props.hitSlop;
  return {
    height:
      Math.max(style.height ?? 0, style.minHeight ?? 0) + (slop?.top ?? 0) + (slop?.bottom ?? 0),
  };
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

/** A WebDAV server holding one backup and its metadata sidecar. */
function stubServer() {
  const listing =
    '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' +
    '<d:response><d:href>/remote.php/dav/files/rider/Veloq/</d:href></d:response>' +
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

/**
 * Scenario: an athlete signed out on the login screen, before or after turning the Garmin
 * experimental switch on.
 *
 * Expected behaviour: with the switch off the screen names no Garmin and mounts no Garmin form;
 * with it on, the Garmin-only form is there.
 */
describe('loginGarminExperimental', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('the Garmin-only sign-in', () => {
    it('is absent while the Garmin switch is off', async () => {
      useDebugStore.setState({ experimentalFeatures: {} });
      await render(<LoginScreen />);
      expect(screen.queryByTestId('login-garmin-section')).toBeNull();
      expect(screen.queryByText(/garmin/i)).toBeNull();
    });

    it('is present while the Garmin switch is on', async () => {
      await act(async () => {
        useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
      });
      await render(<LoginScreen />);
      await act(async () => {
        fireEvent.press(screen.getByTestId('login-other-ways-button'));
      });
      expect(screen.getByTestId('login-garmin-section')).toBeTruthy();
    });
  });
});

/**
 * Scenario: the login screen's standalone links, drawn at caption and small
 * body size beside a separator or above a field.
 *
 * Expected behaviour: each link's drawn height plus its hit slop reaches
 * `layout.minTapTarget`.
 */
vaultDescribe('loginLinkTargets', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  vaultDescribe('the login screen links', () => {
    it('holds each standalone link to the tap-target floor', () => {
      render(<LoginScreen />);

      for (const label of [
        i18n.t('about.veloqPrivacy'),
        i18n.t('login.privacyPolicy'),
        i18n.t('login.termsOfService'),
      ]) {
        expect(reach(screen.getByLabelText(label)).height).toBeGreaterThanOrEqual(
          layout.minTapTarget
        );
      }
    });

    it('keeps the intervals.icu group whole, so its links wrap only as a unit', () => {
      render(<LoginScreen />);

      expect(screen.getByTestId('login-intervals-links')).toHaveStyle({ flexWrap: 'nowrap' });
    });
  });
});

/**
 * Scenario: a signed-out athlete opens the sign-in screen for the first time.
 *
 * Expected behaviour: OAuth, Start without an account and Try demo are the sign-in buttons on
 * first paint. Restore, the API key and Garmin sit behind one row and mount only once it is pressed.
 */
vaultDescribe('loginOtherWays', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    useDebugStore.setState({ experimentalFeatures: {} });
  });

  vaultDescribe('the sign-in screen', () => {
    it('shows OAuth, the files start and demo on first paint, with the other ways behind one row', async () => {
      render(<LoginScreen />);

      expect(screen.getByTestId('login-oauth-button')).toBeTruthy();
      expect(screen.getByTestId('login-start-without-account-button')).toBeTruthy();
      expect(screen.getByTestId('login-demo-button')).toBeTruthy();
      expect(screen.getByTestId('login-other-ways-button')).toBeTruthy();
      expect(screen.queryByTestId('login-restore-button')).toBeNull();
      expect(screen.queryByTestId('login-apikey-section')).toBeNull();
      expect(screen.queryByTestId('login-apikey-input')).toBeNull();
    });

    it('mounts the other ways once the row is pressed', async () => {
      render(<LoginScreen />);

      await act(async () => {
        fireEvent.press(screen.getByTestId('login-other-ways-button'));
      });

      expect(screen.getByTestId('login-restore-button')).toBeTruthy();
      expect(screen.getByTestId('login-apikey-input')).toBeTruthy();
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
    vaultIt('offers a file and a WebDAV server', async () => {
      await openChooser();

      expect(screen.getByTestId('restore-chooser-file')).toBeTruthy();
      expect(screen.getByTestId('restore-chooser-webdav')).toBeTruthy();
    });

    vaultIt('names no device backup on Android, where the app carries nothing in it', async () => {
      const os = Platform.OS;
      Platform.OS = 'android';
      try {
        await openChooser();

        expect(screen.queryByTestId('restore-chooser-device-backup')).toBeNull();
        expect(screen.getByTestId('restore-chooser-file')).toBeTruthy();
      } finally {
        Platform.OS = os;
      }
    });

    vaultIt(
      'keeps the API key form and the inline WebDAV form on the scroll view that clears the keyboard',
      async () => {
        await openChooser();
        await act(async () => {
          await fireEvent.press(screen.getByTestId('restore-chooser-webdav'));
        });
        const scroll = within(screen.UNSAFE_getByType(ScreenScrollView));

        expect(scroll.getByTestId('login-apikey-section')).toBeTruthy();
        expect(scroll.getByLabelText(i18n.t('backup.password'))).toBeTruthy();
        expect(screen.UNSAFE_getAllByType(ScrollView)[0]?.props.keyboardShouldPersistTaps).toBe(
          'handled'
        );
      }
    );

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
      expect(mockFiles.get('file:///docs/veloq-held-import.zip')).toBe('UEsDBBQAAAAIAA');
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
        await fireEvent.changeText(screen.getByLabelText(i18n.t('backup.serverUrl')), fields.url);
      if (fields.user !== undefined)
        await fireEvent.changeText(screen.getByLabelText(i18n.t('backup.username')), fields.user);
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

    vaultIt('names the missing field rather than calling the destination unavailable', async () => {
      const fetchMock = stubServer();
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
      await openChooser();
      await typeServer({ url: SERVER, user: 'rider' });

      await pressList();

      const missing = i18n.t('backup.fillField', { field: i18n.t('backup.password') });
      expect(missing).not.toBe('backup.fillField');
      expect(alert).toHaveBeenCalledWith(
        i18n.t('backup.notListedTitle'),
        missing,
        undefined,
        expect.anything()
      );
      expect(alert).not.toHaveBeenCalledWith(
        expect.anything(),
        i18n.t('backup.destinationUnavailable'),
        undefined,
        expect.anything()
      );
      expect(getWebdavConfig()).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    vaultIt('asks for every field when none is filled in', async () => {
      stubServer();
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
      await openChooser();
      await typeServer({});

      await pressList();

      expect(alert).toHaveBeenCalledWith(
        i18n.t('backup.notListedTitle'),
        i18n.t('backup.fillAllFields'),
        undefined,
        expect.anything()
      );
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

  describe('the login screen', () => {
    vaultIt('opens on its title as a heading', async () => {
      await render(<LoginScreen />);

      expect(screen.getByRole('header', { name: i18n.t('login.title') })).toBeTruthy();
    });
  });
});
