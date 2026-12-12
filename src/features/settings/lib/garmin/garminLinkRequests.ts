/**
 * The phone's side of the Garmin requests a linked browser makes.
 *
 * The key lives in the phone's keychain, so the engine holds a browser's
 * request until the app answers it. A key is kept only after the athlete
 * allows it here, and it goes through the same `connectGarminKey` the
 * settings screen uses. The answer carries the status and the account name,
 * never the key.
 */

import {
  GarminKeyStatus,
  type FfiGarminPull,
  type FfiLinkGarminAnswer,
  type FfiPhoneAsk,
} from 'veloqrs';

import { readGarminPull } from '@/shared/native/garminPull';

import {
  connectGarminKey,
  disconnectGarmin,
  readGarminAccount,
  readGarminConnectorState,
} from './garminConnector';

/** The part of the engine the handler calls. */
interface GarminLinkEngine {
  phoneRequest(): FfiPhoneAsk | null;
  phoneSecret(id: number): string | null;
  phoneAnswer(id: number, answer: FfiLinkGarminAnswer): boolean;
}

interface Deps {
  engine: GarminLinkEngine;
  /** Asks the athlete to allow a key from the named browser; resolves false on a refusal. */
  allow: (browser: string) => Promise<boolean>;
  connect?: typeof connectGarminKey;
  disconnect?: typeof disconnectGarmin;
  state?: typeof readGarminConnectorState;
  account?: typeof readGarminAccount;
  pull?: () => FfiGarminPull | undefined;
}

/** An answer; `account` and `pull` are left off when there is none. */
function said(status: string, account?: string, pull?: FfiGarminPull): FfiLinkGarminAnswer {
  const answer: FfiLinkGarminAnswer = { status };
  if (account !== undefined) answer.account = account;
  if (pull !== undefined) answer.pull = pull;
  return answer;
}

const KEY_STATUS: Record<GarminKeyStatus, string> = {
  [GarminKeyStatus.Connected]: 'connected',
  [GarminKeyStatus.Rejected]: 'rejected',
  [GarminKeyStatus.Malformed]: 'malformed',
  [GarminKeyStatus.Unreachable]: 'unreachable',
  [GarminKeyStatus.NoActivityAccess]: 'noActivityAccess',
};

/** The account's name for the page, or none when Garmin gives none. */
async function accountName(deps: Deps): Promise<string | undefined> {
  const account = await (deps.account ?? readGarminAccount)();
  return account?.displayName ?? account?.accountId;
}

/** Where the connector stands, with the account and the pull the phone reads. */
async function standing(deps: Deps): Promise<FfiLinkGarminAnswer> {
  const state = await (deps.state ?? readGarminConnectorState)();
  const account = state === 'connected' ? await accountName(deps) : undefined;
  return said(state, account, (deps.pull ?? readGarminPull)());
}

async function connectKey(ask: FfiPhoneAsk, deps: Deps): Promise<FfiLinkGarminAnswer> {
  if (!(await deps.allow(ask.browser))) return said('refused');
  const key = deps.engine.phoneSecret(ask.id);
  if (key === null) return said('refused');
  let status: GarminKeyStatus;
  try {
    status = await (deps.connect ?? connectGarminKey)(key);
  } catch {
    return said('notKept');
  }
  const account = status === GarminKeyStatus.Connected ? await accountName(deps) : undefined;
  return said(KEY_STATUS[status], account);
}

async function disconnect(deps: Deps): Promise<FfiLinkGarminAnswer> {
  try {
    await (deps.disconnect ?? disconnectGarmin)();
  } catch {
    // The state read below says what is still kept.
  }
  return said(await (deps.state ?? readGarminConnectorState)());
}

/** Answer the next waiting request, if there is one. Resolves true when one was answered. */
export async function answerNextGarminRequest(deps: Deps): Promise<boolean> {
  const ask = deps.engine.phoneRequest();
  if (ask === null) return false;
  let answer: FfiLinkGarminAnswer;
  try {
    if (ask.kind === 'connectKey') answer = await connectKey(ask, deps);
    else if (ask.kind === 'disconnect') answer = await disconnect(deps);
    else answer = await standing(deps);
  } catch {
    answer = said('off');
  }
  deps.engine.phoneAnswer(ask.id, answer);
  return true;
}
