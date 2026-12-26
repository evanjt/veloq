import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ProfileAccountSection } from '@/features/settings/components/ProfileAccountSection';
import { DemoLeaveSection } from '@/features/settings/components/DemoLeaveSection';
import { LibraryActionsSection } from '@/features/settings/components/LibraryActionsSection';
import * as haptics from '@/shared/ui/haptics';
import { clearAccountData, clearAuthOnly } from '@/shared/storage';
import { useAuthStore, type AuthMethod } from '@/shared/app/AuthStore';
import { exportRecordBackup } from '@/features/settings/lib/backup/backup';
import { backupKey } from '@/features/settings/lib/backup/backupKey';
import * as backupLedger from '@/features/settings/lib/autobackup/backupLedger';
import { initialiseI18n } from '@/i18n';
import { FfiSourceKind, FfiSourceScheme, settings, type FfiProvider } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { accountScreen, provider, removal } from '@/__tests__/__shared__/accountScreen';
import { useUploadPermissionStore } from '@/features/recording/light';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: false }),
      useIsOnline: () => true,
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ cancelQueries: jest.fn(async () => {}), clear: jest.fn() }),
}));

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
    }),
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

jest.mock('@/features/settings/lib/backup/backup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/backup/backup',
    [
      () => ({
        ...jest.requireActual('@/features/settings/lib/backup/backup'),
        exportRecordBackup: jest.fn(async () => 'complete'),
      }),
      () => jest.requireActual('@/features/settings/lib/backup/backup'),
    ]
  )
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      ...jest.requireActual('@/shared/storage'),
      clearAccountData: jest.fn(),
      clearAuthOnly: jest.fn(),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

let mockLibraryOrigin = { intervals: true, garmin: false };

jest.mock('@/shared/app/source/useLibraryOrigin', () => ({
  useLibraryOrigin: () => mockLibraryOrigin,
}));

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ready: true,
        subscribe: () => () => {},
        demoteRecordingsToLocalOnly: mockDemote,
        listRecordings: () => [...mockRecordings.values()],
      }),
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/NetworkContext',
    [
      () => jest.requireActual('@/shared/app/NetworkContext'),
      () => ({
        useNetwork: () => ({ isOnline: true }),
        useIsOnline: () => true,
      }),
    ],
    1
  )
);

const mockRecordings = new Map<string, { id: string; uploadStatus: string }>();

const mockDemote = () => {
  for (const row of mockRecordings.values()) {
    if (['pending', 'uploading', 'permissionBlocked'].includes(row.uploadStatus)) {
      row.uploadStatus = 'localOnly';
    }
  }
};

let alert: jest.SpyInstance;

afterAll(settleVariants);

describe('ProfileAccountSection', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/ui/haptics', 0);
    useVariant('@/features/settings/lib/backup/backup', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/NetworkContext', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /** The recording table with one ride waiting to upload, as the engine holds it. */

  beforeEach(() => {
    jest.mocked(haptics.medium).mockClear();
    jest.mocked(clearAccountData).mockReset();
    jest.mocked(clearAuthOnly).mockReset();
    mockRecordings.clear();
    mockRecordings.set('r1', { id: 'r1', uploadStatus: 'pending' });
  });

  /**
   * Scenario: the athlete records with no signal, signs out to fix a login and
   * signs straight back in as themselves.
   *
   * Expected behaviour: the ride is still queued. A sign-out demotes nothing:
   * the hold at the next sign-in is what keeps a ride out of another athlete's
   * account, and it leaves the athlete's own rides where they were.
   */

  /**
   * Scenario: the profile card heads the account page of a library fed by one
   * or more providers.
   *
   * Expected behaviour: it names the library's sources, and neither the sign-in
   * method nor the scopes of any one of them.
   */

  it.each([
    ['garmin', [FfiSourceKind.Garmin], 'sources.kind.garmin'],
    ['oauth', [FfiSourceKind.Intervals], 'sources.kind.intervals'],
    [
      'oauth',
      [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      'sources.kind.intervals · sources.kind.garmin',
    ],
  ] as const)(
    'names the sources of a %s session, not its sign-in',
    async (authMethod, kinds, line) => {
      useAuthStore.setState({ authMethod, isDemoMode: false, athleteId: 'i1' });
      useUploadPermissionStore.setState({ grantedScopes: 'ACTIVITY:WRITE' });
      const held = kinds.map((kind) => provider(kind, { scheme: FfiSourceScheme.Oauth }));
      jest
        .mocked(settings.getAccountScreenData)
        .mockImplementation((offers) => accountScreen(offers, held));
      try {
        await render(<ProfileAccountSection athlete={{ name: 'Rider' }} />);
        expect(screen.getByTestId('settings-profile-sources')).toHaveTextContent(line);
        expect(screen.queryByText(/settings\.auth/)).toBeNull();
        expect(screen.queryByText(/intervals\.icu/)).toBeNull();
        expect(screen.queryByText(/settings\.(permissions|scope)|Permissions/)).toBeNull();
      } finally {
        useUploadPermissionStore.setState({ grantedScopes: null });
        jest.mocked(settings.getAccountScreenData).mockReset();
      }
    }
  );

  it.each([
    ['settings-logout-button', 'a plain sign-out'],
    ['settings-logout-clear-button', 'a sign-out that clears the data'],
  ])('%s leaves a queued ride queued (%s)', async (button) => {
    const clearCredentials = jest.fn(async () => {});
    useAuthStore.setState({ authMethod: 'oauth', clearCredentials });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await render(<LibraryActionsSection />);
      await fireEvent.press(screen.getByTestId(button));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      const buttons = alert.mock.calls[0][2];
      await act(async () => {
        buttons?.find((b) => b.style === 'destructive')?.onPress?.();
      });
      await waitFor(() => expect(clearCredentials).toHaveBeenCalled());
      expect(alert).toHaveBeenCalledTimes(1);
      expect(mockRecordings.get('r1')?.uploadStatus).toBe('pending');
    } finally {
      alert.mockRestore();
    }
  });

  it('offers no Edit profile row, since the thresholds page is read-only', async () => {
    await render(<ProfileAccountSection athlete={{ name: 'Rider' }} />);
    expect(screen.queryByTestId('settings-edit-profile-button')).toBeNull();
  });

  it('wipes the demo library when leaving demo is confirmed', async () => {
    const clearCredentials = jest.fn(async () => {});
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true, clearCredentials });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await render(<DemoLeaveSection />);
      await fireEvent.press(screen.getByTestId('settings-logout-button'));
      const buttons = alert.mock.calls[0][2];
      await act(async () => {
        buttons?.find((b) => b.style === 'destructive')?.onPress?.();
        await Promise.resolve();
      });
      await waitFor(() => expect(clearCredentials).toHaveBeenCalled());
      expect(clearAccountData).toHaveBeenCalledTimes(1);
      expect(clearAuthOnly).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });

  it('reports a failed destructive wipe without signing out', async () => {
    const clearCredentials = jest.fn(async () => {});
    useAuthStore.setState({ authMethod: 'oauth', clearCredentials });
    jest.mocked(clearAccountData).mockRejectedValueOnce(new Error('wipe failed'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await render(<LibraryActionsSection />);
      await fireEvent.press(screen.getByTestId('settings-logout-clear-button'));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      const buttons = alert.mock.calls[0][2];
      await act(async () => {
        buttons?.find((b) => b.style === 'destructive')?.onPress?.();
        await Promise.resolve();
      });
      expect(clearCredentials).not.toHaveBeenCalled();
      expect(alert).toHaveBeenLastCalledWith(
        'alerts.libraryNotDeletedTitle',
        'alerts.libraryNotDeletedMessage',
        undefined,
        expect.objectContaining({ cancelable: true })
      );
    } finally {
      alert.mockRestore();
    }
  });

  it('reports a failed plain sign-out as still signed in, with its own words', async () => {
    const signOut = jest.fn(async () => {
      throw new Error('invented sign-out failure');
    });
    useAuthStore.setState({ authMethod: 'oauth', signOut });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await render(<LibraryActionsSection />);
      await fireEvent.press(screen.getByTestId('settings-logout-button'));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      const buttons = alert.mock.calls[0][2];
      await act(async () => {
        buttons?.find((b) => b.style === 'destructive')?.onPress?.();
        await Promise.resolve();
      });
      await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
      expect(alert).toHaveBeenLastCalledWith(
        'alerts.notSignedOutTitle',
        'alerts.stillSignedInMessage',
        undefined,
        expect.objectContaining({ cancelable: true })
      );
    } finally {
      alert.mockRestore();
    }
  });

  it('says the library was deleted when the wipe finishes and the sign-out after it fails', async () => {
    const clearCredentials = jest.fn(async () => {
      throw new Error('invented credential failure');
    });
    useAuthStore.setState({ authMethod: 'oauth', clearCredentials });
    jest.mocked(clearAccountData).mockResolvedValueOnce(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await render(<LibraryActionsSection />);
      await fireEvent.press(screen.getByTestId('settings-logout-clear-button'));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      const buttons = alert.mock.calls[0][2];
      await act(async () => {
        buttons?.find((b) => b.style === 'destructive')?.onPress?.();
        await Promise.resolve();
      });
      await waitFor(() => expect(clearCredentials).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
      expect(alert).toHaveBeenLastCalledWith(
        'alerts.notSignedOutTitle',
        'alerts.libraryDeletedMessage',
        undefined,
        expect.objectContaining({ cancelable: true })
      );
    } finally {
      alert.mockRestore();
    }
  });

  /**
   * Scenario: the athlete opens Delete library, which deletes their
   * local backups, names, trims, pins and paired sensors for good.
   *
   * Expected behaviour: the confirm lists what is deleted for good and offers a
   * backup first. The backup runs the record export, deletes nothing and signs
   * nobody out, and the confirm opens again once the file has been offered.
   */

  describe('Delete library confirm', () => {
    async function openConfirm() {
      const clearCredentials = jest.fn(async () => {});
      useAuthStore.setState({ authMethod: 'oauth', clearCredentials });
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      await render(<LibraryActionsSection />);
      await fireEvent.press(screen.getByTestId('settings-logout-clear-button'));
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
      return { alert, clearCredentials };
    }

    function actionLabels(alert: jest.SpyInstance, call = 0): (string | undefined)[] {
      return (alert.mock.calls[call][2] ?? []).map((button: { text?: string }) => button.text);
    }

    it("offers Show recovery key first when a backup went elsewhere and the key was saved on the athlete's word", async () => {
      const typed = jest.spyOn(backupKey, 'recoveryTypedBack').mockResolvedValue(false);
      const elsewhere = jest
        .spyOn(backupLedger, 'offPhonePlacesHoldingBackups')
        .mockReturnValue(['webdav']);
      try {
        const { alert } = await openConfirm();
        try {
          expect(actionLabels(alert)).toContain('alerts.disconnectAndClearShowKey');
          expect(actionLabels(alert)).not.toContain('alerts.disconnectAndClearBackUpFirst');
        } finally {
          alert.mockRestore();
        }
      } finally {
        typed.mockRestore();
        elsewhere.mockRestore();
      }
    });

    it('keeps Back up first when the recovery key was typed back', async () => {
      const typed = jest.spyOn(backupKey, 'recoveryTypedBack').mockResolvedValue(true);
      const elsewhere = jest
        .spyOn(backupLedger, 'offPhonePlacesHoldingBackups')
        .mockReturnValue(['webdav']);
      try {
        const { alert } = await openConfirm();
        try {
          expect(actionLabels(alert)).toContain('alerts.disconnectAndClearBackUpFirst');
          expect(actionLabels(alert)).not.toContain('alerts.disconnectAndClearShowKey');
        } finally {
          alert.mockRestore();
        }
      } finally {
        typed.mockRestore();
        elsewhere.mockRestore();
      }
    });

    it('offers Show recovery key again after a backup when the key was not typed back', async () => {
      const typed = jest.spyOn(backupKey, 'recoveryTypedBack').mockResolvedValue(false);
      try {
        const { alert } = await openConfirm();
        try {
          const backUp = alert.mock.calls[0][2]?.find(
            (b) => b.text === 'alerts.disconnectAndClearBackUpFirst'
          );
          await act(async () => {
            backUp?.onPress?.();
          });

          await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
          expect(actionLabels(alert, 1)).not.toContain('alerts.disconnectAndClearBackUpFirst');
          expect(actionLabels(alert, 1)).toContain('alerts.disconnectAndClearShowKey');
        } finally {
          alert.mockRestore();
        }
      } finally {
        typed.mockRestore();
      }
    });

    beforeEach(() => {
      jest.mocked(exportRecordBackup).mockReset();
      jest.mocked(exportRecordBackup).mockResolvedValue('complete');
    });

    it('counts the activities that come back and those deleted for good from the engine', async () => {
      jest.mocked(settings.getLibraryState).mockReturnValue({
        rides: {
          returning: 4,
          fromGarmin: 0,
          fromHealthStore: 0,
          recorded: 0,
          forGood: 3,
          imported: 0,
        },
      } as never);
      try {
        const { alert } = await openConfirm();
        try {
          const message = alert.mock.calls[0][1] ?? '';
          const block = (heading: string) =>
            message.split('\n\n').find((part) => part.startsWith(`${heading}\n`)) ?? '';
          expect(block('alerts.wipeList.returns')).toContain('• alerts.wipeList.activitiesReturn');
          expect(block('alerts.wipeList.deleted')).toContain('• alerts.wipeList.activitiesDeleted');
          expect(message).not.toContain('alerts.wipeList.importedActivities');
        } finally {
          alert.mockRestore();
        }
      } finally {
        jest.mocked(settings.getLibraryState).mockReturnValue(undefined);
      }
    });

    it('backs up first, then asks again without deleting anything', async () => {
      const { alert, clearCredentials } = await openConfirm();
      try {
        const backUp = alert.mock.calls[0][2]?.find(
          (b) => b.text === 'alerts.disconnectAndClearBackUpFirst'
        );
        expect(backUp).toBeDefined();
        expect(backUp?.style).not.toBe('destructive');

        await act(async () => {
          backUp?.onPress?.();
        });

        await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
        expect(exportRecordBackup).toHaveBeenCalledTimes(1);
        expect(alert.mock.calls[1][0]).toBe(alert.mock.calls[0][0]);
        expect(alert.mock.calls[1][1]).toBe(alert.mock.calls[0][1]);
        expect(clearAccountData).not.toHaveBeenCalled();
        expect(clearCredentials).not.toHaveBeenCalled();
      } finally {
        alert.mockRestore();
      }
    });

    it('does not ask again when the backup failed', async () => {
      jest.mocked(exportRecordBackup).mockRejectedValueOnce(new Error('disk full'));
      const { alert, clearCredentials } = await openConfirm();
      try {
        const backUp = alert.mock.calls[0][2]?.find(
          (b) => b.text === 'alerts.disconnectAndClearBackUpFirst'
        );
        await act(async () => {
          backUp?.onPress?.();
        });

        await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
        expect(alert.mock.calls[1][0]).toBe('backup.notSavedTitle');
        expect(clearAccountData).not.toHaveBeenCalled();
        expect(clearCredentials).not.toHaveBeenCalled();
      } finally {
        alert.mockRestore();
      }
    });
  });
});

/**
 * Scenario: the account page of a library several sources fill, where the
 * athlete signed in through one of them.
 *
 * Expected behaviour: Sign out names the source it removes, the ones that stay
 * and how the rides are held, as the engine counts them. Delete library names
 * every source and counts what returns and what does not.
 */
describe('the library actions name the sources they act on', () => {
  const { Intervals, Garmin, Files } = FfiSourceKind;
  const GARMIN_KEY =
    'The Garmin key is deleted from this phone, and you will need to make a new one to reconnect. The key keeps working at Garmin until you delete it there.';

  function hold(providers: FfiProvider[]) {
    jest
      .mocked(settings.getAccountScreenData)
      .mockImplementation((offers) => accountScreen(offers, providers));
    jest
      .mocked(settings.getLibrarySources)
      .mockReturnValue(providers.map(({ kind }) => ({ kind, enabled: true })) as never);
  }

  async function confirmOf(button: string, authMethod: AuthMethod): Promise<string[]> {
    useAuthStore.setState({ authMethod, isDemoMode: false, athleteId: 'i1' });
    await render(<LibraryActionsSection />);
    await fireEvent.press(screen.getByTestId(button));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    return `${alert.mock.calls[0][1]}`.split('\n').filter(Boolean);
  }

  beforeAll(async () => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/NetworkContext', 1);
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    alert.mockRestore();
    jest.mocked(settings.getAccountScreenData).mockReset();
    jest.mocked(settings.getLibrarySources).mockReset();
    jest.mocked(settings.getLibraryState).mockReset();
  });

  it.each<[AuthMethod, FfiSourceKind, string, FfiSourceKind, string]>([
    ['oauth', Intervals, 'intervals.icu', Garmin, 'Garmin'],
    ['garmin', Garmin, 'Garmin', Files, 'Imported files'],
  ])(
    'signs the %s session out of its own source and names what stays',
    async (authMethod, own, ownName, other, otherName) => {
      hold([provider(own, { removal: removal([[other, 12]], 1) }), provider(other)]);

      const lines = await confirmOf('settings-logout-button', authMethod);

      expect(lines[0]).toContain(`${ownName} is removed`);
      expect(lines[0]).toContain(`(${otherName})`);
      expect(lines.slice(1)).toEqual([
        `• 12 activities are also in ${otherName}`,
        '• 1 activity is in no other source, and stays on this phone',
        ...(own === Garmin ? [GARMIN_KEY] : []),
      ]);
    }
  );

  it('names the one source a sign-out ends at the login screen', async () => {
    hold([provider(Garmin, { removal: removal([], 40) })]);

    const lines = await confirmOf('settings-logout-button', 'garmin');

    expect(lines).toEqual([
      'This signs you out of Garmin. Your library, names and settings stay on this phone. Sign in again to sync.',
      '• 40 activities are in no other source, and stay on this phone',
      GARMIN_KEY,
    ]);
  });

  it('names the source alone while the engine cannot answer', async () => {
    jest.mocked(settings.getAccountScreenData).mockImplementation(() => {
      throw new Error('closed');
    });

    const lines = await confirmOf('settings-logout-button', 'oauth');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('signs you out of intervals.icu');
  });

  it('names every source the deletion removes, with the counts', async () => {
    hold([provider(Files), provider(Garmin), provider(Intervals)]);
    jest.mocked(settings.getLibraryState).mockReturnValue({
      rides: {
        returning: 4,
        fromGarmin: 0,
        fromHealthStore: 0,
        recorded: 0,
        forGood: 3,
        imported: 0,
      },
    } as never);

    const lines = await confirmOf('settings-logout-clear-button', 'oauth');

    expect(alert.mock.calls[0][0]).toBe('Delete library?');
    expect(lines).toContain('Sources it removes: Imported files, Garmin, intervals.icu');
    expect(lines.join()).toContain('4 activities from intervals.icu');
    expect(lines.join()).toContain('3 activities and their GPS tracks');
  });
});
