import React, { createRef } from 'react';
import { fireEvent, render, screen, act, waitFor } from '@testing-library/react-native';
import { WebdavSheet } from '@/features/settings/components/WebdavSheet';
import {
  WebdavConfigForm,
  type WebdavConfigFormHandle,
} from '@/features/settings/components/WebdavConfigForm';
import { ApiKeyLoginForm } from '@/features/auth/components/ApiKeyLoginForm';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { AccessibilityInfo, Alert, Platform, Modal, TextInput } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { ManualEntryForm } from '@/features/recording/components/ManualEntryForm';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/features/settings/components/NextcloudQrScanner', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/NextcloudQrScanner',
    [
      () => ({
        NextcloudQrScanner: () => null,
      }),
      () => jest.requireActual('@/features/settings/components/NextcloudQrScanner'),
      () => ({
        NextcloudQrScanner: ({ onScanned }: { onScanned: (login: unknown) => void }) => {
          const { Pressable: P, Text: T } = jest.requireActual('react-native');
          const { parseNextcloudLogin } = jest.requireActual(
            '@/features/settings/lib/autobackup/nextcloudLogin'
          );
          return (
            <P
              onPress={() =>
                onScanned(
                  parseNextcloudLogin('nc://login/user:a b&password:p&server:https://x.example/')
                )
              }
            >
              <T>scan code</T>
            </P>
          );
        },
      }),
      () => ({
        NextcloudQrScanner: ({ onEnterDetails }: { onEnterDetails: () => void }) => {
          const { Pressable: P, Text: T } = jest.requireActual('react-native');
          return (
            <P onPress={onEnterDetails}>
              <T>enter details</T>
            </P>
          );
        },
      }),
    ]
  )
);

jest.mock('@/features/settings/lib/autobackup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/settings/lib/autobackup', [
    () => ({
      getWebdavConfig: () => ({
        url: 'https://files.example.org/remote.php/dav',
        username: 'heron',
        password: 'reed-marsh-wader',
      }),
      setWebdavConfig: jest.fn(),
      clearWebdavConfig: jest.fn(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => mockStored,
      setWebdavConfig: (...args: unknown[]) => mockSave(...args),
      clearWebdavConfig: () => mockClear(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => mockStoredWebdavDraft,
      setWebdavConfig: (...args: unknown[]) => mockSave(...args),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: (...args: unknown[]) => mockTest(...args),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => mockStoredWebdavPlainHttpWarning,
      setWebdavConfig: (...args: unknown[]) =>
        (mockSaveWebdavPlainHttpWarning as (...a: unknown[]) => unknown)(...args),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: jest.requireActual('@/features/settings/lib/autobackup/webdavConfig')
        .webdavUrlProblem,
    }),
    () => ({
      getWebdavConfig: () => mockStoredWebdavRemoveAfterSave,
      setWebdavConfig: (...args: Parameters<typeof mockSaveWebdavRemoveAfterSave>) =>
        mockSaveWebdavRemoveAfterSave(...args),
      clearWebdavConfig: () => mockClearWebdavRemoveAfterSave(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => null,
      setWebdavConfig: (...args: unknown[]) => mockSave(...args),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => ({
        url: 'https://files.example.org/dav/',
        username: 'keeper',
        password: 'lighthouse',
      }),
      setWebdavConfig: jest.fn(async () => {}),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: () => mockTest(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => null,
      setWebdavConfig: jest.fn(),
      clearWebdavConfig: jest.fn(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => ({
        url: 'https://cloud.example.org/dav/',
        username: 'keeper',
        password: 'lantern',
      }),
      setWebdavConfig: jest.fn(async () => {}),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: jest.fn(async () => ({ kind: 'ok' })),
      webdavUrlProblem: () => null,
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({
      useTheme: () => ({ isDark: false, colors: { text: '#18181B', textSecondary: '#52525B' } }),
    }),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [() => jest.requireActual('@/shared/app/navigation'), () => ({ navigateTo: jest.fn() })],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup/backends/carriers', () => ({
  backupCarriers: [
    { id: 'alpha', takes: () => true, isAvailable: async () => true, putObject: async () => {} },
  ],
}));
jest.mock('@/features/settings/lib/autobackup/autoBackup', () => ({
  sendHeldObjects: jest.fn(),
}));

type StoredConfig = { url: string; username: string; password: string; plainLan: boolean };

let mockStored: StoredConfig | null = null;

const mockSave = jest.fn();

const mockClear = jest.fn(async () => {
  mockStored = null;
});

const storedServer: StoredConfig = {
  url: 'https://x.example/dav/',
  username: 'keeper',
  password: 'lighthouse',
  plainLan: false,
};

async function renderWithFieldsCleared(stored: StoredConfig | null) {
  mockStored = stored;
  const ref = createRef<WebdavConfigFormHandle>();
  await render(<WebdavConfigForm ref={ref} onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
  await fireEvent.changeText(screen.getByTestId('backup-webdav-url'), '');
  await fireEvent.changeText(screen.getByTestId('backup-webdav-username'), '');
  await fireEvent.changeText(screen.getByTestId('backup-webdav-password'), '');
  return ref;
}

const stored = { url: 'https://old.example/dav/', username: 'keeper', password: 'lighthouse' };

let mockStoredWebdavDraft: typeof stored | null = null;

const mockTest = jest.fn();

function typeDraft() {
  fireEvent.changeText(screen.getByTestId('backup-webdav-url'), 'https://x.example/dav/');
  fireEvent.changeText(screen.getByTestId('backup-webdav-username'), 'keeper');
  fireEvent.changeText(screen.getByTestId('backup-webdav-password'), 'lighthouse');
}

const mockSaveWebdavPlainHttpWarning = jest.fn(async () => {});

let mockStoredWebdavPlainHttpWarning: { url: string; username: string; password: string } | null =
  null;

const WARNING = 'backup.webdavPlainHttpWarning';

async function typeInto(testID: string, value: string) {
  await fireEvent.changeText(screen.getByTestId(testID), value);
}

type StoredConfigWebdavRemoveAfterSave = { url: string; username: string; password: string };

let mockStoredWebdavRemoveAfterSave: StoredConfigWebdavRemoveAfterSave | null = null;

const mockSaveWebdavRemoveAfterSave = jest.fn(
  async (url: string, username: string, password: string) => {
    mockStoredWebdavRemoveAfterSave = { url, username, password };
  }
);

const mockClearWebdavRemoveAfterSave = jest.fn(async () => {
  mockStoredWebdavRemoveAfterSave = null;
});

const originalOS = Platform.OS;

let announce: jest.SpyInstance;

function liveRegionOf(node: ReactTestInstance): string | undefined {
  for (let at: ReactTestInstance | null = node; at; at = at.parent) {
    if (at.props.accessibilityLiveRegion) return at.props.accessibilityLiveRegion;
  }
  return undefined;
}

let focus: jest.SpyInstance;

async function openScannerThenEnterDetails() {
  const tree = await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
  await fireEvent.press(tree.getByText('backup.scanNextcloudQr'));
  expect(tree.UNSAFE_getByType(Modal).props.visible).toBe(true);
  await fireEvent.press(tree.getByText('enter details'));
  expect(tree.UNSAFE_getByType(Modal).props.visible).toBe(false);
  return tree;
}

afterAll(settleVariants);

describe('WebdavConfigForm', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/settings/components/NextcloudQrScanner', 0);
    useVariant('@/features/settings/lib/autobackup', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('WebdavConfigForm', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/settings/components/NextcloudQrScanner', 0);
      useVariant('@/features/settings/lib/autobackup', 0);
      useVariant('@/shared/app', 0);
    });

    describe('credentialFields', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/features/settings/components/NextcloudQrScanner', 0);
        useVariant('@/features/settings/lib/autobackup', 0);
        useVariant('@/shared/app', 0);
      });

      /**
       * Scenario: an athlete restores onto a new phone, or signs in with an API key
       * kept in a password manager.
       *
       * Expected behaviour: every credential field declares its purpose to both
       * platforms' autofill, so the server, username and password are offered and
       * stored as one login. A secret field can be revealed to check a paste before
       * it is sent, and return on the key field connects.
       */

      describe('the WebDAV form', () => {
        vaultIt(
          'declares the server, username and password to autofill on both platforms',
          async () => {
            await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);

            const url = screen.getByTestId('backup-webdav-url');
            expect(url.props.textContentType).toBe('URL');
            expect(url.props.autoComplete).toBe('url');

            const username = screen.getByTestId('backup-webdav-username');
            expect(username.props.textContentType).toBe('username');
            expect(username.props.autoComplete).toBe('username');

            const password = screen.getByTestId('backup-webdav-password');
            expect(password.props.textContentType).toBe('password');
            expect(password.props.autoComplete).toBe('current-password');
          }
        );

        vaultIt('reveals the password and hides it again', async () => {
          await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
          expect(screen.getByTestId('backup-webdav-password').props.secureTextEntry).toBe(true);

          const toggle = screen.getByTestId('backup-webdav-password-reveal');
          expect(toggle.props.accessibilityRole).toBe('button');
          expect(toggle.props.accessibilityLabel).toBe('common.showPassword');
          expect(toggle.props.accessibilityState).toMatchObject({ selected: false });

          await fireEvent.press(toggle);
          expect(screen.getByTestId('backup-webdav-password').props.secureTextEntry).toBe(false);
          const shown = screen.getByTestId('backup-webdav-password-reveal');
          expect(shown.props.accessibilityLabel).toBe('common.hidePassword');
          expect(shown.props.accessibilityState).toMatchObject({ selected: true });

          await fireEvent.press(shown);
          expect(screen.getByTestId('backup-webdav-password').props.secureTextEntry).toBe(true);
        });
      });

      describe('the API key form', () => {
        async function renderOpen(onLogin = jest.fn(async () => {})) {
          await render(
            <ApiKeyLoginForm
              onLogin={onLogin}
              isLoading={false}
              disabled={false}
              onOpenDeveloperSettings={jest.fn()}
              prefillApiKey="kestrel-key"
            />
          );
          return onLogin;
        }

        vaultIt('declares the key as a password so a manager can store and refill it', async () => {
          await renderOpen();
          const input = screen.getByTestId('login-apikey-input');
          expect(input.props.textContentType).toBe('password');
          expect(input.props.autoComplete).toBe('password');
        });

        vaultIt('reveals the key so a paste can be checked before connecting', async () => {
          await renderOpen();
          expect(screen.getByTestId('login-apikey-input').props.secureTextEntry).toBe(true);

          const toggle = screen.getByTestId('login-apikey-input-reveal');
          expect(toggle.props.accessibilityRole).toBe('button');
          expect(toggle.props.accessibilityLabel).toBe('common.showPassword');
          expect(toggle.props.accessibilityState).toMatchObject({ selected: false });

          await fireEvent.press(toggle);
          expect(screen.getByTestId('login-apikey-input').props.secureTextEntry).toBe(false);
          const shown = screen.getByTestId('login-apikey-input-reveal');
          expect(shown.props.accessibilityLabel).toBe('common.hidePassword');
          expect(shown.props.accessibilityState).toMatchObject({ selected: true });
        });

        it('connects from the return key', async () => {
          const onLogin = await renderOpen();
          const input = screen.getByTestId('login-apikey-input');
          expect(input.props.returnKeyType).toBe('go');

          await fireEvent(input, 'submitEditing');

          expect(onLogin).toHaveBeenCalledWith('kestrel-key');
        });

        it('does not connect from return with an empty field, as the button does not', async () => {
          const onLogin = await renderOpen();
          await fireEvent.changeText(screen.getByTestId('login-apikey-input'), '   ');

          await fireEvent(screen.getByTestId('login-apikey-input'), 'submitEditing');

          expect(onLogin).not.toHaveBeenCalled();
        });
      });
    });

    describe('webdavClearedFormOverStored', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/features/settings/components/NextcloudQrScanner', 0);
        useVariant('@/features/settings/lib/autobackup', 1);
        useVariant('@/shared/app', 1);
      });

      /**
       * Scenario: a WebDAV server is stored, and the athlete clears all three fields of the form. The
       * form reads blank while the stored server stays in use.
       *
       * Expected behaviour: committing the cleared form refuses, and neither the stored details nor
       * the stored server change. A form with nothing stored and nothing filled in still answers empty.
       */

      beforeEach(() => {
        mockStored = null;
        mockSave.mockClear();
        mockClear.mockClear();
      });

      it('refuses a cleared form over a stored server, and leaves the server stored', async () => {
        const ref = await renderWithFieldsCleared(storedServer);

        const first = await act(() => ref.current!.commit());
        const second = await act(() => ref.current!.commit({ required: true }));

        expect(first).toEqual({ kind: 'refused', message: 'backup.webdavRemoveFirst' });
        expect(second).toEqual({ kind: 'refused', message: 'backup.webdavRemoveFirst' });
        expect(mockStored).toEqual(storedServer);
        expect(mockSave).not.toHaveBeenCalled();
        expect(mockClear).not.toHaveBeenCalled();
      });

      vaultIt('answers empty for a cleared form when nothing is stored', async () => {
        const ref = await renderWithFieldsCleared(null);

        expect(await act(() => ref.current!.commit())).toEqual({ kind: 'empty' });
        expect(mockSave).not.toHaveBeenCalled();
      });
    });

    describe('webdavDraft', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/features/settings/components/NextcloudQrScanner', 0);
        useVariant('@/features/settings/lib/autobackup', 2);
        useVariant('@/shared/app', 1);
      });

      /**
       * Scenario: the athlete edits the WebDAV server fields, then presses Done,
       * presses Cancel or tests the connection, with a server already stored or not.
       *
       * Expected behaviour: a field's blur stores nothing, the fields are a draft
       * until Done, Done stores the complete details once, Cancel puts back the
       * stored details without storing anything, and Test Connection checks the
       * draft without storing it.
       */

      beforeEach(() => {
        mockStoredWebdavDraft = null;
        mockSave.mockReset();
        mockSave.mockResolvedValue(undefined);
        mockTest.mockReset();
        mockTest.mockResolvedValue({ kind: 'ok' });
      });

      it('stores nothing when a field loses focus', () => {
        const onConfigChange = jest.fn();
        render(<WebdavConfigForm onConfigChange={onConfigChange} onRemoved={jest.fn()} />);
        typeDraft();
        fireEvent(screen.getByTestId('backup-webdav-password'), 'blur');

        expect(mockSave).not.toHaveBeenCalled();
        expect(onConfigChange).not.toHaveBeenCalled();
      });

      it('stores the complete details once when Done is pressed', async () => {
        const onConfigChange = jest.fn();
        render(<WebdavConfigForm onConfigChange={onConfigChange} onRemoved={jest.fn()} />);
        typeDraft();
        fireEvent.press(screen.getByTestId('backup-webdav-done'));

        await waitFor(() =>
          expect(mockSave).toHaveBeenCalledWith('https://x.example/dav/', 'keeper', 'lighthouse')
        );
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(onConfigChange).toHaveBeenCalledTimes(1);
      });

      it('shows the health backup notice once the server is stored', async () => {
        const { settings, FfiSourceKind } = jest.requireMock('veloqrs');
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        settings.healthBackupNoticeOwed.mockImplementation(() => [FfiSourceKind.HealthConnect]);
        render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        typeDraft();
        expect(alert).not.toHaveBeenCalled();
        fireEvent.press(screen.getByTestId('backup-webdav-done'));

        await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
        expect(alert.mock.calls[0]?.[0]).toBe('sources.healthBackupTitle');
        settings.healthBackupNoticeOwed.mockImplementation(() => []);
        alert.mockRestore();
      });

      it('writes the typed server through the sheet and leaves it on close', async () => {
        const onClose = jest.fn();
        render(<WebdavSheet onClose={onClose} />);
        typeDraft();
        fireEvent.press(screen.getByTestId('backup-webdav-done'));

        await waitFor(() =>
          expect(mockSave).toHaveBeenCalledWith('https://x.example/dav/', 'keeper', 'lighthouse')
        );
        fireEvent.press(screen.getByTestId('webdav-sheet-close'));
        expect(onClose).toHaveBeenCalledTimes(1);
      });

      it('puts back the stored details and stores nothing when Cancel is pressed', async () => {
        mockStoredWebdavDraft = stored;
        render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        fireEvent.changeText(screen.getByTestId('backup-webdav-username'), 'someone-else');
        fireEvent.press(screen.getByTestId('backup-webdav-cancel'));

        expect(screen.getByTestId('backup-webdav-username').props.value).toBe('keeper');
        expect(screen.queryByTestId('backup-webdav-done')).toBeNull();
        expect(mockSave).not.toHaveBeenCalled();
      });

      it('tests the draft without storing it', async () => {
        render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        typeDraft();
        fireEvent.press(screen.getByText('backup.testConnection'));

        await waitFor(() =>
          expect(mockTest).toHaveBeenCalledWith({
            url: 'https://x.example/dav/',
            username: 'keeper',
            password: 'lighthouse',
          })
        );
        expect(mockSave).not.toHaveBeenCalled();
      });
    });

    describe('webdavPlainHttpWarning', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/features/settings/components/NextcloudQrScanner', 1);
        useVariant('@/features/settings/lib/autobackup', 3);
        useVariant('@/shared/app', 1);
      });

      /**
       * Scenario: the athlete self-hosts WebDAV and types, or has stored, an
       * `http://` address.
       *
       * Expected behaviour: the address is saved as typed and the form warns that
       * the password and backups travel unencrypted. An `https://` address shows no
       * warning, and an address that is neither is refused.
       */

      beforeEach(() => {
        mockSaveWebdavPlainHttpWarning.mockClear();
        mockStoredWebdavPlainHttpWarning = null;
      });

      it('warns on a typed plain http address and saves it when Done is pressed', async () => {
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        expect(screen.queryByText(WARNING)).toBeNull();

        await typeInto('backup-webdav-url', 'http://cloud.example.com/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        expect(screen.getByText(WARNING)).toBeTruthy();
        expect(mockSaveWebdavPlainHttpWarning).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('backup-webdav-done'));
        expect(mockSaveWebdavPlainHttpWarning).toHaveBeenCalledWith(
          'http://cloud.example.com/dav',
          'athlete',
          'pw'
        );
      });

      vaultIt('warns on a stored plain http config without being asked', async () => {
        mockStoredWebdavPlainHttpWarning = {
          url: 'http://nas.example.org/dav',
          username: 'a',
          password: 'p',
        };
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);

        expect(screen.getByText(WARNING)).toBeTruthy();
      });

      vaultIt('shows no warning for https', async () => {
        mockStoredWebdavPlainHttpWarning = {
          url: 'https://nas.example.org/dav',
          username: 'a',
          password: 'p',
        };
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);

        expect(screen.queryByText(WARNING)).toBeNull();
      });

      it('refuses an address that is neither http nor https', async () => {
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        await typeInto('backup-webdav-url', 'ftp://cloud.example.com/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        expect(mockSaveWebdavPlainHttpWarning).not.toHaveBeenCalled();
      });
    });

    describe('webdavRemoveAfterSave', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/features/settings/components/NextcloudQrScanner', 0);
        useVariant('@/features/settings/lib/autobackup', 4);
        useVariant('@/shared/app', 1);
      });

      /**
       * Scenario: the athlete enters a complete WebDAV configuration on the login screen's restore
       * chooser and presses Done, which stores the credentials. Nothing else on the screen changes.
       *
       * Expected behaviour: Remove appears at once, without any other interaction. Pressing it removes
       * the stored credentials and hides it again. Remove shows straight away when the credentials were
       * already stored before the form opened.
       */

      beforeEach(() => {
        mockStoredWebdavRemoveAfterSave = null;
        mockSaveWebdavRemoveAfterSave.mockClear();
        mockClearWebdavRemoveAfterSave.mockClear();
      });

      it('shows Remove once a complete configuration is stored by Done', async () => {
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        expect(screen.queryByTestId('backup-remove-webdav')).toBeNull();

        await fireEvent.changeText(
          screen.getByTestId('backup-webdav-url'),
          'https://x.example/dav/'
        );
        await fireEvent.changeText(screen.getByTestId('backup-webdav-username'), 'keeper');
        await fireEvent.changeText(screen.getByTestId('backup-webdav-password'), 'lighthouse');
        await fireEvent.press(screen.getByTestId('backup-webdav-done'));

        expect(mockSaveWebdavRemoveAfterSave).toHaveBeenCalledTimes(1);
        expect(await screen.findByTestId('backup-remove-webdav')).toBeTruthy();
      });

      it('hides Remove again after it removes the stored configuration', async () => {
        mockStoredWebdavRemoveAfterSave = {
          url: 'https://x.example/dav/',
          username: 'keeper',
          password: 'lighthouse',
        };
        const onRemoved = jest.fn();
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={onRemoved} />);
        await fireEvent.press(screen.getByTestId('backup-remove-webdav'));

        expect(mockClearWebdavRemoveAfterSave).toHaveBeenCalledTimes(1);
        expect(onRemoved).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByTestId('backup-remove-webdav')).toBeNull());
      });

      vaultIt(
        'shows Remove straight away when the configuration was stored before the form opened',
        async () => {
          mockStoredWebdavRemoveAfterSave = {
            url: 'https://x.example/dav/',
            username: 'keeper',
            password: 'lighthouse',
          };
          await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);

          expect(screen.getByTestId('backup-remove-webdav')).toBeTruthy();
        }
      );
    });

    describe('webdavSaveRefused', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/features/settings/components/NextcloudQrScanner', 2);
        useVariant('@/features/settings/lib/autobackup', 5);
        useVariant('@/shared/app', 1);
      });

      /**
       * Scenario: the device refuses to store the WebDAV credentials, after a
       * Nextcloud QR scan or when Done is pressed on a filled-in form.
       *
       * Expected behaviour: the form says the details were not saved, rather than
       * showing filled fields over nothing stored, and the backend list is not told
       * the configuration changed.
       */

      beforeEach(() => {
        mockSave.mockReset();
        mockSave.mockRejectedValue(new Error('keychain unavailable'));
      });

      it('shows the refusal after a QR scan', async () => {
        const onConfigChange = jest.fn();
        await render(<WebdavConfigForm onConfigChange={onConfigChange} onRemoved={jest.fn()} />);
        await fireEvent.press(screen.getByText('backup.scanNextcloudQr'));
        await fireEvent.press(screen.getByText('scan code'));

        expect(mockSave).toHaveBeenCalledWith(
          'https://x.example/remote.php/dav/files/a%20b/',
          'a b',
          'p'
        );
        expect(await screen.findByText('backup.webdavSaveFailed')).toBeTruthy();
        expect(onConfigChange).not.toHaveBeenCalled();
      });

      it('shows the refusal when Done is pressed on the filled-in form', async () => {
        const onConfigChange = jest.fn();
        await render(<WebdavConfigForm onConfigChange={onConfigChange} onRemoved={jest.fn()} />);
        await fireEvent.changeText(
          screen.getByTestId('backup-webdav-url'),
          'https://x.example/dav/'
        );
        await fireEvent.changeText(screen.getByTestId('backup-webdav-username'), 'keeper');
        await fireEvent.changeText(screen.getByTestId('backup-webdav-password'), 'lighthouse');
        await fireEvent.press(screen.getByTestId('backup-webdav-done'));

        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(await screen.findByText('backup.webdavSaveFailed')).toBeTruthy();
        expect(onConfigChange).not.toHaveBeenCalled();
      });
    });
  });

  vaultDescribe('WebdavConfigForm', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/settings/components/NextcloudQrScanner', 0);
      useVariant('@/features/settings/lib/autobackup', 6);
      useVariant('@/shared/app', 1);
    });

    describe('webdavConnectionStatus', () => {
      beforeAll(() => {
        useVariant('@/features/settings/components/NextcloudQrScanner', 0);
        useVariant('@/features/settings/lib/autobackup', 6);
      });

      /**
       * Scenario: the WebDAV connection test reported its outcome as text in the
       * button row, which a screen reader never heard.
       *
       * Expected behaviour: the outcome is a status message, spoken through a live
       * region on Android and an announcement on iOS, success and failure alike. A
       * success waits its turn and a failure interrupts.
       */

      beforeEach(() => {
        mockTest.mockReset();
        announce = jest
          .spyOn(AccessibilityInfo, 'announceForAccessibility')
          .mockImplementation(() => {});
      });

      afterEach(() => {
        Platform.OS = originalOS;
        announce.mockRestore();
      });

      it('speaks a successful connection test on Android', async () => {
        Platform.OS = 'android';
        mockTest.mockResolvedValue({ kind: 'ok' });
        await render(<WebdavConfigForm onConfigChange={() => {}} onRemoved={() => {}} />);
        await fireEvent.press(screen.getByText('backup.testConnection'));

        const result = await screen.findByText('backup.connectionSuccess');
        expect(liveRegionOf(result)).toBe('polite');
      });

      it('announces a failed connection test on iOS', async () => {
        Platform.OS = 'ios';
        mockTest.mockResolvedValue({ kind: 'unreachable' });
        await render(<WebdavConfigForm onConfigChange={() => {}} onRemoved={() => {}} />);
        await fireEvent.press(screen.getByText('backup.testConnection'));

        await waitFor(() => expect(announce).toHaveBeenCalledTimes(1));
        const spoken = announce.mock.calls[0][0] as string;
        expect(spoken.length).toBeGreaterThan(0);
        expect(liveRegionOf(screen.getByText(spoken))).toBe('assertive');
      });
    });

    describe('webdavEnterDetailsInstead', () => {
      beforeAll(() => {
        useVariant('@/features/settings/components/NextcloudQrScanner', 3);
        useVariant('@/features/settings/lib/autobackup', 7);
      });

      afterAll(() => {
        jest.restoreAllMocks();
      });

      /**
       * Scenario: the camera is not allowed, so the Nextcloud scanner offers typing
       * the server details in instead.
       *
       * Expected behaviour: the scanner closes onto the server address field with
       * the keyboard up, on iOS once the modal has finished dismissing and on Android
       * as soon as it is gone.
       */

      beforeEach(() => {
        focus = jest.spyOn(TextInput.prototype as never, 'focus' as never);
      });

      afterEach(() => {
        focus.mockRestore();
        Object.defineProperty(Platform, 'OS', { value: originalOS });
      });

      it('focuses the server field once the iOS dismissal ends', async () => {
        Object.defineProperty(Platform, 'OS', { value: 'ios' });
        const tree = await openScannerThenEnterDetails();
        expect(focus).not.toHaveBeenCalled();

        await act(() => tree.UNSAFE_getByType(Modal).props.onDismiss());

        expect(focus).toHaveBeenCalledTimes(1);
      });

      it('focuses the server field as soon as the Android modal is gone', async () => {
        Object.defineProperty(Platform, 'OS', { value: 'android' });
        await openScannerThenEnterDetails();

        expect(focus).toHaveBeenCalledTimes(1);
      });

      it('leaves the field alone when the scanner is merely cancelled', async () => {
        Object.defineProperty(Platform, 'OS', { value: 'ios' });
        const tree = await render(
          <WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />
        );
        await fireEvent.press(tree.getByText('backup.scanNextcloudQr'));
        await act(() => tree.UNSAFE_getByType(Modal).props.onRequestClose());
        await act(() => tree.UNSAFE_getByType(Modal).props.onDismiss());

        expect(focus).not.toHaveBeenCalled();
      });
    });
  });
});

vaultDescribe('formFieldNames', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/settings/components/NextcloudQrScanner', 0);
    useVariant('@/features/settings/lib/autobackup', 8);
    useVariant('@/shared/app', 2);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: the backup server form, the API key sign-in and manual entry each
   * drew their own input, and the first two named it by
   * placeholder alone. A configured server showed three filled boxes, and a
   * screen reader read the address, then "demo, text field", then "secure text
   * field".
   *
   * Expected behaviour: every one of those fields is found by its label while it
   * holds a value, on the shared field.
   */

  describe('the WebDAV server form', () => {
    it('names each stored credential by its label', async () => {
      await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);

      expect(screen.getByLabelText('backup.serverUrl').props.value).toBe(
        'https://cloud.example.org/dav/'
      );
      expect(screen.getByLabelText('backup.username').props.value).toBe('keeper');
      const password = screen.getByLabelText('backup.password');
      expect(password.props.value).toBe('lantern');
      expect(password.props.secureTextEntry).toBe(true);
    });
  });

  describe('the API key sign-in', () => {
    it('names the key field while it holds a key', async () => {
      await render(
        <ApiKeyLoginForm
          onLogin={jest.fn(async () => {})}
          isLoading={false}
          disabled={false}
          onOpenDeveloperSettings={jest.fn()}
          prefillApiKey="kestrel-key"
        />
      );

      const field = screen.getByLabelText('settings.authApiKey');
      expect(field.props.value).toBe('kestrel-key');
      expect(field.props.secureTextEntry).toBe(true);
    });
  });

  describe('manual entry', () => {
    it('names every field and finishes a number pad with Done', async () => {
      await render(<ManualEntryForm activityType="Yoga" bottomPadding={0} />);

      for (const key of ['recording.duration', 'recording.distance', 'recording.avgHr']) {
        expect(screen.getByLabelText(key).props.returnKeyType).toBe('done');
      }
    });
  });
});
