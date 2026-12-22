/**
 * Scenario: a library holds an intervals.icu account signed in by API key and
 * a Garmin key, and the athlete opens the Sources screen.
 *
 * Expected behaviour: every source the engine lists shows with its state, the
 * OAuth action starts the OAuth flow without ending the session, and removing
 * a source asks once and then leaves the other source and the session alone.
 */

import React from 'react';
import { Alert, Platform, StyleSheet, type AlertButton } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import {
  FfiProviderAction,
  FfiProviderState,
  FfiPullTrigger,
  FfiSourceKind,
  FfiSourceScheme,
  FfiSyncErrorReason,
  settings,
  sync,
  type FfiProvider,
  type FfiRemovedProvider,
} from 'veloqrs';

import { AddSourceSheet } from '@/features/settings/components/AddSourceSheet';
import { SourceDetail, SourcesList } from '@/features/settings/components/SourcesList';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { registerHealthPullers } from '@/shared/native/pullSources';
import { takeLoginEntrySection } from '@/shared/app/loginEntrySection';
import * as health from '@/features/health';
import { colors } from '@/theme';
import { useUploadPermissionStore } from '@/features/recording/light';
import { formatClockOrDate } from '@/shared/format/format';
import { accountScreen, provider, removal, removedProvider } from '../__shared__/accountScreen';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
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
  switchToApiKeySignIn: (deps: unknown) =>
    jest.requireActual('@/features/auth/lib/signOut').switchToApiKeySignIn(deps),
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
const removeSource = jest.fn(async (kind: FfiSourceKind) => {
  library = library.filter((held) => held.kind !== kind);
  removed = [...removed, removedProvider(kind)];
});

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

it('lists a removed source with no error line and nothing to remove', () => {
  library = [library[0]!];
  removed = [removedProvider(FfiSourceKind.Garmin, { lastReadAt: 1_700_000_500 })];
  render(<Sources />);

  expect(screen.getByTestId('source-state-garmin')).toHaveTextContent('sources.removed');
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

  it('ends an OAuth session through the API key switch and opens the key form', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    render(<Sources />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-use-key-intervals'));
    });

    await waitFor(() => expect(clearCredentials).toHaveBeenCalledTimes(1));
    expect(exitFilesMode).not.toHaveBeenCalled();
    expect(takeLoginEntrySection()).toBe('apiKey');
    expect(removeSource).not.toHaveBeenCalled();
  });

  it('keeps the files exit for a Garmin session, whose sign-out would disconnect Garmin', async () => {
    useAuthStore.setState({ authMethod: 'garmin' });
    render(<Sources />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-use-key-intervals'));
    });

    await waitFor(() => expect(exitFilesMode).toHaveBeenCalledTimes(1));
    expect(clearCredentials).not.toHaveBeenCalled();
    expect(takeLoginEntrySection()).toBe('apiKey');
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

it('asks once, then removes Garmin and leaves intervals.icu listed with the session alive', async () => {
  render(<Sources />);

  fireEvent.press(screen.getByTestId('source-remove-garmin'));
  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(removeSource).not.toHaveBeenCalled();

  await act(async () => {
    confirmLastDialog();
  });

  expect(removeSource).toHaveBeenCalledWith(FfiSourceKind.Garmin);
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
  });

  it('draws no line when the offer is not the link', () => {
    render(<SourcesList />);

    expect(screen.queryByTestId('sources-link-intervals')).toBeNull();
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
      expect(within(row).getByText(`sources.addDetail.${id}`)).toBeTruthy();
    }
    expect(screen.queryByText(/^sources\.add:/)).toBeNull();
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
  enableAppleWellness: () => mockEnableWellness(),
  disableAppleWellness: () => mockDisableWellness(),
  isAppleWellnessOn: () => mockWellnessOn(),
  connectAppleHealth: () => mockConnect(),
  readAppleHealthIfEnabled: () => mockReadApple(),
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
