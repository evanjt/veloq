import '@/composition/lifecycleRegistrations';
import { Alert } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  FfiGarminPullPhase,
  FfiSourceKind,
  FfiSourceRun,
  FfiSourceScheme,
  FfiSourceState,
  GarminKeyStatus,
  type FfiGarminPull,
  type FfiLibrarySourceEntry,
  type FfiLinkGarminAnswer,
  type FfiPhoneAsk,
  type FfiProviderRemoval,
  settings,
} from 'veloqrs';

import { answerNextGarminRequest } from '@/features/settings/lib/garmin/garminLinkRequests';
import { useAuthStore } from '@/shared/app/AuthStore';
import { GARMIN_KEY_STORAGE_KEY } from '@/shared/app/credentialKeychain';
import { garminAthleteId } from '@/shared/app/storedSession';
import { readGarminPull } from '@/shared/native/garminPull';
import { forgetFilesSession, readFilesSession } from '@/shared/storage/filesSession';

const mockPostNotice = jest.fn();
jest.mock('@/features/settings/lib/notifications/panelNotice', () => ({
  postPanelNotice: (...args: unknown[]) => mockPostNotice(...args),
}));

const KEY = 'tkn-0123456789-abcdef';

function setup(
  options: {
    ask?: FfiPhoneAsk | null;
    allowed?: boolean;
    pull?: FfiGarminPull | undefined;
    removal?: FfiProviderRemoval | undefined;
  } = {}
) {
  const ask: FfiPhoneAsk | null =
    options.ask === undefined ? { id: 7, kind: 'connectKey', browser: 'Laptop' } : options.ask;
  const engine = {
    phoneRequest: jest.fn(() => ask),
    phoneSecret: jest.fn((_id: number): string | null => KEY),
    phoneAnswer: jest.fn((_id: number, _answer: FfiLinkGarminAnswer) => true),
    phoneOpen: jest.fn((_id: number) => true),
  };
  const allow = jest.fn((_browser: string, _ended?: AbortSignal) =>
    Promise.resolve(options.allowed ?? true)
  );
  const connect = jest.fn((_key: string, _options?: { onReplaced?: (kept: number) => void }) =>
    Promise.resolve(GarminKeyStatus.Connected)
  );
  const disconnect = jest.fn(() => Promise.resolve());
  const state = jest.fn(() => Promise.resolve('connected' as const));
  const account = jest.fn(() => Promise.resolve({ displayName: 'Sam R' }));
  const pull = jest.fn((): FfiGarminPull | undefined => options.pull);
  const removal = jest.fn((): FfiProviderRemoval | undefined => options.removal);
  const lapsed = jest.fn();
  const deps = { engine, allow, connect, disconnect, state, account, pull, removal, lapsed };
  return { deps, engine, allow, connect, disconnect, state, account, pull, removal, lapsed };
}

describe("the phone answering a browser's Garmin requests", () => {
  it('withdraws the Allow prompt once the engine says the ask ended, and keeps nothing', async () => {
    jest.useFakeTimers();
    try {
      const { deps, engine, allow, connect } = setup();
      let signal: AbortSignal | undefined;
      allow.mockImplementation(
        (_browser: string, ended?: AbortSignal) =>
          new Promise<boolean>((resolve) => {
            signal = ended;
            ended?.addEventListener('abort', () => resolve(false));
          })
      );
      const answered = answerNextGarminRequest(deps);
      await jest.advanceTimersByTimeAsync(1000);
      expect(signal?.aborted).toBe(false);
      engine.phoneOpen.mockReturnValue(false);
      await jest.advanceTimersByTimeAsync(1000);
      expect(signal?.aborted).toBe(true);
      await answered;
      expect(connect).not.toHaveBeenCalled();
      expect(engine.phoneSecret).not.toHaveBeenCalled();
      engine.phoneOpen.mockClear();
      await jest.advanceTimersByTimeAsync(5000);
      expect(engine.phoneOpen).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops watching the ask once the athlete has chosen', async () => {
    jest.useFakeTimers();
    try {
      const { deps, engine } = setup();
      await answerNextGarminRequest(deps);
      engine.phoneOpen.mockClear();
      await jest.advanceTimersByTimeAsync(5000);
      expect(engine.phoneOpen).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps a pasted key through the settings path, once, only after the athlete allows it', async () => {
    const { deps, engine, allow, connect } = setup();
    await expect(answerNextGarminRequest(deps)).resolves.toBe(true);
    expect(allow).toHaveBeenCalledWith('Laptop', expect.anything());
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith(KEY, { onReplaced: expect.any(Function) });
    expect(allow.mock.invocationCallOrder[0]).toBeLessThan(
      engine.phoneSecret.mock.invocationCallOrder[0]
    );
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, { status: 'connected', account: 'Sam R' });
    expect(JSON.stringify(engine.phoneAnswer.mock.calls.map(([, answer]) => answer))).not.toContain(
      KEY
    );
  });

  it('carries the rides another account left behind, so the browser shows the notice', async () => {
    const { deps, engine, connect } = setup();
    connect.mockImplementationOnce((_key, options) => {
      options?.onReplaced?.(7);
      return Promise.resolve(GarminKeyStatus.Connected);
    });
    await answerNextGarminRequest(deps);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, {
      status: 'connected',
      account: 'Sam R',
      replaced: 7,
    });
  });

  it('keeps nothing when the athlete refuses, and never takes the key', async () => {
    const { deps, engine, connect } = setup({ allowed: false });
    await answerNextGarminRequest(deps);
    expect(connect).not.toHaveBeenCalled();
    expect(engine.phoneSecret).not.toHaveBeenCalled();
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, { status: 'refused' });
  });

  it('answers a key Garmin refuses with the reason and no account', async () => {
    const { deps, engine, account } = setup();
    deps.connect.mockResolvedValueOnce(GarminKeyStatus.Rejected);
    await answerNextGarminRequest(deps);
    expect(account).not.toHaveBeenCalled();
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, { status: 'rejected' });
  });

  it('answers a keychain failure as not kept, without the key', async () => {
    const { deps, engine } = setup();
    deps.connect.mockRejectedValueOnce(new Error(`write failed for ${KEY}`));
    await answerNextGarminRequest(deps);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, { status: 'notKept' });
    expect(JSON.stringify(engine.phoneAnswer.mock.calls.map(([, answer]) => answer))).not.toContain(
      KEY
    );
  });

  it('refuses when the engine no longer holds the key', async () => {
    const { deps, engine, connect, lapsed } = setup();
    engine.phoneSecret.mockReturnValueOnce(null);
    engine.phoneRequest.mockReturnValueOnce({ id: 7, kind: 'connectKey', browser: 'Laptop' });
    engine.phoneRequest.mockReturnValue(null);
    await answerNextGarminRequest(deps);
    expect(connect).not.toHaveBeenCalled();
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, { status: 'refused' });
    expect(lapsed).toHaveBeenCalledTimes(1);
  });

  it('leaves the lapsed notice in the notification panel, never a dialog', async () => {
    const { deps, engine } = setup();
    const { lapsed: _lapsed, ...withDefaultNotice } = deps;
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    engine.phoneSecret.mockReturnValueOnce(null);
    engine.phoneRequest.mockReturnValueOnce({ id: 7, kind: 'connectKey', browser: 'Laptop' });
    engine.phoneRequest.mockReturnValue(null);
    await answerNextGarminRequest(withDefaultNotice);
    expect(alert).not.toHaveBeenCalled();
    expect(mockPostNotice).toHaveBeenCalledTimes(1);
    expect(mockPostNotice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'garmin-key-lapsed' })
    );
  });

  it('connects the key of the next waiting ask when the Allow was for one that lapsed', async () => {
    const { deps, engine, allow, connect, lapsed } = setup();
    engine.phoneRequest.mockReturnValueOnce({ id: 7, kind: 'connectKey', browser: 'Laptop' });
    engine.phoneRequest.mockReturnValueOnce({ id: 8, kind: 'connectKey', browser: 'Laptop' });
    engine.phoneSecret.mockImplementation((id: number) => (id === 8 ? KEY : null));
    await answerNextGarminRequest(deps);
    expect(allow).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith(KEY, expect.anything());
    expect(engine.phoneAnswer).toHaveBeenCalledWith(8, { status: 'connected', account: 'Sam R' });
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, { status: 'refused' });
    expect(lapsed).not.toHaveBeenCalled();
  });

  it('shows no lapsed notice when the athlete refuses in time', async () => {
    const { deps, lapsed } = setup({ allowed: false });
    await answerNextGarminRequest(deps);
    expect(lapsed).not.toHaveBeenCalled();
  });

  it('does nothing when no request waits', async () => {
    const { deps, engine } = setup({ ask: null });
    await expect(answerNextGarminRequest(deps)).resolves.toBe(false);
    expect(engine.phoneAnswer).not.toHaveBeenCalled();
  });

  it('disconnects without asking, and reports where the connector then stands', async () => {
    const { deps, engine, allow, disconnect } = setup({
      ask: { id: 8, kind: 'disconnect', browser: 'Laptop' },
    });
    deps.state.mockResolvedValueOnce('off' as never);
    await answerNextGarminRequest(deps);
    expect(allow).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(8, { status: 'off' });
  });

  it('answers unread, not off, when the state after a disconnect cannot be read', async () => {
    const { deps, engine } = setup({ ask: { id: 8, kind: 'disconnect', browser: 'Laptop' } });
    deps.state.mockRejectedValueOnce(new Error('library closed') as never);
    await answerNextGarminRequest(deps);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(8, { status: 'unread' });
  });

  it('reports the state with the account only while connected', async () => {
    const { deps, engine } = setup({ ask: { id: 9, kind: 'state', browser: 'Laptop' } });
    await answerNextGarminRequest(deps);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(9, { status: 'connected', account: 'Sam R' });
    deps.state.mockResolvedValueOnce('keyNeeded' as never);
    await answerNextGarminRequest(deps);
    expect(engine.phoneAnswer).toHaveBeenLastCalledWith(9, { status: 'keyNeeded' });
  });

  it('answers the state with the pull the phone reads, its phase and counts', async () => {
    const pull: FfiGarminPull = {
      phase: FfiGarminPullPhase.Running,
      stored: 12,
      reachedMonth: '2025-03',
      backfillDone: false,
      givenUp: 2,
    };
    const {
      deps,
      engine,
      pull: read,
    } = setup({
      ask: { id: 10, kind: 'state', browser: 'Laptop' },
      pull,
    });
    await answerNextGarminRequest(deps);
    expect(read).toHaveBeenCalledTimes(1);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(10, {
      status: 'connected',
      account: 'Sam R',
      pull,
    });
  });

  it('answers the state with what removing Garmin keeps and deletes', async () => {
    const removal: FfiProviderRemoval = {
      shared: [],
      onlyHere: 40,
      forgetsProfile: true,
      stops: [],
      hiddenPlanned: 0,
      waitingUploads: 0,
    };
    const { deps, engine } = setup({ ask: { id: 12, kind: 'state', browser: 'Laptop' }, removal });
    await answerNextGarminRequest(deps);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(12, {
      status: 'connected',
      account: 'Sam R',
      removal,
    });
  });

  it('answers the state without a pull while no Garmin key is held', async () => {
    const { deps, engine } = setup({ ask: { id: 11, kind: 'state', browser: 'Laptop' } });
    deps.state.mockResolvedValueOnce('off' as never);
    await answerNextGarminRequest(deps);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(11, { status: 'off' });
    expect(engine.phoneAnswer.mock.calls[0][1]).not.toHaveProperty('pull');
  });
});

describe("the phone answering a laptop's Garmin disconnect in a Garmin-only session", () => {
  const disconnectAsk: FfiPhoneAsk = { id: 8, kind: 'disconnect', browser: 'Laptop' };
  let keychain: Map<string, string>;
  let library: FfiLibrarySourceEntry[];

  beforeEach(async () => {
    jest.clearAllMocks();
    await forgetFilesSession();
    keychain = new Map([[GARMIN_KEY_STORAGE_KEY, KEY]]);
    jest
      .mocked(SecureStore.getItemAsync)
      .mockImplementation(async (key: string) => keychain.get(key) ?? null);
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key: string) => {
      keychain.delete(key);
    });
    library = [
      {
        kind: FfiSourceKind.Garmin,
        scheme: FfiSourceScheme.PersonalKey,
        enabled: true,
        state: FfiSourceState.Connected,
        addedAt: 1_765_000_000,
        needsAccess: false,
        run: FfiSourceRun.Idle.new(),
      },
    ];
    jest
      .mocked(settings.getLibrarySources)
      .mockImplementation(() => library.map((source) => ({ ...source })));
    jest.mocked(settings.removeLibrarySource).mockImplementation(async (kind) => {
      const held = library.find((source) => source.kind === kind && source.enabled);
      if (held) held.enabled = false;
      return { removed: held !== undefined, ridesLeftUnheld: 0, stillConnected: [] };
    });
    useAuthStore.setState({
      apiKey: null,
      accessToken: null,
      athleteId: garminAthleteId('g-account'),
      isLoading: false,
      isAuthenticated: true,
      isDemoMode: false,
      authMethod: 'garmin',
      sessionExpired: null,
    });
  });

  function phone(ask: FfiPhoneAsk) {
    const engine = {
      phoneRequest: jest.fn((): FfiPhoneAsk | null => ask),
      phoneSecret: jest.fn((): string | null => KEY),
      phoneOpen: jest.fn((_id: number) => true),
      phoneAnswer: jest.fn((_id: number, _answer: FfiLinkGarminAnswer) => true),
    };
    return { engine, deps: { engine, allow: jest.fn(async () => true) } };
  }

  it('leaves the library open as a files session, and a relaunch stays signed in', async () => {
    const { engine, deps } = phone(disconnectAsk);

    await expect(answerNextGarminRequest(deps)).resolves.toBe(true);

    expect(engine.phoneAnswer).toHaveBeenCalledWith(8, { status: 'off' });
    expect(keychain.has(GARMIN_KEY_STORAGE_KEY)).toBe(false);
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'files' });
    await expect(readFilesSession()).resolves.toBe(true);

    useAuthStore.setState({
      athleteId: null,
      isAuthenticated: false,
      authMethod: null,
    });
    await useAuthStore.getState().initialise();

    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'files' });
  });

  it('answers the state and keeps the session when the library is closed', async () => {
    jest.mocked(settings.getLibrarySources).mockImplementation(() => undefined);
    const { engine, deps } = phone(disconnectAsk);

    await expect(answerNextGarminRequest(deps)).resolves.toBe(true);

    expect(engine.phoneAnswer).toHaveBeenCalledWith(8, { status: 'connected' });
    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: true,
      authMethod: 'garmin',
    });
  });
});

describe('readGarminPull', () => {
  const detail = jest.spyOn(settings, 'getJobDetailData');
  afterEach(() => detail.mockReset());

  it('reads the pull off the Garmin pull job page', () => {
    const pull = { phase: FfiGarminPullPhase.Running, backfillDone: false } as FfiGarminPull;
    detail.mockReturnValue({ garminPull: pull } as never);
    expect(readGarminPull()).toBe(pull);
    expect(detail).toHaveBeenCalledWith('garminPull');
  });

  it('is undefined while no key is held', () => {
    detail.mockReturnValue({ garminPull: undefined } as never);
    expect(readGarminPull()).toBeUndefined();
  });

  it('is undefined when the engine cannot answer', () => {
    detail.mockImplementation(() => {
      throw new Error('engine down');
    });
    expect(readGarminPull()).toBeUndefined();
  });
});
