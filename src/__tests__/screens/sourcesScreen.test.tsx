/**
 * Scenario: a library holds an intervals.icu account signed in by API key and
 * a Garmin key, and the athlete opens the Sources screen.
 *
 * Expected behaviour: every source the engine lists shows with its state, the
 * OAuth action starts the OAuth flow without ending the session, and removing
 * a source asks once and then leaves the other source and the session alone.
 */

import React from 'react';
import { Alert, Keyboard, Platform, StyleSheet, type AlertButton } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import {
  FfiCallKind,
  FfiProviderAction,
  FfiProviderState,
  FfiPullTrigger,
  FfiDataKind,
  FfiSourceKind,
  FfiSourceScheme,
  FfiSyncErrorReason,
  FfiUpdateTiming,
  settings,
  sync,
  type FfiProvider,
  type FfiRemovedProvider,
} from 'veloqrs';

import { AddSourceSheet } from '@/features/settings/components/AddSourceSheet';
import { SourceDetail, SourcesList } from '@/features/settings/components/SourcesList';
import { AccountScreenFixture } from '@/features/settings/hooks/useAccountScreen';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { registerHealthPullers } from '@/shared/native/pullSources';
import { takeLoginEntrySection } from '@/shared/app/loginEntrySection';
import * as health from '@/features/health';
import { colors, layout, opacity } from '@/theme';
import { useUploadPermissionStore } from '@/features/recording/light';
import { formatClockOrDate } from '@/shared/format/format';
import { accountScreen, provider, removal, removedProvider } from '../__shared__/accountScreen';

const mockValidate = jest.fn();
const mockReleasePush = jest.fn(async (..._args: unknown[]) => {});
jest.mock('@/shared/app/AuthStore', () => ({
  ...jest.requireActual('@/shared/app/AuthStore'),
  releasePushRegistration: (...args: unknown[]) => mockReleasePush(...args),
}));
jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides({
    validateCredentials: (...args: unknown[]) => mockValidate(...args),
  })
);
jest.mock('@/shared/native/garminWatch', () => ({ watchModuleBuilt: () => true }));
const mockRequestAccess = jest.fn(async () => true);
const mockOffered = { value: false };
const mockInstalled = { value: true };
const mockIsInstalled = jest.fn(async () => mockInstalled.value);
jest.mock('@/features/health/lib/healthConnectRead', () => ({
  requestHealthConnectAccess: () => mockRequestAccess(),
}));

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());

const mockGarminLink = { value: false };
jest.mock('@/features/settings/hooks/useGarminOffer', () => ({
  useGarminOffer: () => ({
    offer: mockGarminLink.value ? { kind: 'linkInIntervals' } : null,
    decline: jest.fn(),
  }),
}));

const mockStartOAuth = jest.fn(async () => undefined);
jest.mock('@/features/auth', () => ({
  useOAuthLogin: () => ({ handleOAuthLogin: mockStartOAuth, isLoading: false }),
  ApiKeyLoginForm: jest.requireActual('@/features/auth/components/ApiKeyLoginForm').ApiKeyLoginForm,
  replaceApiKey: (key: string) =>
    jest.requireActual('@/features/auth/lib/replaceApiKey').replaceApiKey(key),
  busyTime: (ms: number) => String(ms),
  INTERVALS_URLS: { developerSettings: 'https://intervals.example/settings' },
  useIntervalsKeySwitch: (onReplaced?: () => void) =>
    jest
      .requireActual('@/features/auth/hooks/useIntervalsKeySwitch')
      .useIntervalsKeySwitch(onReplaced),
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ cancelQueries: jest.fn(async () => {}) }),
}));
jest.mock('@/shared/storage', () => ({
  ...jest.requireActual('@/shared/storage'),
  clearAuthOnly: jest.fn(async () => {}),
  clearAccountData: jest.fn(async () => {}),
}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (...args: unknown[]) => mockNavigate(...args),
  goBack: () => mockGoBack(),
}));

const alertSpy = jest.spyOn(Alert, 'alert');

jest.mock('@/features/settings/lib/autobackup/backends/carriers', () => ({
  backupCarriers: [
    { id: 'alpha', takes: () => true, isAvailable: async () => true, putObject: async () => {} },
  ],
}));
const mockSendHeld = jest.fn(async () => undefined);
jest.mock('@/features/settings/lib/autobackup/autoBackup', () => ({
  sendHeldObjects: () => mockSendHeld(),
}));

/** The account page's list with every provider's own screen beside it. */
function Sources() {
  return (
    <>
      <SourcesList />
      {Object.values(FfiSourceKind)
        .filter((kind): kind is FfiSourceKind => typeof kind === 'number')
        .map((kind) => (
          <SourceDetail key={kind} kind={kind} />
        ))}
    </>
  );
}

/** What the engine allows a provider that waits for its credential or permission. */
const OWED = [FfiProviderAction.Reconnect, FfiProviderAction.Remove];

function intervals(more: Partial<FfiProvider> = {}): FfiProvider {
  return provider(FfiSourceKind.Intervals, {
    scheme: FfiSourceScheme.ApiKey,
    actions: [FfiProviderAction.PullNow, FfiProviderAction.UseOauth, FfiProviderAction.Remove],
    ...more,
  });
}

function garmin(more: Partial<FfiProvider> = {}): FfiProvider {
  return provider(FfiSourceKind.Garmin, { scheme: FfiSourceScheme.PersonalKey, ...more });
}

let library: FfiProvider[];
let removed: FfiRemovedProvider[];
const removeSource = jest.fn(
  async (kind: FfiSourceKind, _options?: { endRemoteAccess?: boolean }) => {
    library = library.filter((held) => held.kind !== kind);
    removed = [...removed, removedProvider(kind)];
    return { remoteAccessEnded: true };
  }
);

beforeEach(() => {
  jest.clearAllMocks();
  mockAppleOffered.value = true;
  mockInstalled.value = true;
  library = [
    intervals({ lastReadAt: 1_700_000_500 }),
    garmin({
      state: FfiProviderState.KeyNeeded.new(),
      lastErrorReason: FfiSyncErrorReason.Unauthorized,
    }),
  ];
  removed = [];
  jest
    .mocked(settings.getAccountScreenData)
    .mockImplementation((offers) => accountScreen(offers, library, removed));
  useAuthStore.setState({
    isAuthenticated: true,
    authMethod: 'apiKey',
    apiKey: 'invented-api-key',
    athleteId: 'i4242',
    removeSource,
  });
});

/** The colour the row's leading icon is drawn in. */
function iconColour(row: ReturnType<typeof screen.getByTestId>): string {
  return within(row).UNSAFE_getByProps({ testID: 'row-leading' }).props.color;
}

function confirmLastDialog(): void {
  const buttons: AlertButton[] = alertSpy.mock.calls.at(-1)?.[2] ?? [];
  const destructive = buttons.find((b) => b.style === 'destructive');
  if (!destructive?.onPress) throw new Error('no destructive button');
  destructive.onPress();
}

it('lists each source with its state, last success and last error', () => {
  render(<Sources />);

  expect(screen.getByTestId('source-row-intervals')).toBeTruthy();
  expect(screen.getByTestId('source-row-garmin')).toBeTruthy();
  expect(screen.getByTestId('source-state-intervals')).toHaveTextContent('sources.connected');
  expect(screen.getByTestId('source-success-intervals')).toBeTruthy();
  expect(screen.getByTestId('source-error-garmin')).toHaveTextContent(
    'emptyState.syncError.reason.unauthorized:{"source":"sources.kind.garmin"}'
  );
});

it('leaves the Garmin watch to Linked devices, though the build can reach a watch', () => {
  render(<Sources />);

  expect(screen.getByTestId('source-row-garmin')).toBeTruthy();
  expect(screen.queryByTestId('source-row-garmin-watch')).toBeNull();
});

it('draws the held state a gallery fixture gives, whatever the engine holds', () => {
  library = [];
  render(
    <AccountScreenFixture.Provider
      value={accountScreen([FfiSourceKind.Files], [intervals(), garmin()])}
    >
      <SourcesList />
      <SourceDetail kind={FfiSourceKind.Intervals} />
    </AccountScreenFixture.Provider>
  );

  expect(screen.getByTestId('source-row-intervals')).toBeTruthy();
  expect(screen.getByTestId('source-row-garmin')).toBeTruthy();
  expect(screen.getByTestId('sources-add')).toBeTruthy();
  expect(screen.getByTestId('source-remove-intervals')).toBeTruthy();
});

it('shows the granted permissions on the OAuth intervals.icu screen only', () => {
  useUploadPermissionStore.setState({ grantedScopes: 'ACTIVITY:WRITE,WELLNESS:READ' });
  library = [intervals({ scheme: FfiSourceScheme.Oauth }), garmin()];
  try {
    render(<Sources />);

    const scopes = screen.getByTestId('source-scopes-intervals');
    expect(within(scopes).getByText(/settings\.scopeWrite/)).toBeTruthy();
    expect(within(scopes).getByText(/settings\.scopeRead/)).toBeTruthy();
    expect(screen.queryByTestId('source-scopes-garmin')).toBeNull();
  } finally {
    useUploadPermissionStore.setState({ grantedScopes: null });
  }
});

it('shows no permissions for an API key, which has no scopes', () => {
  useUploadPermissionStore.setState({ grantedScopes: 'ACTIVITY:WRITE' });
  try {
    render(<Sources />);

    expect(screen.queryByTestId('source-scopes-intervals')).toBeNull();
  } finally {
    useUploadPermissionStore.setState({ grantedScopes: null });
  }
});

it('opens the Garmin connector, not the OAuth flow, to sign Garmin in again', () => {
  library = [library[0]!, garmin({ state: FfiProviderState.KeyNeeded.new(), actions: OWED })];
  render(<Sources />);

  expect(screen.getByTestId('source-state-garmin')).toHaveTextContent('garmin.keyNeeded');
  expect(screen.queryByTestId('source-sign-in-garmin')).toBeNull();
  fireEvent.press(screen.getByTestId('source-row-garmin'));
  expect(mockNavigate).toHaveBeenCalledWith('/garmin-connector');
  expect(mockStartOAuth).not.toHaveBeenCalled();
});

it('shows the syncing state on a source that is running, and Connected on one that is idle', () => {
  library = [intervals({ state: FfiProviderState.Reading.new() }), garmin()];
  render(<Sources />);

  expect(screen.getByTestId('source-state-intervals')).toHaveTextContent('sources.syncing');
  expect(screen.getByTestId('source-state-garmin')).toHaveTextContent('sources.connected');
});

it('offers sign-in and not Connected for an enabled intervals.icu source the engine holds no credential for', () => {
  library = [
    intervals({
      scheme: FfiSourceScheme.Oauth,
      state: FfiProviderState.KeyNeeded.new(),
      actions: OWED,
    }),
    library[1]!,
  ];
  render(<Sources />);

  expect(screen.getByTestId('source-state-intervals')).toHaveTextContent('sources.signInNeeded');
  expect(screen.getByTestId('source-state-intervals')).not.toHaveTextContent('sources.connected');
  expect(screen.queryByTestId('source-use-key-intervals')).toBeNull();
  fireEvent.press(screen.getByTestId('source-sign-in-intervals'));
  expect(mockStartOAuth).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('source-remove-intervals')).toBeTruthy();
});

it('shows the time a paused source resumes', () => {
  const resumesAtMs = 1_700_003_600_000;
  library = [intervals({ state: FfiProviderState.Paused.new({ resumesAtMs }) }), library[1]!];
  render(<Sources />);

  expect(screen.getByTestId('source-state-intervals')).toHaveTextContent(
    `sources.pausedUntil:{"time":"${formatClockOrDate(resumesAtMs)}"}`
  );
});

it('draws a warning on a row that waits on the athlete, with what to do in place of its time', () => {
  library = [
    intervals({ lastReadAt: 1_700_000_500 }),
    garmin({ state: FfiProviderState.KeyNeeded.new(), actions: OWED, lastReadAt: 1_700_000_500 }),
    provider(FfiSourceKind.HealthConnect, {
      state: FfiProviderState.AccessNeeded.new(),
      actions: OWED,
      lastReadAt: 1_700_000_500,
    }),
  ];
  render(<SourcesList />);

  const garminRow = screen.getByTestId('source-row-garmin');
  expect(garminRow).toHaveTextContent('sources.keyNeededLine:{"state":"garmin.keyNeeded"}', {
    exact: false,
  });
  expect(garminRow).not.toHaveTextContent('sources.stateLastAnswered', { exact: false });
  expect(iconColour(garminRow)).toBe(colors.warningText);

  const healthRow = screen.getByTestId('source-row-healthConnect');
  expect(healthRow).toHaveTextContent('sources.accessNeededLine:{"state":"sources.needsAccess"}', {
    exact: false,
  });
  expect(healthRow).not.toHaveTextContent('sources.stateLastAnswered', { exact: false });
  expect(iconColour(healthRow)).toBe(colors.warningText);
});

it('draws a connected row and a paused row without a warning, and keeps the time of each', () => {
  library = [
    intervals({ lastReadAt: 1_700_000_500 }),
    garmin({
      state: FfiProviderState.Paused.new({ resumesAtMs: 1_700_003_600_000 }),
      lastReadAt: 1_700_000_500,
    }),
  ];
  render(<SourcesList />);

  const intervalsRow = screen.getByTestId('source-row-intervals');
  expect(intervalsRow).toHaveTextContent('sources.stateLastAnswered', { exact: false });
  expect(iconColour(intervalsRow)).not.toBe(colors.warningText);
  const garminRow = screen.getByTestId('source-row-garmin');
  expect(garminRow).toHaveTextContent('sources.stateLastAnswered', { exact: false });
  expect(iconColour(garminRow)).not.toBe(colors.warningText);
});

it('names each account on its row once a second kind has joined', () => {
  library = [
    intervals({ account: 'i100001', lastReadAt: 1_700_000_500 }),
    garmin({ account: 'garmin:55', lastReadAt: 1_700_000_500 }),
  ];
  render(<SourcesList />);

  expect(screen.getByTestId('source-row-intervals')).toHaveTextContent('sources.accountLine', {
    exact: false,
  });
  expect(screen.getByTestId('source-row-intervals')).toHaveTextContent('i100001', {
    exact: false,
  });
  expect(screen.getByTestId('source-row-garmin')).toHaveTextContent('garmin:55', {
    exact: false,
  });
});

it('names no account on a row whose provider reads none', () => {
  library = [intervals({ lastReadAt: 1_700_000_500 })];
  render(<SourcesList />);

  expect(screen.getByTestId('source-row-intervals')).not.toHaveTextContent('sources.accountLine', {
    exact: false,
  });
});

it('lists a removed source with no error line and nothing to remove', () => {
  library = [library[0]!];
  removed = [removedProvider(FfiSourceKind.Garmin, { lastReadAt: 1_700_000_500 })];
  render(<Sources />);

  expect(screen.getByTestId('source-state-garmin')).toHaveTextContent('sources.removed');
  expect(screen.getByTestId('source-row-garmin')).toHaveTextContent('sources.removedKeeps', {
    exact: false,
  });
  expect(screen.getByTestId('source-success-garmin')).toBeTruthy();
  expect(screen.queryByTestId('source-error-garmin')).toBeNull();
  expect(screen.queryByTestId('source-remove-garmin')).toBeNull();
});

it('starts the OAuth flow from an API-key source without ending the session', async () => {
  render(<Sources />);

  await act(async () => {
    fireEvent.press(screen.getByTestId('source-use-oauth-intervals'));
  });

  expect(mockStartOAuth).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'apiKey' });
  expect(removeSource).not.toHaveBeenCalled();
});

/**
 * Scenario: an athlete signed in to intervals.icu with OAuth opens the
 * intervals.icu source on the Sources page and presses Use an API key.
 *
 * Expected behaviour: the session ends through the API key switch, which clears
 * the stored credential and the push registration and opens the API key form on
 * the login screen. The files-mode exit is not used. A Garmin session keeps that
 * exit, since its sign-out would disconnect Garmin.
 */
describe('using an API key from an intervals.icu source', () => {
  const clearCredentials = jest.fn(async () => {});
  const exitFilesMode = jest.fn(async () => {});

  beforeEach(() => {
    useAuthStore.setState({ clearCredentials, exitFilesMode });
    library = [
      intervals({
        scheme: FfiSourceScheme.Oauth,
        actions: [FfiProviderAction.PullNow, FfiProviderAction.UseApiKey, FfiProviderAction.Remove],
      }),
      library[1]!,
    ];
  });

  describe('the API key sheet, over a live session', () => {
    const setCredentials = jest.fn(async () => {});

    beforeEach(() => {
      useAuthStore.setState({ authMethod: 'oauth', accessToken: 'invented-token', setCredentials });
      mockValidate.mockResolvedValue({ kind: FfiCallKind.Ok, id: 'i4242', status: 200 });
    });

    async function openSheet() {
      render(<Sources />);
      await act(async () => {
        fireEvent.press(screen.getByTestId('source-use-key-intervals'));
      });
    }

    async function submit(key: string) {
      fireEvent.changeText(screen.getByTestId('login-apikey-input'), key);
      await act(async () => {
        fireEvent.press(screen.getByTestId('login-apikey-button'));
      });
    }

    it('opens the key form without asking to sign out or touching the session', async () => {
      await openSheet();

      expect(screen.getByTestId('login-apikey-input')).toBeTruthy();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(clearCredentials).not.toHaveBeenCalled();
      expect(takeLoginEntrySection()).toBeNull();
      expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'oauth' });
    });

    it('lifts the sheet by the keyboard height, and drops it when the keyboard goes', async () => {
      const listeners = new Map<string, ((event: unknown) => void)[]>();
      const addListener = jest.spyOn(Keyboard, 'addListener').mockImplementation(((
        name: string,
        listener: (event: unknown) => void
      ) => {
        listeners.set(name, [...(listeners.get(name) ?? []), listener]);
        return { remove: () => {} };
      }) as never);
      const emit = (name: string, event: unknown) =>
        act(() => (listeners.get(name) ?? []).forEach((listener) => listener(event)));
      await openSheet();
      const inset = () =>
        StyleSheet.flatten(screen.getByTestId('api-key-sheet-lift').props.style).paddingBottom ?? 0;
      expect(inset()).toBe(0);

      emit('keyboardDidShow', { endCoordinates: { height: 300, screenY: 500 } });
      expect(inset()).toBeGreaterThanOrEqual(300);

      emit('keyboardDidHide', {});
      expect(inset()).toBe(0);
      addListener.mockRestore();
    });

    it('stands on a dimmed backdrop and scrolls its form, so a tall form stays reachable', async () => {
      await openSheet();

      const backdrop = StyleSheet.flatten(screen.getByTestId('api-key-sheet-backdrop').props.style);
      expect(backdrop.backgroundColor).toBe(opacity.overlay.scrim);

      const panel = StyleSheet.flatten(screen.getByTestId('api-key-sheet').props.style);
      expect(panel.backgroundColor).not.toBe(colors.surfacePage);
      expect(panel.flexShrink).toBe(1);

      const scroll = screen.getByTestId('api-key-sheet-scroll');
      expect(within(scroll).getByTestId('login-apikey-input')).toBeTruthy();
      expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
    });

    it('leaves the session as it was when the athlete cancels', async () => {
      await openSheet();
      fireEvent.press(screen.getByTestId('api-key-sheet-cancel'));

      expect(screen.queryByTestId('login-apikey-input')).toBeNull();
      expect(mockValidate).not.toHaveBeenCalled();
      expect(setCredentials).not.toHaveBeenCalled();
      expect(clearCredentials).not.toHaveBeenCalled();
    });

    it('changes nothing when intervals.icu refuses the key', async () => {
      mockValidate.mockResolvedValue({ kind: FfiCallKind.Unauthorized, id: null, status: 401 });
      await openSheet();
      await submit('invented-bad-key');

      expect(mockValidate).toHaveBeenCalledWith('api_key', 'invented-bad-key');
      expect(screen.getByTestId('login-apikey-error')).toBeTruthy();
      expect(setCredentials).not.toHaveBeenCalled();
      expect(clearCredentials).not.toHaveBeenCalled();
      expect(takeLoginEntrySection()).toBeNull();
      expect(useAuthStore.getState()).toMatchObject({
        isAuthenticated: true,
        authMethod: 'oauth',
        accessToken: 'invented-token',
      });
    });

    it('changes nothing when the check cannot reach intervals.icu', async () => {
      mockValidate.mockResolvedValue({ kind: FfiCallKind.Http, id: null, status: 503 });
      await openSheet();
      await submit('invented-key');

      expect(screen.getByTestId('login-apikey-error')).toBeTruthy();
      expect(screen.getByText('login.intervalsUnreachable')).toBeTruthy();
      expect(screen.queryByText('login.connectionFailed')).toBeNull();
      expect(setCredentials).not.toHaveBeenCalled();
      expect(useAuthStore.getState().accessToken).toBe('invented-token');
    });

    it('refuses a key that belongs to another athlete', async () => {
      mockValidate.mockResolvedValue({ kind: FfiCallKind.Ok, id: 'i9999', status: 200 });
      await openSheet();
      await submit('invented-key');

      expect(screen.getByTestId('login-apikey-error')).toBeTruthy();
      expect(setCredentials).not.toHaveBeenCalled();
    });

    it('replaces the token with the accepted key and signs in with no sign-out step', async () => {
      await openSheet();
      await submit('  invented-good-key ');

      await waitFor(() =>
        expect(setCredentials).toHaveBeenCalledWith('invented-good-key', 'i4242')
      );
      expect(clearCredentials).not.toHaveBeenCalled();
      expect(exitFilesMode).not.toHaveBeenCalled();
      expect(takeLoginEntrySection()).toBeNull();
      await waitFor(() => expect(screen.queryByTestId('login-apikey-input')).toBeNull());
    });

    it('releases the push registration while the sign-in can still prove it, before the swap', async () => {
      const order: string[] = [];
      mockReleasePush.mockImplementationOnce(async () => {
        order.push(`release:${useAuthStore.getState().authMethod}`);
      });
      setCredentials.mockImplementationOnce(async () => {
        order.push('swap');
      });
      await openSheet();
      await submit('invented-good-key');

      await waitFor(() => expect(setCredentials).toHaveBeenCalled());
      expect(mockReleasePush).toHaveBeenCalledWith({ credentialEnds: true });
      expect(order).toEqual(['release:oauth', 'swap']);
    });

    it('releases nothing when the key is refused', async () => {
      mockValidate.mockResolvedValue({ kind: FfiCallKind.Unauthorized, id: null, status: 401 });
      await openSheet();
      await submit('invented-bad-key');

      expect(mockReleasePush).not.toHaveBeenCalled();
    });

    it('opens from the add sheet the same way', async () => {
      library = [library[1]!];
      render(<AddSourceSheet />);
      await act(async () => {
        fireEvent.press(screen.getByTestId('source-add-intervals-key'));
      });

      expect(screen.getByTestId('login-apikey-input')).toBeTruthy();
      expect(alertSpy).not.toHaveBeenCalled();
    });
  });

  describe('the API key sheet, over a Garmin session', () => {
    const setCredentials = jest.fn(async () => {});

    beforeEach(() => {
      setCredentials.mockClear();
      useAuthStore.setState({
        authMethod: 'garmin',
        athleteId: 'garmin:invented-account',
        setCredentials,
      });
      mockValidate.mockResolvedValue({ kind: FfiCallKind.Ok, id: 'i4242', status: 200 });
    });

    async function openAndSubmit(key: string) {
      render(<Sources />);
      await act(async () => {
        fireEvent.press(screen.getByTestId('source-use-key-intervals'));
      });
      expect(exitFilesMode).not.toHaveBeenCalled();
      expect(alertSpy).not.toHaveBeenCalled();
      fireEvent.changeText(screen.getByTestId('login-apikey-input'), key);
      await act(async () => {
        fireEvent.press(screen.getByTestId('login-apikey-button'));
      });
    }

    it('leaves the session signed in when the key is refused', async () => {
      mockValidate.mockResolvedValue({ kind: FfiCallKind.Unauthorized, id: null, status: 401 });
      await openAndSubmit('invented-bad-key');

      expect(screen.getByTestId('login-apikey-error')).toBeTruthy();
      expect(setCredentials).not.toHaveBeenCalled();
      expect(exitFilesMode).not.toHaveBeenCalled();
      expect(clearCredentials).not.toHaveBeenCalled();
      expect(takeLoginEntrySection()).toBeNull();
    });

    it('adds the accepted key without a sign-out, whatever the garmin id was', async () => {
      await openAndSubmit('invented-good-key');

      await waitFor(() =>
        expect(setCredentials).toHaveBeenCalledWith('invented-good-key', 'i4242')
      );
      expect(exitFilesMode).not.toHaveBeenCalled();
      expect(clearCredentials).not.toHaveBeenCalled();
    });
  });
});

/**
 * Scenario: the athlete removes Garmin from a library intervals.icu and
 * imported files also fill, and Garmin gave it the athlete's name.
 *
 * Expected behaviour: the confirm says every ride stays, names each source that
 * holds some of them too with how many, counts the ones no other source holds,
 * and says the profile values go. A source nothing is counted for says neither.
 */
it('says before removing a source which of its rides the others hold and what is deleted', () => {
  const { Garmin, Files, Intervals } = FfiSourceKind;
  library = [
    intervals(),
    garmin({
      state: FfiProviderState.KeyNeeded.new(),
      removal: removal(
        [
          [Files, 3],
          [Intervals, 312],
        ],
        20,
        true
      ),
    }),
  ];
  render(<Sources />);

  fireEvent.press(screen.getByTestId('source-remove-garmin'));
  const [title, message] = alertSpy.mock.calls[0]!;
  expect(title).toBe('sources.removeTitle:{"name":"sources.kind.garmin"}');
  expect(message?.split('\n').filter(Boolean)).toEqual([
    'sources.removeMessage',
    '• sources.removeShared:{"count":3,"name":"sources.kind.files"}',
    '• sources.removeShared:{"count":312,"name":"sources.kind.intervals"}',
    '• sources.removeOnlyHere:{"count":20}',
    '• sources.removeProfile',
    'garmin.removeKey',
  ]);
  expect(removeSource).not.toHaveBeenCalledWith(Garmin);

  fireEvent.press(screen.getByTestId('source-remove-intervals'));
  expect(alertSpy.mock.calls[1]![1]).toBe('sources.removeMessage');
});

/**
 * Scenario: intervals.icu is removed from a library that also holds Garmin, with
 * planned workouts stored from today on and recordings waiting to upload.
 *
 * Expected behaviour: the confirm names what stops, how many planned workouts
 * are hidden and how many recordings are refused. A source that stops nothing
 * draws none of the three.
 */
it('says before removing a source what stops, what is hidden and what is refused', () => {
  const { Calendar, Search, WriteBack, RemotePush, LocalNotify } = FfiDataKind;
  library = [
    intervals({
      removal: removal([[FfiSourceKind.Garmin, 4]], 0, false, {
        stops: [Calendar, Search, WriteBack, RemotePush, LocalNotify],
        hiddenPlanned: 6,
        waitingUploads: 2,
      }),
    }),
    garmin({ state: FfiProviderState.KeyNeeded.new() }),
  ];
  render(<Sources />);

  fireEvent.press(screen.getByTestId('source-remove-intervals'));
  expect(alertSpy.mock.calls[0]![1]?.split('\n').filter(Boolean)).toEqual([
    'sources.removeMessage',
    '• sources.removeStops:{"things":"sources.stops.calendar, sources.stops.search, sources.stops.writeBack, sources.stops.remotePush"}',
    '• sources.removeHiddenPlanned:{"count":6}',
    '• sources.removeWaitingUploads:{"count":2}',
    '• sources.removeShared:{"count":4,"name":"sources.kind.garmin"}',
  ]);

  fireEvent.press(screen.getByTestId('source-remove-garmin'));
  expect(alertSpy.mock.calls[1]![1]).toBe('sources.removeMessage\n\ngarmin.removeKey');
});

/**
 * Scenario: the provider screen of a source holding 340 rides another source
 * also holds and 12 that only it holds.
 *
 * Expected behaviour: the removal row is a text row in the error ink, not a
 * filled button, and a line under it counts what stays and what is deleted.
 */
it('draws removal as a text row with the counts of what it keeps and deletes', () => {
  const { Garmin, Intervals } = FfiSourceKind;
  library = [
    intervals(),
    garmin({
      state: FfiProviderState.KeyNeeded.new(),
      removal: removal([[Intervals, 340]], 12, true),
    }),
  ];
  render(<SourceDetail kind={Garmin} />);

  const row = screen.getByTestId('source-remove-garmin');
  const label = within(row).getByText('sources.remove');
  expect(StyleSheet.flatten(label.props.style).color).toBe(colors.errorText);
  expect(StyleSheet.flatten(row.props.style)?.backgroundColor).toBeUndefined();

  const counts = screen.getByTestId('source-removal-garmin');
  expect(
    within(counts).getByText('• sources.removeShared:{"count":340,"name":"sources.kind.intervals"}')
  ).toBeTruthy();
  expect(within(counts).getByText('• sources.removeOnlyHere:{"count":12}')).toBeTruthy();
  expect(within(counts).getByText('• sources.removeProfile')).toBeTruthy();
});

/**
 * Scenario: the page of an intervals.icu source signed in by OAuth, which pushes
 * its changes, and the page of a Garmin source the engine pulls.
 *
 * Expected behaviour: each page names the data its source brings and when the
 * source updates the library.
 */
vaultIt('names what a source brings and when it updates on its own page', () => {
  library = [
    intervals({
      scheme: FfiSourceScheme.Oauth,
      brings: [
        FfiDataKind.Activities,
        FfiDataKind.Wellness,
        FfiDataKind.Calendar,
        FfiDataKind.RemotePush,
      ],
      updates: FfiUpdateTiming.Push,
    }),
    garmin({
      brings: [FfiDataKind.Activities, FfiDataKind.Wellness],
      updates: FfiUpdateTiming.Pull,
    }),
  ];
  render(<Sources />);

  const intervalsPage = screen.getByTestId('source-detail-intervals');
  expect(
    within(intervalsPage).getByText(
      'sources.whatItBrings:{"things":"sources.brings.activities, sources.brings.wellness, sources.brings.calendar"}'
    )
  ).toBeTruthy();
  expect(
    within(intervalsPage).getByText('sources.updates:{"when":"sources.updateWhen.push"}')
  ).toBeTruthy();

  const garminPage = screen.getByTestId('source-detail-garmin');
  expect(
    within(garminPage).getByText(
      'sources.whatItBrings:{"things":"sources.brings.activities, sources.brings.wellness"}'
    )
  ).toBeTruthy();
  expect(
    within(garminPage).getByText('sources.updates:{"when":"sources.updateWhen.pull"}')
  ).toBeTruthy();
});

it('asks once, then removes Garmin and leaves intervals.icu listed with the session alive', async () => {
  render(<Sources />);

  fireEvent.press(screen.getByTestId('source-remove-garmin'));
  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(removeSource).not.toHaveBeenCalled();

  await act(async () => {
    confirmLastDialog();
  });

  expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Garmin, { endRemoteAccess: false });
  expect(screen.getByTestId('source-row-intervals')).toBeTruthy();
  expect(screen.getByTestId('source-state-garmin')).toHaveTextContent('sources.removed');
  // The list reads again when its screen comes back into view.
  screen.unmount();
  render(<SourcesList />);
  // A removed Garmin is connected again through the sheet, not its connector.
  fireEvent.press(screen.getByTestId('source-row-garmin'));
  expect(mockNavigate).toHaveBeenCalledWith('/sheets/add-source');
  expect(mockNavigate).not.toHaveBeenCalledWith('/garmin-connector');
  expect(useAuthStore.getState().isAuthenticated).toBe(true);
});

vaultIt('opens the add-a-source sheet for a removed intervals.icu source, not its screen', () => {
  library = [library[1]!];
  removed = [removedProvider(FfiSourceKind.Intervals, { scheme: FfiSourceScheme.ApiKey })];
  render(<SourcesList />);

  fireEvent.press(screen.getByTestId('source-row-intervals'));
  expect(mockNavigate).toHaveBeenCalledWith('/sheets/add-source');
  expect(mockNavigate).not.toHaveBeenCalledWith({
    pathname: '/source/[kind]',
    params: { kind: 'intervals' },
  });
});

it('opens the add-a-source sheet from its one add row', () => {
  library = [library[1]!];
  render(<SourcesList />);

  expect(screen.queryByTestId('source-add-intervals')).toBeNull();
  fireEvent.press(screen.getByTestId('sources-add'));
  expect(mockNavigate).toHaveBeenCalledWith('/sheets/add-source');
});

describe('the Garmin line on the Sources list', () => {
  afterEach(() => {
    mockGarminLink.value = false;
  });

  it('names the intervals.icu setting when a key is held and intervals.icu does not sync Garmin', () => {
    mockGarminLink.value = true;
    render(<SourcesList />);

    expect(screen.getByTestId('sources-link-intervals')).toBeTruthy();
    expect(
      StyleSheet.flatten(screen.getByTestId('sources-link-intervals-frame').props.style)
        .marginHorizontal
    ).toBe(layout.screenPadding);
  });

  it('draws no line when the offer is not the link', () => {
    render(<SourcesList />);

    expect(screen.queryByTestId('sources-link-intervals')).toBeNull();
  });
});

describe('the overlap line on the Sources list', () => {
  const overlap = { sharedDays: 6, intervalsRides: 6, garminRides: 6, sharedRides: 0 };
  const withOverlap = (found: typeof overlap | undefined) =>
    jest.mocked(settings.getAccountScreenData).mockImplementation((offers) => ({
      ...accountScreen(offers, library, removed),
      ...(found === undefined ? {} : { overlap: found }),
    }));

  it('names both accounts and the way to remove a source when the engine reports an overlap', () => {
    library = [intervals({ account: 'i4242' }), garmin({ account: 'garmin-7' })];
    withOverlap(overlap);
    render(<SourcesList />);

    const line = screen.getByTestId('sources-overlap');
    expect(line).toBeTruthy();
    expect(screen.getByText(/"first":"i4242"/)).toBeTruthy();
    expect(screen.getByText(/"second":"garmin-7"/)).toBeTruthy();
    expect(screen.getByText(/sources\.overlapBody/)).toBeTruthy();
  });

  it('names the kinds when an account is not known', () => {
    library = [intervals(), garmin()];
    withOverlap(overlap);
    render(<SourcesList />);

    expect(screen.getByText(/"first":"sources\.kind\.intervals"/)).toBeTruthy();
  });

  it('draws no line when the engine reports none', () => {
    withOverlap(undefined);
    render(<SourcesList />);

    expect(screen.queryByTestId('sources-overlap')).toBeNull();
  });
});

describe('the add-a-source sheet', () => {
  it('lists the kinds the read says are addable and starts the OAuth flow', () => {
    library = [library[1]!];
    render(<AddSourceSheet />);

    expect(screen.queryByTestId('source-add-garmin')).toBeNull();
    fireEvent.press(screen.getByTestId('source-add-intervals'));
    expect(mockStartOAuth).toHaveBeenCalledTimes(1);
  });

  it('draws each kind as a row with its description and no "Add" label', () => {
    library = [library[1]!];
    render(<AddSourceSheet />);

    for (const id of ['intervals', 'files'] as const) {
      const row = screen.getByTestId(`source-add-${id}`);
      expect(within(row).getByText(`sources.kind.${id}`)).toBeTruthy();
      expect(within(row).getByText(new RegExp(`sources\\.addDetail\\.${id}`))).toBeTruthy();
    }
    expect(screen.queryByText(/^sources\.add:/)).toBeNull();
  });

  it('names the calendar and push an addable source brings, and nothing it does not', () => {
    library = [library[1]!];
    const withAdds = (adds: FfiDataKind[]) =>
      jest.mocked(settings.getAccountScreenData).mockImplementation((offers) => {
        const data = accountScreen(offers, library, removed);
        const set = data.compare.now;
        return {
          ...data,
          compare: {
            now: set,
            adding: data.addable.map(({ kind }) => ({
              kind,
              set,
              adds: kind === FfiSourceKind.Intervals ? adds : [],
            })),
          },
        };
      });

    withAdds([FfiDataKind.Calendar, FfiDataKind.RemotePush]);
    const first = render(<AddSourceSheet />);
    const row = screen.getByTestId('source-add-intervals');
    expect(within(row).getByText(/sources\.addBrings\.calendar/)).toBeTruthy();
    expect(within(row).getByText(/sources\.addBrings\.push/)).toBeTruthy();
    first.unmount();

    withAdds([]);
    render(<AddSourceSheet />);
    const bare = screen.getByTestId('source-add-intervals');
    expect(within(bare).queryByText(/sources\.addBrings/)).toBeNull();
  });

  it('says what intervals.icu replaces when another source is connected', () => {
    library = [library[1]!];
    render(<AddSourceSheet />);
    expect(
      within(screen.getByTestId('source-add-intervals')).getByText(/sources\.addEffect\.intervals/)
    ).toBeTruthy();
  });

  it('draws every line of an add row, so the replace line is never cut off', () => {
    library = [library[1]!];
    render(<AddSourceSheet />);
    const text = within(screen.getByTestId('source-add-intervals')).getByText(
      /sources\.addEffect\.intervals/
    );
    expect(text.props.numberOfLines).toBeUndefined();
  });

  it('says no effect when nothing is connected yet', () => {
    library = [];
    render(<AddSourceSheet />);
    expect(screen.queryByText(/sources\.addEffect/)).toBeNull();
  });

  it('lists Garmin only in a demo', () => {
    library = [];
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
    useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
    render(<AddSourceSheet />);

    expect(screen.getByTestId('source-add-garmin')).toBeTruthy();
    expect(screen.queryByTestId('source-add-intervals')).toBeNull();
    expect(screen.queryByTestId('source-add-files')).toBeNull();
    useAuthStore.setState({ isDemoMode: false });
  });

  it('leaves itself for the Garmin connector', () => {
    library = [library[0]!];
    render(<AddSourceSheet />);

    fireEvent.press(screen.getByTestId('source-add-garmin'));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/garmin-connector');
  });

  it('leaves itself for the file import', () => {
    render(<AddSourceSheet />);

    fireEvent.press(screen.getByTestId('source-add-files'));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/import-collection');
  });

  vaultIt('offers a sign-in and an API key to a removed intervals.icu source', async () => {
    const exitFilesMode = jest.fn(async () => {});
    library = [library[1]!];
    removed = [removedProvider(FfiSourceKind.Intervals, { scheme: FfiSourceScheme.Oauth })];
    useAuthStore.setState({ authMethod: 'garmin', exitFilesMode });
    render(<AddSourceSheet />);

    fireEvent.press(screen.getByTestId('source-add-intervals'));
    expect(mockStartOAuth).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-add-intervals-key'));
    });
    expect(screen.getByTestId('login-apikey-input')).toBeTruthy();
    expect(exitFilesMode).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  vaultIt('lists the API key choice first for a removed intervals.icu key source', () => {
    library = [library[1]!];
    removed = [removedProvider(FfiSourceKind.Intervals, { scheme: FfiSourceScheme.ApiKey })];
    render(<AddSourceSheet />);

    const order = screen.getAllByTestId(/^source-add-intervals/).map((row) => row.props.testID);
    expect(order).toEqual(['source-add-intervals-key', 'source-add-intervals']);
  });

  vaultIt('puts the API key choice after every other kind for a fresh library', () => {
    library = [];
    removed = [];
    render(<AddSourceSheet />);

    const order = screen.getAllByTestId(/^source-add-/).map((row) => row.props.testID);
    expect(order[0]).toBe('source-add-intervals');
    expect(order.at(-1)).toBe('source-add-intervals-key');
  });

  it('closes once the source it was asked for is connected', () => {
    library = [library[1]!];
    const view = render(<AddSourceSheet />);
    fireEvent.press(screen.getByTestId('source-add-intervals'));
    expect(mockGoBack).not.toHaveBeenCalled();

    library = [...library, intervals()];
    act(() => useAuthStore.setState({ authMethod: 'oauth' }));
    view.rerender(<AddSourceSheet />);

    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });
});

it('names a Health Connect source by its own label, not as a phone recording', () => {
  library = [...library, provider(FfiSourceKind.HealthConnect)];
  render(<Sources />);

  expect(
    within(screen.getByTestId('source-row-healthConnect')).getByText('sources.kind.healthConnect')
  ).toBeTruthy();
  expect(screen.queryByText('sources.kind.phone')).toBeNull();
});

describe('connecting Health Connect', () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOs });
  });
  function onPlatform(os: 'android' | 'ios') {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  }

  it('is not offered on iOS', () => {
    onPlatform('ios');
    mockOffered.value = true;
    render(<AddSourceSheet />);
    expect(screen.queryByTestId('source-add-healthConnect')).toBeNull();
  });

  it('is not offered on Android while the build does not offer it', () => {
    onPlatform('android');
    mockOffered.value = false;
    render(<AddSourceSheet />);
    expect(screen.queryByTestId('source-add-healthConnect')).toBeNull();
  });

  it('is offered on Android once the build offers it and the phone has Health Connect', async () => {
    onPlatform('android');
    mockOffered.value = true;
    render(<AddSourceSheet />);
    expect(await screen.findByTestId('source-add-healthConnect')).toBeTruthy();
    expect(mockIsInstalled).toHaveBeenCalled();
  });

  it('is not offered on Android when the phone has no Health Connect', async () => {
    onPlatform('android');
    mockOffered.value = true;
    mockInstalled.value = false;
    render(<AddSourceSheet />);

    await waitFor(() => expect(mockIsInstalled).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByTestId('source-add-healthConnect')).toBeNull();
  });

  it('keeps a connected Health Connect row listed and removable when the phone has no Health Connect', async () => {
    onPlatform('android');
    mockOffered.value = true;
    mockInstalled.value = false;
    library = [...library, provider(FfiSourceKind.HealthConnect)];
    render(<Sources />);

    await waitFor(() => expect(mockIsInstalled).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.getByTestId('source-row-healthConnect')).toBeTruthy();
    expect(screen.getByTestId('source-remove-healthConnect')).toBeTruthy();
    expect(screen.queryByTestId('source-add-healthConnect')).toBeNull();
  });

  it('adds the source only once the permissions are granted', async () => {
    onPlatform('android');
    mockOffered.value = true;
    mockRequestAccess.mockResolvedValueOnce(true);
    render(<AddSourceSheet />);

    const addRow = await screen.findByTestId('source-add-healthConnect');
    await act(async () => {
      fireEvent.press(addRow);
    });

    expect(mockRequestAccess).toHaveBeenCalledTimes(1);
    expect(settings.addLibrarySource).toHaveBeenCalledWith(FfiSourceKind.HealthConnect, null, null);
  });

  it('adds nothing when the permissions are refused', async () => {
    onPlatform('android');
    mockOffered.value = true;
    mockRequestAccess.mockResolvedValueOnce(false);
    render(<AddSourceSheet />);

    const addRow = await screen.findByTestId('source-add-healthConnect');
    await act(async () => {
      fireEvent.press(addRow);
    });

    expect(settings.addLibrarySource).not.toHaveBeenCalled();
  });
});

const mockConnect = jest.fn(async () => true);
const mockEnableWellness = jest.fn(async () => true);
const mockDisableWellness = jest.fn(async () => undefined);
const mockWellnessOn = jest.fn(async () => false);
const mockReadApple = jest.fn(async () => true);
const mockFirstReadEmpty = jest.fn(async () => false);
const mockAppleOffered = { value: true };
jest.mock('@/features/health', () => ({
  get HEALTH_CONNECT_AVAILABLE() {
    return mockOffered.value;
  },
  get APPLE_HEALTH_AVAILABLE() {
    return mockAppleOffered.value;
  },
  pullHealthConnect: jest.fn(),
  requestHealthConnectAccess: () => mockRequestAccess(),
  healthConnectInstalled: () => mockIsInstalled(),
  healthConnectHistoryHeld: async () => null,
  enableAppleWellness: () => mockEnableWellness(),
  disableAppleWellness: () => mockDisableWellness(),
  isAppleWellnessOn: () => mockWellnessOn(),
  connectAppleHealth: () => mockConnect(),
  readAppleHealthIfEnabled: () => mockReadApple(),
  appleHealthFirstReadEmpty: () => mockFirstReadEmpty(),
}));

registerHealthPullers(health);

/** The engine hands Apple Health back for the app to read. */
function oweAppleHealth() {
  jest
    .mocked(sync.pullAll)
    .mockReturnValue({ started: [], owed: [FfiSourceKind.AppleHealth], refused: [] });
}

describe('connecting Apple Health', () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOs });
  });
  function onPlatform(os: 'android' | 'ios') {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  }

  it('offers the row on iOS and connects the source when it is pressed', async () => {
    oweAppleHealth();
    onPlatform('ios');
    render(<AddSourceSheet />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-add-appleHealth'));
    });

    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(sync.pullAll).toHaveBeenCalledWith(FfiPullTrigger.Connected);
    expect(mockReadApple).toHaveBeenCalledTimes(1);
  });

  it('adds no source when Health access is not given', async () => {
    onPlatform('ios');
    mockConnect.mockResolvedValueOnce(false);
    render(<AddSourceSheet />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-add-appleHealth'));
    });

    expect(screen.queryByTestId('source-row-appleHealth')).toBeNull();
    expect(mockReadApple).not.toHaveBeenCalled();
  });

  it('is absent on Android', () => {
    onPlatform('android');
    render(<AddSourceSheet />);
    expect(screen.queryByTestId('source-add-appleHealth')).toBeNull();
  });

  it('is not offered on iOS while the build holds Apple Health back', () => {
    onPlatform('ios');
    mockAppleOffered.value = false;
    render(<AddSourceSheet />);
    expect(screen.queryByTestId('source-add-appleHealth')).toBeNull();
  });

  it('shows no wellness switch for a connected source while the build holds it back', () => {
    onPlatform('ios');
    mockAppleOffered.value = false;
    library = [...library, provider(FfiSourceKind.AppleHealth)];
    render(<Sources />);
    expect(screen.getByTestId('source-row-appleHealth')).toBeTruthy();
    expect(screen.queryByTestId('source-wellness-appleHealth')).toBeNull();
  });

  it('turns wellness on, then off, from the connected source', async () => {
    onPlatform('ios');
    library = [...library, provider(FfiSourceKind.AppleHealth)];
    render(<Sources />);
    const row = await screen.findByTestId('source-wellness-appleHealth');

    await act(async () => {
      fireEvent.press(row);
    });
    expect(mockEnableWellness).toHaveBeenCalledTimes(1);
    expect(mockReadApple).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-wellness-appleHealth'));
    });
    expect(mockDisableWellness).toHaveBeenCalledTimes(1);
    expect(mockReadApple).toHaveBeenCalledTimes(1);
  });
});

describe('a restored health source that has no access on this phone', () => {
  function waiting(kind: FfiSourceKind): FfiProvider {
    return provider(kind, {
      state: FfiProviderState.AccessNeeded.new(),
      actions: OWED,
    });
  }
  const originalOs = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOs });
  });
  function onPlatform(os: 'android' | 'ios') {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  }

  it('shows Apple Health as needing access, asks nothing on mount, and connects on tap', async () => {
    onPlatform('ios');
    oweAppleHealth();
    library = [...library, waiting(FfiSourceKind.AppleHealth)];
    render(<Sources />);
    await act(async () => undefined);

    expect(screen.getByTestId('source-state-appleHealth')).toHaveTextContent('sources.needsAccess');
    expect(mockConnect).not.toHaveBeenCalled();
    expect(mockRequestAccess).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-allow-appleHealth'));
    });
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(mockReadApple).toHaveBeenCalledTimes(1);
  });

  it('says an empty first read after allowing Apple Health, and nothing when it found workouts', async () => {
    onPlatform('ios');
    oweAppleHealth();
    library = [...library, waiting(FfiSourceKind.AppleHealth)];
    mockFirstReadEmpty.mockResolvedValueOnce(true);
    render(<Sources />);
    await act(async () => undefined);
    await act(async () => {
      fireEvent.press(screen.getByTestId('source-allow-appleHealth'));
    });
    expect(screen.getByTestId('sources-error')).toHaveTextContent('sources.appleHealthEmpty');
  });

  it('shows no line after allowing an already connected Apple Health that found workouts', async () => {
    onPlatform('ios');
    oweAppleHealth();
    mockConnect.mockResolvedValueOnce(false);
    library = [...library, waiting(FfiSourceKind.AppleHealth)];
    render(<Sources />);
    await act(async () => undefined);
    await act(async () => {
      fireEvent.press(screen.getByTestId('source-allow-appleHealth'));
    });
    expect(screen.queryByTestId('sources-error')).toBeNull();
  });

  it('shows Health Connect as needing access and asks for it on tap', async () => {
    onPlatform('android');
    mockOffered.value = true;
    library = [...library, waiting(FfiSourceKind.HealthConnect)];
    render(<Sources />);
    await act(async () => undefined);

    expect(screen.getByTestId('source-state-healthConnect')).toHaveTextContent(
      'sources.needsAccess'
    );
    expect(mockRequestAccess).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-allow-healthConnect'));
    });
    expect(mockRequestAccess).toHaveBeenCalledTimes(1);
    expect(settings.addLibrarySource).toHaveBeenCalledWith(FfiSourceKind.HealthConnect, null, null);
  });

  it('keeps the row waiting when the access is refused', async () => {
    onPlatform('android');
    mockOffered.value = true;
    mockRequestAccess.mockResolvedValueOnce(false);
    library = [...library, waiting(FfiSourceKind.HealthConnect)];
    render(<Sources />);
    await act(async () => undefined);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-allow-healthConnect'));
    });
    expect(settings.addLibrarySource).not.toHaveBeenCalled();
    expect(screen.getByTestId('source-allow-healthConnect')).toBeTruthy();
    expect(screen.getByTestId('sources-error')).toHaveTextContent('sources.accessRefused');
    expect(
      StyleSheet.flatten(screen.getByTestId('sources-error-frame').props.style).marginHorizontal
    ).toBe(layout.screenPadding);
  });

  it('asks for a permission withdrawn since the last read on tap', async () => {
    onPlatform('android');
    mockOffered.value = true;
    library = [
      ...library,
      provider(FfiSourceKind.HealthConnect, {
        lastErrorReason: FfiSyncErrorReason.PermissionWithdrawn,
        actions: OWED,
      }),
    ];
    render(<Sources />);
    await act(async () => undefined);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-allow-healthConnect'));
    });
    expect(mockRequestAccess).toHaveBeenCalledTimes(1);
  });

  it('says a source this phone cannot read, offers removal only and no wellness switch', async () => {
    onPlatform('android');
    library = [
      ...library,
      provider(FfiSourceKind.AppleHealth, {
        state: FfiProviderState.Unavailable.new(),
        actions: [FfiProviderAction.Remove],
      }),
    ];
    render(<Sources />);
    await act(async () => undefined);

    expect(screen.getByTestId('source-state-appleHealth')).toHaveTextContent(
      'sources.notOnThisPhone'
    );
    expect(screen.queryByTestId('source-allow-appleHealth')).toBeNull();
    expect(screen.queryByTestId('source-wellness-appleHealth')).toBeNull();
    expect(screen.getByTestId('source-remove-appleHealth')).toBeTruthy();
  });

  it('shows a connected source with access as connected, with no allow action', () => {
    library = [...library, provider(FfiSourceKind.HealthConnect)];
    render(<Sources />);
    expect(screen.getByTestId('source-state-healthConnect')).toHaveTextContent('sources.connected');
    expect(screen.queryByTestId('source-allow-healthConnect')).toBeNull();
  });
});

describe('the backup notice before a health permission request', () => {
  const originalOs = Platform.OS;
  let accepted: Set<FfiSourceKind>;

  beforeEach(() => {
    accepted = new Set();
    mockOffered.value = true;
    jest
      .mocked(settings.healthBackupNoticeOwed)
      .mockImplementation((outside, connecting) =>
        outside > 0 && connecting !== undefined && !accepted.has(connecting) ? [connecting] : []
      );
    jest.mocked(settings.acceptHealthBackupNotice).mockImplementation((kind) => {
      accepted.add(kind);
    });
  });
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOs });
    jest.mocked(settings.healthBackupNoticeOwed).mockImplementation(() => []);
  });
  function onPlatform(os: 'android' | 'ios') {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  }

  async function press(testID: string) {
    const control = await screen.findByTestId(testID);
    await act(async () => {
      fireEvent.press(control);
    });
  }

  async function answer(text: string) {
    const buttons: AlertButton[] = alertSpy.mock.calls.at(-1)?.[2] ?? [];
    const button = buttons.find((b) => b.text === text);
    if (!button) throw new Error(`no ${text} button`);
    await act(async () => {
      button.onPress?.();
    });
  }

  it.each([
    ['android', FfiSourceKind.HealthConnect, 'healthConnect'],
    ['ios', FfiSourceKind.AppleHealth, 'appleHealth'],
  ] as const)(
    'on %s shows the notice first and asks for access only once it is accepted',
    async (os, kind, id) => {
      onPlatform(os);
      const request = kind === FfiSourceKind.AppleHealth ? mockConnect : mockRequestAccess;
      render(<AddSourceSheet />);

      await press(`source-add-${id}`);

      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(alertSpy.mock.calls[0]?.[1]).toContain(`sources.kind.${id}`);
      expect(request).not.toHaveBeenCalled();

      await answer('sources.healthBackupAccept');

      expect(settings.acceptHealthBackupNotice).toHaveBeenCalledWith(kind);
      expect(request).toHaveBeenCalledTimes(1);
      expect(mockSendHeld).toHaveBeenCalledTimes(1);
    }
  );

  it('asks for no access and accepts nothing when the notice is turned down', async () => {
    onPlatform('ios');
    render(<AddSourceSheet />);

    await press('source-add-appleHealth');
    await answer('common.cancel');

    expect(settings.acceptHealthBackupNotice).not.toHaveBeenCalled();
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('shows no notice for a platform whose notice is accepted', async () => {
    onPlatform('ios');
    accepted.add(FfiSourceKind.AppleHealth);
    render(<AddSourceSheet />);

    await press('source-add-appleHealth');

    expect(alertSpy).not.toHaveBeenCalled();
    expect(mockConnect).toHaveBeenCalledTimes(1);
  });

  it('shows the notice before a restored source asks for access again', async () => {
    onPlatform('ios');
    library = [
      ...library,
      provider(FfiSourceKind.AppleHealth, {
        state: FfiProviderState.AccessNeeded.new(),
        actions: OWED,
      }),
    ];
    render(<Sources />);

    await press('source-allow-appleHealth');

    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(mockConnect).not.toHaveBeenCalled();
  });
});

it('asks to end intervals.icu access for an OAuth source and warns that other phones lose it', async () => {
  library = [intervals({ scheme: FfiSourceScheme.Oauth })];
  render(<Sources />);

  fireEvent.press(screen.getByTestId('source-remove-intervals'));
  const message = alertSpy.mock.calls[0]![1];
  expect(message?.split('\n').filter(Boolean)).toContain('sources.removeEndsAccess');

  await act(async () => {
    confirmLastDialog();
  });
  expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Intervals, { endRemoteAccess: true });
});

it('keeps the present confirm and sends nothing for an API key intervals.icu source', async () => {
  library = [intervals({ scheme: FfiSourceScheme.ApiKey })];
  render(<Sources />);

  fireEvent.press(screen.getByTestId('source-remove-intervals'));
  expect(alertSpy.mock.calls[0]![1]).toBe('sources.removeMessage');

  await act(async () => {
    confirmLastDialog();
  });
  expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Intervals, { endRemoteAccess: false });
});

it('shows a notice when the removal could not end the access at intervals.icu', async () => {
  library = [intervals({ scheme: FfiSourceScheme.Oauth })];
  removeSource.mockImplementationOnce(async (kind) => {
    library = library.filter((held) => held.kind !== kind);
    removed = [...removed, removedProvider(kind)];
    return { remoteAccessEnded: false };
  });
  render(<Sources />);

  fireEvent.press(screen.getByTestId('source-remove-intervals'));
  await act(async () => {
    confirmLastDialog();
  });
  expect(screen.getByText('sources.removeAccessNotEnded')).toBeTruthy();
});
