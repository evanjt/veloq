import { createRef } from 'react';
import { fireEvent, render, screen, act, waitFor } from '@testing-library/react-native';
import { WebdavSheet } from '@/features/settings/components/WebdavSheet';
import {
  WebdavConfigForm,
  type WebdavConfigFormHandle,
} from '@/features/settings/components/WebdavConfigForm';
import { ApiKeyLoginForm } from '@/features/auth/components/ApiKeyLoginForm';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { Alert } from 'react-native';
import { bumpWebdavConfig } from '@/__tests__/__shared__/webdavConfigVersion';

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
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => ({
          url: 'https://files.example.org/remote.php/dav',
          username: 'heron',
          password: 'reed-marsh-wader',
        })),
      setWebdavConfig: jest.fn(),
      clearWebdavConfig: jest.fn(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => mockStored,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => mockStored),
      setWebdavConfig: (...args: unknown[]) => mockSave(...args),
      clearWebdavConfig: () => mockClear(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => mockStoredWebdavDraft,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(
          () => mockStoredWebdavDraft
        ),
      setWebdavConfig: (...args: unknown[]) => mockSave(...args),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: (...args: unknown[]) => mockTest(...args),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => mockStoredWebdavPlainHttpWarning,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(
          () => mockStoredWebdavPlainHttpWarning
        ),
      setWebdavConfig: (...args: unknown[]) =>
        (mockSaveWebdavPlainHttpWarning as (...a: unknown[]) => unknown)(...args),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: (probe: unknown) => mockPlainHttpProbe(probe),
      webdavUrlProblem: jest.requireActual('@/features/settings/lib/autobackup/webdavConfig')
        .webdavUrlProblem,
    }),
    () => ({
      getWebdavConfig: () => mockStoredWebdavRemoveAfterSave,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(
          () => mockStoredWebdavRemoveAfterSave
        ),
      setWebdavConfig: (...args: Parameters<typeof mockSaveWebdavRemoveAfterSave>) =>
        mockSaveWebdavRemoveAfterSave(...args),
      clearWebdavConfig: () => mockClearWebdavRemoveAfterSave(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => null,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => null),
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
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => ({
          url: 'https://files.example.org/dav/',
          username: 'keeper',
          password: 'lighthouse',
        })),
      setWebdavConfig: jest.fn(async () => {}),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: () => mockTest(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => null,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => null),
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
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => ({
          url: 'https://cloud.example.org/dav/',
          username: 'keeper',
          password: 'lantern',
        })),
      setWebdavConfig: jest.fn(async () => {}),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: jest.fn(async () => ({ kind: 'ok' })),
      webdavUrlProblem: () => null,
    }),
    () => ({
      getWebdavConfig: () => mockLiveWebdav.config,
      useWebdavConfigState: () => {
        require('@/__tests__/__shared__/webdavConfigVersion').useWebdavConfigVersion();
        return mockLiveWebdav;
      },
      setWebdavConfig: jest.fn(async () => {}),
      clearWebdavConfig: jest.fn(async () => {}),
      testWebdavConnection: jest.fn(),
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

/** The stored config as the late read leaves it: unread until the keychain answers. */
let mockLiveWebdav: {
  config: { url: string; username: string; password: string } | null;
  unread: boolean;
} = { config: null, unread: true };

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

// The probe Done runs on an http draft. The default is a server that does not answer.
const mockPlainHttpProbe = jest.fn(
  async (
    _probe: unknown
  ): Promise<{ kind: string; url?: string; viaHttps?: boolean; problem?: string }> => ({
    kind: 'transport',
  })
);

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

      /**
       * Scenario: a draft is tested against a server whose certificate the phone does
       * not trust, and against one that cannot be reached at all.
       *
       * Expected behaviour: the untrusted certificate shows the guide to trusting a home server's
       * certificate under the error, and the unreachable server does not.
       */
      it('links the certificate guide under an untrusted certificate', async () => {
        mockTest.mockResolvedValue({ kind: 'certificate' });
        render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        typeDraft();
        fireEvent.press(screen.getByText('backup.testConnection'));

        await waitFor(() =>
          expect(screen.getByTestId('backup-webdav-certificate-guide')).toBeTruthy()
        );
      });

      it('does not link the certificate guide for an unreachable server', async () => {
        mockTest.mockResolvedValue({ kind: 'transport' });
        render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        typeDraft();
        fireEvent.press(screen.getByText('backup.testConnection'));

        await waitFor(() => expect(screen.getByText('backup.connectionFailed')).toBeTruthy());
        expect(screen.queryByTestId('backup-webdav-certificate-guide')).toBeNull();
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
        mockPlainHttpProbe.mockReset();
        mockPlainHttpProbe.mockResolvedValue({ kind: 'transport' });
        mockStoredWebdavPlainHttpWarning = null;
      });

      it('saves the https form of a typed http address when https answers, and says so', async () => {
        mockPlainHttpProbe.mockResolvedValue({
          kind: 'ok',
          url: 'https://cloud.example.com/dav',
          viaHttps: true,
        });
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        await typeInto('backup-webdav-url', 'http://cloud.example.com/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        await fireEvent.press(screen.getByTestId('backup-webdav-done'));

        expect(mockSaveWebdavPlainHttpWarning).toHaveBeenCalledWith(
          'https://cloud.example.com/dav',
          'athlete',
          'pw'
        );
        await waitFor(() => expect(screen.getByText('backup.webdavSwitchedHttps')).toBeTruthy());
      });

      it('keeps a typed http address that only answers over http, and says it is unencrypted on the wire', async () => {
        mockPlainHttpProbe.mockResolvedValue({
          kind: 'ok',
          url: 'http://cloud.example.com/dav',
          viaHttps: false,
        });
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        await typeInto('backup-webdav-url', 'http://cloud.example.com/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        await fireEvent.press(screen.getByTestId('backup-webdav-done'));

        expect(mockSaveWebdavPlainHttpWarning).toHaveBeenCalledWith(
          'http://cloud.example.com/dav',
          'athlete',
          'pw'
        );
        await waitFor(() => expect(screen.getByText('backup.webdavOnlyHttp')).toBeTruthy());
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

      it('saves the https form of a bare address when https answers, with no plain http warning', async () => {
        mockPlainHttpProbe.mockResolvedValue({
          kind: 'ok',
          url: 'https://nas.example/dav',
          viaHttps: true,
        });
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        await typeInto('backup-webdav-url', 'nas.example/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        await fireEvent.press(screen.getByTestId('backup-webdav-done'));

        expect(mockPlainHttpProbe).toHaveBeenCalledWith({
          url: 'nas.example/dav',
          username: 'athlete',
          password: 'pw',
        });
        expect(mockSaveWebdavPlainHttpWarning).toHaveBeenCalledWith(
          'https://nas.example/dav',
          'athlete',
          'pw'
        );
        expect(screen.queryByText(WARNING)).toBeNull();
      });

      it('saves a bare address as its http form, with the unencrypted warning, when only http answers', async () => {
        mockPlainHttpProbe.mockResolvedValue({
          kind: 'ok',
          url: 'http://nas.example/dav',
          viaHttps: false,
        });
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        await typeInto('backup-webdav-url', 'nas.example/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        await fireEvent.press(screen.getByTestId('backup-webdav-done'));

        expect(mockSaveWebdavPlainHttpWarning).toHaveBeenCalledWith(
          'http://nas.example/dav',
          'athlete',
          'pw'
        );
        await waitFor(() => expect(screen.getByText('backup.webdavOnlyHttp')).toBeTruthy());
      });

      it('shows the connection failure and saves nothing for a bare address that no server answers', async () => {
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        await typeInto('backup-webdav-url', 'nas.example/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        await fireEvent.press(screen.getByTestId('backup-webdav-done'));

        await waitFor(() => expect(screen.getByText('backup.connectionFailed')).toBeTruthy());
        expect(mockSaveWebdavPlainHttpWarning).not.toHaveBeenCalled();
      });

      it('names the address as invalid, and saves nothing, when a bare address is not a server address', async () => {
        mockPlainHttpProbe.mockResolvedValue({ kind: 'urlProblem', problem: 'invalid' });
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        await typeInto('backup-webdav-url', 'my nas/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        await fireEvent.press(screen.getByTestId('backup-webdav-done'));

        await waitFor(() => expect(screen.getByText('backup.webdavInvalidUrl')).toBeTruthy());
        expect(mockSaveWebdavPlainHttpWarning).not.toHaveBeenCalled();
      });

      it('tests a bare address and fills the https form it resolves to, without storing it', async () => {
        mockPlainHttpProbe.mockResolvedValue({
          kind: 'ok',
          url: 'https://nas.example/dav',
          viaHttps: true,
        });
        await render(<WebdavConfigForm onConfigChange={jest.fn()} onRemoved={jest.fn()} />);
        await typeInto('backup-webdav-url', 'nas.example/dav');
        await typeInto('backup-webdav-username', 'athlete');
        await typeInto('backup-webdav-password', 'pw');

        await fireEvent.press(screen.getByText('backup.testConnection'));

        await waitFor(() =>
          expect(screen.getByTestId('backup-webdav-url').props.value).toBe(
            'https://nas.example/dav'
          )
        );
        expect(mockSaveWebdavPlainHttpWarning).not.toHaveBeenCalled();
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
});

describe('WebdavConfigForm while the stored server is read late', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/settings/components/NextcloudQrScanner', 0);
    useVariant('@/features/settings/lib/autobackup', 9);
    useVariant('@/shared/app', 0);
  });

  beforeEach(() => {
    mockLiveWebdav = { config: null, unread: true };
  });

  vaultIt(
    'fills the fields and offers Remove once a config read lands while the form is open',
    async () => {
      await render(
        <WebdavConfigForm ref={createRef()} onConfigChange={jest.fn()} onRemoved={jest.fn()} />
      );
      expect(screen.queryByTestId('backup-remove-webdav')).toBeNull();

      await act(async () => {
        mockLiveWebdav = {
          config: { url: 'https://late.example.org/dav/', username: 'heron', password: 'reed' },
          unread: false,
        };
        bumpWebdavConfig();
      });

      expect(screen.getByTestId('backup-webdav-url').props.value).toBe(
        'https://late.example.org/dav/'
      );
      expect(screen.getByTestId('backup-webdav-username').props.value).toBe('heron');
      expect(screen.getByTestId('backup-remove-webdav')).toBeTruthy();
    }
  );

  vaultIt('keeps the text the athlete typed when a config lands under it', async () => {
    await render(
      <WebdavConfigForm ref={createRef()} onConfigChange={jest.fn()} onRemoved={jest.fn()} />
    );
    await typeInto('backup-webdav-url', 'https://typed.example.org/dav/');

    await act(async () => {
      mockLiveWebdav = {
        config: { url: 'https://late.example.org/dav/', username: 'heron', password: 'reed' },
        unread: false,
      };
      bumpWebdavConfig();
    });

    expect(screen.getByTestId('backup-webdav-url').props.value).toBe(
      'https://typed.example.org/dav/'
    );
    expect(screen.getByTestId('backup-webdav-username').props.value).toBe('');
  });

  vaultIt(
    'offers no Remove while the stored config is still unread, against an empty form',
    async () => {
      await render(
        <WebdavConfigForm ref={createRef()} onConfigChange={jest.fn()} onRemoved={jest.fn()} />
      );

      expect(screen.getByTestId('backup-webdav-url').props.value).toBe('');
      expect(screen.queryByTestId('backup-remove-webdav')).toBeNull();
    }
  );
});
