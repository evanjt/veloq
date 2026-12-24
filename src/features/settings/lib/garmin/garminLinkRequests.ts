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
  FfiSourceKind,
  GarminKeyStatus,
  type FfiGarminPull,
  type FfiLinkGarminAnswer,
  type FfiPhoneAsk,
  type FfiProviderRemoval,
} from 'veloqrs';

import { i18n } from '@/i18n';
import { useAuthStore } from '@/shared/app/AuthStore';
import { readGarminPull } from '@/shared/native/garminPull';
import { postPanelNotice } from '../notifications/panelNotice';

import { removalOf } from '../sourceRemoval';
import { connectGarminKey, readGarminAccount, readGarminConnectorState } from './garminConnector';

/** The part of the engine the handler calls. */
interface GarminLinkEngine {
  phoneRequest(): FfiPhoneAsk | null;
  phoneSecret(id: number): string | null;
  phoneAnswer(id: number, answer: FfiLinkGarminAnswer): boolean;
  phoneOpen(id: number): boolean;
}

/** How often the engine is asked whether the ask an Allow prompt serves is still held. */
const ASK_OPEN_POLL_MS = 500;

interface Deps {
  engine: GarminLinkEngine;
  /**
   * Asks the athlete to allow a key from the named browser; resolves false on a refusal. The
   * prompt is taken down, and resolves false, when `ended` aborts because the ask is over.
   */
  allow: (browser: string, ended: AbortSignal) => Promise<boolean>;
  /** Tells the athlete a late Allow kept nothing, because the browser stopped waiting. */
  lapsed?: () => void;
  connect?: typeof connectGarminKey;
  /** Removes the Garmin source through the store, the one owner of removal. */
  disconnect?: () => Promise<unknown>;
  state?: typeof readGarminConnectorState;
  account?: typeof readGarminAccount;
  pull?: () => FfiGarminPull | undefined;
  removal?: () => FfiProviderRemoval | undefined;
}

/** An answer; `account`, `pull`, `removal` and `replaced` are left off when there is none. */
function said(
  status: string,
  account?: string,
  pull?: FfiGarminPull,
  removal?: FfiProviderRemoval,
  replaced?: number
): FfiLinkGarminAnswer {
  const answer: FfiLinkGarminAnswer = { status };
  if (account !== undefined) answer.account = account;
  if (pull !== undefined) answer.pull = pull;
  if (removal !== undefined) answer.removal = removal;
  if (replaced !== undefined) answer.replaced = replaced;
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

/** Where the connector stands, with the account, the pull and the removal answer the phone reads. */
async function standing(deps: Deps): Promise<FfiLinkGarminAnswer> {
  const state = await (deps.state ?? readGarminConnectorState)();
  const account = state === 'connected' ? await accountName(deps) : undefined;
  const removal =
    state === 'off' ? undefined : (deps.removal ?? (() => removalOf(FfiSourceKind.Garmin)))();
  return said(state, account, (deps.pull ?? readGarminPull)(), removal);
}

/** The notice for an Allow that came after the browser stopped waiting. */
function tellLapsed(): void {
  void postPanelNotice({
    id: 'garmin-key-lapsed',
    title: i18n.t('remoteLink.garminLapsedTitle'),
    body: i18n.t('remoteLink.garminLapsedMessage'),
  });
}

/**
 * Whether the athlete allows the key, asked only while the engine still holds the ask. When the
 * ask ends first the prompt is withdrawn, so a prompt for a lapsed ask never stands over the next.
 */
async function allowedWhileOpen(ask: FfiPhoneAsk, deps: Deps): Promise<boolean> {
  const ended = new AbortController();
  const watch = setInterval(() => {
    if (!deps.engine.phoneOpen(ask.id)) ended.abort();
  }, ASK_OPEN_POLL_MS);
  try {
    return await deps.allow(ask.browser, ended.signal);
  } finally {
    clearInterval(watch);
  }
}

/**
 * Keeps the key of a connect ask. `allowed` is an Allow the athlete already gave, for an earlier
 * ask of the same browser that lapsed before they tapped it.
 */
async function connectKey(
  ask: FfiPhoneAsk,
  deps: Deps,
  allowed = false
): Promise<FfiLinkGarminAnswer> {
  if (!allowed && !(await allowedWhileOpen(ask, deps))) return said('refused');
  const key = deps.engine.phoneSecret(ask.id);
  if (key === null) {
    // The browser pasted again after this ask lapsed, and the Allow on screen was for the first
    // paste. The next waiting key is the one the athlete means, so the one Allow serves it.
    const next = deps.engine.phoneRequest();
    if (next === null) {
      (deps.lapsed ?? tellLapsed)();
    } else {
      deps.engine.phoneAnswer(next.id, await answerAsk(next, deps, true));
    }
    return said('refused');
  }
  let status: GarminKeyStatus;
  let replaced: number | undefined;
  try {
    status = await (deps.connect ?? connectGarminKey)(key, {
      onReplaced: (kept) => {
        replaced = kept;
      },
    });
  } catch {
    return said('notKept');
  }
  const account = status === GarminKeyStatus.Connected ? await accountName(deps) : undefined;
  return said(KEY_STATUS[status], account, undefined, undefined, replaced);
}

/** The store's removal of the Garmin source, which is what the phone's own Disconnect runs. */
const removeGarminSource = (): Promise<unknown> =>
  useAuthStore.getState().removeSource(FfiSourceKind.Garmin);

/**
 * Removes the source so the session resolves again from what the library still lists. A closed
 * library refuses the removal, and the state read after it says what is still kept.
 */
async function disconnect(deps: Deps): Promise<FfiLinkGarminAnswer> {
  try {
    await (deps.disconnect ?? removeGarminSource)();
  } catch {
    // The state read below says what is still kept.
  }
  return said(await (deps.state ?? readGarminConnectorState)());
}

async function answerAsk(
  ask: FfiPhoneAsk,
  deps: Deps,
  allowed = false
): Promise<FfiLinkGarminAnswer> {
  try {
    if (ask.kind === 'connectKey') return await connectKey(ask, deps, allowed);
    if (ask.kind === 'disconnect') return await disconnect(deps);
    return await standing(deps);
  } catch {
    // Not `off`: that says no key is held, and a failed read says nothing of the kind.
    return said('unread');
  }
}

/** Answer the next waiting request, if there is one. Resolves true when one was answered. */
export async function answerNextGarminRequest(deps: Deps): Promise<boolean> {
  const ask = deps.engine.phoneRequest();
  if (ask === null) return false;
  deps.engine.phoneAnswer(ask.id, await answerAsk(ask, deps));
  return true;
}
