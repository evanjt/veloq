/**
 * Scenario: a library holds an intervals.icu account signed in by API key and
 * a Garmin key, and the athlete opens the Sources screen.
 *
 * Expected behaviour: every source the engine lists shows with its state, the
 * OAuth action starts the OAuth flow without ending the session, and removing
 * a source asks once and then leaves the other source and the session alone.
 */

import React from 'react';
import { Alert, Platform, type AlertButton } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import {
  FfiSourceKind,
  FfiSourceRun,
  FfiSourceScheme,
  FfiSyncErrorReason,
  settings,
  type FfiLibrarySourceEntry,
} from 'veloqrs';

import { SourcesList } from '@/features/settings/components/SourcesList';
import { useAuthStore } from '@/shared/app/AuthStore';
import { formatClockOrDate } from '@/shared/format/format';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
const mockRequestAccess = jest.fn(async () => true);
const mockOffered = { value: false };
const mockInstalled = { value: true };
const mockIsInstalled = jest.fn(async () => mockInstalled.value);
jest.mock('@/features/health/lib/healthConnectRead', () => ({
  requestHealthConnectAccess: () => mockRequestAccess(),
}));

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());

const mockStartOAuth = jest.fn(async () => undefined);
jest.mock('@/features/auth', () => ({
  useOAuthLogin: () => ({ handleOAuthLogin: mockStartOAuth, isLoading: false }),
}));

const mockNavigate = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  navigateTo: (...args: unknown[]) => mockNavigate(...args),
}));

const alertSpy = jest.spyOn(Alert, 'alert');

function entry(
  kind: FfiSourceKind,
  scheme: FfiSourceScheme | undefined,
  more: Partial<FfiLibrarySourceEntry> = {}
): FfiLibrarySourceEntry {
  return {
    kind,
    ...(scheme ? { scheme } : {}),
    enabled: true,
    addedAt: 1_700_000_000,
    run: FfiSourceRun.Idle.new(),
    ...more,
  };
}

let library: FfiLibrarySourceEntry[];
const removeSource = jest.fn(async (kind: string) => {
  const engineKind = kind === 'intervals' ? FfiSourceKind.Intervals : FfiSourceKind.Garmin;
  library = library.map((s) => (s.kind === engineKind ? { ...s, enabled: false } : s));
});

beforeEach(() => {
  jest.clearAllMocks();
  mockAppleOffered.value = true;
  mockInstalled.value = true;
  library = [
    entry(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey, {
      accountRef: 'i4242',
      lastSuccessAt: 1_700_000_500,
    }),
    entry(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey, {
      lastError: 'key_rejected',
      lastErrorReason: FfiSyncErrorReason.Unauthorized,
    }),
  ];
  jest.mocked(settings.getLibrarySources).mockImplementation(() => library.map((s) => ({ ...s })));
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
  render(<SourcesList />);

  expect(screen.getByTestId('source-row-intervals')).toBeTruthy();
  expect(screen.getByTestId('source-row-garmin')).toBeTruthy();
  expect(screen.getByTestId('source-state-intervals')).toHaveTextContent('sources.connected');
  expect(screen.getByTestId('source-success-intervals')).toBeTruthy();
  expect(screen.getByTestId('source-error-garmin')).toHaveTextContent(
    'emptyState.syncError.reason.unauthorized:{"source":"sources.kind.garmin"}'
  );
});

it('names a failed source by its translated reason, never the stored engine text', () => {
  render(<SourcesList />);

  expect(screen.queryByText(/key_rejected/)).toBeNull();
});

it('shows the Internal line, not a stored message the reason does not name', () => {
  library = [
    library[0]!,
    entry(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey, {
      lastError: 'Sync stopped unexpectedly in the pull loop',
      lastErrorReason: FfiSyncErrorReason.Internal,
    }),
  ];
  render(<SourcesList />);

  expect(screen.getByTestId('source-error-garmin')).toHaveTextContent(
    'emptyState.syncError.reason.internal:{"source":"sources.kind.garmin"}'
  );
  expect(screen.queryByText(/unexpectedly/)).toBeNull();
});

it('shows the syncing state on a source that is running, and Connected on one that is idle', () => {
  library = [
    entry(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey, { run: FfiSourceRun.Running.new() }),
    library[1]!,
  ];
  render(<SourcesList />);

  expect(screen.getByTestId('source-state-intervals')).toHaveTextContent('sources.syncing');
  expect(screen.getByTestId('source-state-garmin')).toHaveTextContent('sources.connected');
});

it('shows the time a paused source resumes', () => {
  const resumesAtMs = 1_700_003_600_000;
  library = [
    entry(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey, {
      run: FfiSourceRun.Paused.new({ resumesAtMs }),
    }),
    library[1]!,
  ];
  render(<SourcesList />);

  expect(screen.getByTestId('source-state-intervals')).toHaveTextContent(
    `sources.pausedUntil:{"time":"${formatClockOrDate(resumesAtMs)}"}`
  );
});

it('shows no error line for a removed source', () => {
  library = [
    library[0]!,
    entry(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey, {
      enabled: false,
      lastError: 'key_rejected',
      lastErrorReason: FfiSyncErrorReason.Unauthorized,
    }),
  ];
  render(<SourcesList />);

  expect(screen.getByTestId('source-state-garmin')).toHaveTextContent('sources.removed');
  expect(screen.queryByTestId('source-error-garmin')).toBeNull();
});

it('starts the OAuth flow from an API-key source without ending the session', async () => {
  render(<SourcesList />);

  await act(async () => {
    fireEvent.press(screen.getByTestId('source-use-oauth-intervals'));
  });

  expect(mockStartOAuth).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'apiKey' });
  expect(removeSource).not.toHaveBeenCalled();
});

it('asks once, then removes Garmin and leaves intervals.icu listed with the session alive', async () => {
  render(<SourcesList />);

  fireEvent.press(screen.getByTestId('source-remove-garmin'));
  expect(alertSpy).toHaveBeenCalledTimes(1);
  expect(removeSource).not.toHaveBeenCalled();

  await act(async () => {
    confirmLastDialog();
  });

  expect(removeSource).toHaveBeenCalledWith('garmin');
  expect(screen.getByTestId('source-row-intervals')).toBeTruthy();
  expect(screen.getByTestId('source-state-garmin')).toHaveTextContent('sources.removed');
  expect(screen.getByTestId('source-add-garmin')).toBeTruthy();
  expect(useAuthStore.getState().isAuthenticated).toBe(true);
});

it('offers to add a source the library does not hold', () => {
  library = [library[1]!];
  render(<SourcesList />);

  expect(screen.queryByTestId('source-row-intervals')).toBeNull();
  fireEvent.press(screen.getByTestId('source-add-intervals'));
  expect(mockStartOAuth).toHaveBeenCalledTimes(1);
});

it('names a Health Connect source by its own label, not as a phone recording', () => {
  library = [...library, entry(FfiSourceKind.HealthConnect, undefined)];
  render(<SourcesList />);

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
    render(<SourcesList />);
    expect(screen.queryByTestId('source-add-healthConnect')).toBeNull();
  });

  it('is not offered on Android while the build does not offer it', () => {
    onPlatform('android');
    mockOffered.value = false;
    render(<SourcesList />);
    expect(screen.queryByTestId('source-add-healthConnect')).toBeNull();
  });

  it('is offered on Android once the build offers it and the phone has Health Connect', async () => {
    onPlatform('android');
    mockOffered.value = true;
    render(<SourcesList />);
    expect(await screen.findByTestId('source-add-healthConnect')).toBeTruthy();
    expect(mockIsInstalled).toHaveBeenCalledTimes(1);
  });

  it('is not offered on Android when the phone has no Health Connect', async () => {
    onPlatform('android');
    mockOffered.value = true;
    mockInstalled.value = false;
    render(<SourcesList />);

    await waitFor(() => expect(mockIsInstalled).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(screen.queryByTestId('source-add-healthConnect')).toBeNull();
  });

  it('keeps a connected Health Connect row listed and removable when the phone has no Health Connect', async () => {
    onPlatform('android');
    mockOffered.value = true;
    mockInstalled.value = false;
    library = [...library, entry(FfiSourceKind.HealthConnect, undefined)];
    render(<SourcesList />);

    await waitFor(() => expect(mockIsInstalled).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(screen.getByTestId('source-row-healthConnect')).toBeTruthy();
    expect(screen.getByTestId('source-remove-healthConnect')).toBeTruthy();
    expect(screen.queryByTestId('source-add-healthConnect')).toBeNull();
  });

  it('adds the source only once the permissions are granted', async () => {
    onPlatform('android');
    mockOffered.value = true;
    mockRequestAccess.mockResolvedValueOnce(true);
    render(<SourcesList />);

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
    render(<SourcesList />);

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
}));

describe('connecting Apple Health', () => {
  const originalOs = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOs });
  });
  function onPlatform(os: 'android' | 'ios') {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  }

  it('offers the row on iOS and connects the source when it is pressed', async () => {
    onPlatform('ios');
    render(<SourcesList />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-add-appleHealth'));
    });

    expect(mockConnect).toHaveBeenCalledTimes(1);
  });

  it('adds no source when Health access is not given', async () => {
    onPlatform('ios');
    mockConnect.mockResolvedValueOnce(false);
    render(<SourcesList />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-add-appleHealth'));
    });

    expect(screen.queryByTestId('source-row-appleHealth')).toBeNull();
  });

  it('is absent on Android', () => {
    onPlatform('android');
    render(<SourcesList />);
    expect(screen.queryByTestId('source-add-appleHealth')).toBeNull();
  });

  it('is not offered on iOS while the build holds Apple Health back', () => {
    onPlatform('ios');
    mockAppleOffered.value = false;
    render(<SourcesList />);
    expect(screen.queryByTestId('source-add-appleHealth')).toBeNull();
  });

  it('shows no wellness switch for a connected source while the build holds it back', () => {
    onPlatform('ios');
    mockAppleOffered.value = false;
    library = [...library, entry(FfiSourceKind.AppleHealth, undefined)];
    render(<SourcesList />);
    expect(screen.getByTestId('source-row-appleHealth')).toBeTruthy();
    expect(screen.queryByTestId('source-wellness-appleHealth')).toBeNull();
  });

  it('turns wellness on, then off, from the connected source', async () => {
    onPlatform('ios');
    library = [...library, entry(FfiSourceKind.AppleHealth, undefined)];
    render(<SourcesList />);
    const row = await screen.findByTestId('source-wellness-appleHealth');

    await act(async () => {
      fireEvent.press(row);
    });
    expect(mockEnableWellness).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.press(screen.getByTestId('source-wellness-appleHealth'));
    });
    expect(mockDisableWellness).toHaveBeenCalledTimes(1);
  });
});
