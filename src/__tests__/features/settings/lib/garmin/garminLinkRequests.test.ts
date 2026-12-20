import {
  FfiGarminPullPhase,
  GarminKeyStatus,
  type FfiGarminPull,
  type FfiLinkGarminAnswer,
  type FfiPhoneAsk,
  settings,
} from 'veloqrs';

import { answerNextGarminRequest } from '@/features/settings/lib/garmin/garminLinkRequests';
import { readGarminPull } from '@/shared/native/garminPull';

const KEY = 'tkn-0123456789-abcdef';

function setup(
  options: { ask?: FfiPhoneAsk | null; allowed?: boolean; pull?: FfiGarminPull | undefined } = {}
) {
  const ask: FfiPhoneAsk | null =
    options.ask === undefined ? { id: 7, kind: 'connectKey', browser: 'Laptop' } : options.ask;
  const engine = {
    phoneRequest: jest.fn(() => ask),
    phoneSecret: jest.fn((): string | null => KEY),
    phoneAnswer: jest.fn((_id: number, _answer: FfiLinkGarminAnswer) => true),
  };
  const allow = jest.fn(() => Promise.resolve(options.allowed ?? true));
  const connect = jest.fn((_key: string) => Promise.resolve(GarminKeyStatus.Connected));
  const disconnect = jest.fn(() => Promise.resolve());
  const state = jest.fn(() => Promise.resolve('connected' as const));
  const account = jest.fn(() => Promise.resolve({ displayName: 'Sam R' }));
  const pull = jest.fn((): FfiGarminPull | undefined => options.pull);
  const deps = { engine, allow, connect, disconnect, state, account, pull };
  return { deps, engine, allow, connect, disconnect, state, account, pull };
}

describe("the phone answering a browser's Garmin requests", () => {
  it('keeps a pasted key through the settings path, once, only after the athlete allows it', async () => {
    const { deps, engine, allow, connect } = setup();
    await expect(answerNextGarminRequest(deps)).resolves.toBe(true);
    expect(allow).toHaveBeenCalledWith('Laptop');
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith(KEY);
    expect(allow.mock.invocationCallOrder[0]).toBeLessThan(
      engine.phoneSecret.mock.invocationCallOrder[0]
    );
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, { status: 'connected', account: 'Sam R' });
    expect(JSON.stringify(engine.phoneAnswer.mock.calls.map(([, answer]) => answer))).not.toContain(
      KEY
    );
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
    const { deps, engine, connect } = setup();
    engine.phoneSecret.mockReturnValueOnce(null);
    await answerNextGarminRequest(deps);
    expect(connect).not.toHaveBeenCalled();
    expect(engine.phoneAnswer).toHaveBeenCalledWith(7, { status: 'refused' });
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

  it('answers the state without a pull while no Garmin key is held', async () => {
    const { deps, engine } = setup({ ask: { id: 11, kind: 'state', browser: 'Laptop' } });
    deps.state.mockResolvedValueOnce('off' as never);
    await answerNextGarminRequest(deps);
    expect(engine.phoneAnswer).toHaveBeenCalledWith(11, { status: 'off' });
    expect(engine.phoneAnswer.mock.calls[0][1]).not.toHaveProperty('pull');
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
