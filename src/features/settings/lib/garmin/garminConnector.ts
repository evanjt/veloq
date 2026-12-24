/**
 * The Garmin Personal key the athlete pastes.
 *
 * The key is a credential: it is kept in the keychain under the shared
 * credential options, held by the engine in memory, and written to no store,
 * setting or backup. The engine is the only caller of Garmin.
 */

import {
  FfiPullTrigger,
  FfiSourceAdd,
  FfiSourceKind,
  FfiSourceScheme,
  GarminKeyStatus,
  settings,
  type GarminAccount,
} from 'veloqrs';

import { announceReplacedAccount, useAuthStore } from '@/shared/app/AuthStore';
import { garminAthleteId } from '@/shared/app/storedSession';
import {
  SHARED_KEYCHAIN_OPTIONS,
  GARMIN_KEY_STORAGE_KEY,
  deleteCredential,
  readCredentialsWithMigration,
  secureStoreIo,
  type CredentialKeychainIo,
} from '@/shared/app/credentialKeychain';
import * as engineKey from '@/shared/native/garminKey';
import { pullSources } from '@/shared/native/pullSources';
import { GARMIN_KEY_PAGE } from '@/shared/net/garminKeyPage';
import { getSetting, removeSetting, setSetting } from '@/shared/storage';

import { parseGarminOfferRecord } from './garminOffer';

export { GARMIN_KEY_STORAGE_KEY };

export { GARMIN_KEY_PAGE };

/** The post in the intervals.icu forum thread that says what Garmin's terms mean for the data it shares. */
export const GARMIN_FORUM_THREAD =
  'https://forum.intervals.icu/t/api-access-to-intervals-icu/609/75';

/** The choices that belong to this device with its key. The record backup leaves them out. */
export const GARMIN_SETTING_KEYS = {
  feed: 'veloq-garmin-feed',
  upload: 'veloq-garmin-upload',
  /** The moment the automatic swap was switched on, or `false`. The engine reads the same row. */
  autoSwap: 'veloq-garmin-auto-swap',
  /** The outcome token that switched the automatic swap off. The engine writes it. */
  autoSwapStopped: 'veloq-garmin-auto-swap-stopped',
  /** The rides the automatic swap has dealt with. The engine writes it. */
  autoSwapHandled: 'veloq-garmin-auto-swap-handled',
  offerDeclinedAt: 'veloq-garmin-offer-declined-at',
} as const;

/** Where the connector stands: a key is kept, one was connected and is now missing, or none was. */
export type GarminConnectorState = 'connected' | 'keyNeeded' | 'off';

/** A kept key is connected whatever the flag says, and a flag with no key is a key the athlete must paste again. */
export function garminConnectorState(input: {
  enabled: boolean;
  keyKept: boolean;
}): GarminConnectorState {
  if (input.keyKept) return 'connected';
  return input.enabled ? 'keyNeeded' : 'off';
}

/** The choices kept on this device beside the key. */
export interface GarminChoices {
  feed: boolean;
  upload: boolean;
  autoSwap: boolean;
  /** The outcome token that switched the automatic swap off, or an empty string. */
  autoSwapStopped: string;
}

export async function readGarminChoices(): Promise<GarminChoices> {
  const [feed, upload, autoSwap, autoSwapStopped] = await Promise.all([
    getSetting(GARMIN_SETTING_KEYS.feed),
    getSetting(GARMIN_SETTING_KEYS.upload),
    getSetting(GARMIN_SETTING_KEYS.autoSwap),
    getSetting(GARMIN_SETTING_KEYS.autoSwapStopped),
  ]);
  return {
    feed: feed !== 'false',
    upload: upload === 'true',
    autoSwap: autoSwap != null && !Number.isNaN(Date.parse(autoSwap)),
    autoSwapStopped: autoSwapStopped ?? '',
  };
}

export const saveGarminFeed = (on: boolean): Promise<boolean> =>
  setSetting(GARMIN_SETTING_KEYS.feed, String(on));

export const saveGarminUpload = (on: boolean): Promise<boolean> =>
  setSetting(GARMIN_SETTING_KEYS.upload, String(on));

/**
 * The switch is the moment it was turned on, which is how the engine knows to
 * leave every ride imported before it alone. Turning it on clears the reason
 * an earlier pass switched it off.
 */
export async function saveGarminAutoSwap(on: boolean): Promise<boolean> {
  if (on) {
    await removeSetting(GARMIN_SETTING_KEYS.autoSwapStopped);
    return setSetting(GARMIN_SETTING_KEYS.autoSwap, new Date().toISOString());
  }
  return setSetting(GARMIN_SETTING_KEYS.autoSwap, 'false');
}

/**
 * Whether a key was connected on this library is the library's Garmin source:
 * connected while a key is kept, removed after Disconnect. It holds no key, so
 * a record backup carries it, and a restore onto a device without the key
 * reads "Key needed" rather than "off". With the engine closed nothing is
 * written, and the next launch that finds the key kept connects the source.
 */
async function saveEnabled(on: boolean): Promise<void> {
  try {
    if (on) settings.addLibrarySource(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey, null);
    else await settings.removeLibrarySource(FfiSourceKind.Garmin);
  } catch (error) {
    if (__DEV__)
      console.warn(`[Garmin] The library's Garmin source was not written: ${String(error)}`);
  }
}

/** Whether the library lists its Garmin source as connected, as the flag the state reads. */
async function readEnabled(): Promise<string | null> {
  const garmin = settings
    .getLibrarySources()
    ?.find((source) => source.kind === FfiSourceKind.Garmin);
  return garmin ? String(garmin.enabled) : null;
}

/** Whether the library lists its Garmin source as enabled. The engine is the only reader. */
export function garminSourceEnabled(): boolean {
  return (
    settings
      .getLibrarySources()
      ?.some((source) => source.kind === FfiSourceKind.Garmin && source.enabled) ?? false
  );
}

function pullConnected(): void {
  pullSources(FfiPullTrigger.Connected);
}

const listeners = new Set<() => void>();

/** Tell every mounted reader that the connection changed in this process. */
function changed(): void {
  for (const listener of listeners) listener();
}

/**
 * Called on each connect or disconnect, and when a launch gives the engine the kept key, so a
 * reader already on screen reads again. Returns the unsubscribe.
 */
export function onGarminConnectorChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The part of the engine the connector calls. */
export type GarminEngine = Omit<typeof engineKey, 'takeGarminReplacement'> &
  Partial<Pick<typeof engineKey, 'takeGarminReplacement'>>;

interface Deps {
  io?: CredentialKeychainIo;
  engine?: GarminEngine;
  setEnabled?: (on: boolean) => void | Promise<void>;
  /** Asks for the sources' first pull once Garmin is connected. */
  pull?: () => void;
  readEnabled?: () => Promise<string | null>;
  /**
   * Takes the count of another account's rides that stayed, in place of the
   * phone's own notice, for a caller that shows it somewhere else.
   */
  onReplaced?: (ridesKept: number) => void;
}

/** The connector's state from the device: the flag beside the key the keychain holds. */
export async function readGarminConnectorState(deps: Deps = {}): Promise<GarminConnectorState> {
  const [enabled, { values }] = await Promise.all([
    (deps.readEnabled ?? readEnabled)(),
    readCredentialsWithMigration(deps.io ?? secureStoreIo, [GARMIN_KEY_STORAGE_KEY]),
  ]);
  return garminConnectorState({ enabled: enabled === 'true', keyKept: Boolean(values[0]) });
}

/** Counts disconnects, so a connect can tell that one landed while its key was being written. */
let disconnects = 0;

/**
 * Ask Garmin whether the pasted key works, and keep it only when it does.
 * A key Garmin refuses, or that could not be checked, is never written.
 * When Garmin accepts the key but the keychain write fails, the engine's copy
 * is cleared too, so the engine never holds a key the keychain does not keep,
 * and the write's error is thrown.
 * A disconnect that lands while the key is being written removes the key
 * again, so a sign-out is never outlived by the connect it overlapped; that
 * connect answers Unreachable, as nothing was kept.
 */
export async function connectGarminKey(pasted: string, deps: Deps = {}): Promise<GarminKeyStatus> {
  const key = pasted.trim();
  if (key === '') return GarminKeyStatus.Malformed;
  const engine = deps.engine ?? engineKey;
  const disconnectsBefore = disconnects;
  const status = await engine.connectGarmin(key);
  if (status === GarminKeyStatus.Connected) {
    const io = deps.io ?? secureStoreIo;
    try {
      await io.write(GARMIN_KEY_STORAGE_KEY, key, SHARED_KEYCHAIN_OPTIONS);
    } catch (error) {
      await Promise.allSettled([Promise.resolve().then(() => engine.clearGarminKey())]);
      throw error;
    }
    if (disconnects !== disconnectsBefore) {
      await deleteCredential(io, GARMIN_KEY_STORAGE_KEY);
      return GarminKeyStatus.Unreachable;
    }
    await (deps.setEnabled ?? saveEnabled)(true);
    await followKeyAccount(key, deps);
    const replacement = await readReplacement(engine);
    if (deps.onReplaced) {
      if (replacement && FfiSourceAdd.Replaced.instanceOf(replacement)) {
        deps.onReplaced(replacement.inner.ridesKept);
      }
    } else {
      announceReplacedAccount(replacement, 'garmin');
    }
    changed();
    (deps.pull ?? pullConnected)();
  }
  return status;
}

/**
 * A Garmin-only session is named for its account, and the library's Garmin
 * source takes the account of the key just connected. A key of another account
 * moves the session's id with it, or the next launch adds the first account
 * again and departs this one's holders.
 */
async function followKeyAccount(key: string, deps: Deps): Promise<void> {
  const { authMethod, athleteId } = useAuthStore.getState();
  if (authMethod !== 'garmin') return;
  const account = (await readGarminAccount(deps))?.accountId?.trim();
  if (!account || athleteId === garminAthleteId(account)) return;
  await useAuthStore.getState().setGarminCredentials(key, account);
}

/** A failed read shows no notice: the connection stands and nothing was removed. */
async function readReplacement(engine: GarminEngine) {
  try {
    return await engine.takeGarminReplacement?.();
  } catch {
    // empty-on-error: the notice is a courtesy beside a connection that stands
    return undefined;
  }
}

/**
 * The account behind the key just connected. It is a reading, not a condition
 * of the connection: a failed read leaves the connection standing and reads as
 * no account.
 */
export async function readGarminAccount(deps: Deps = {}): Promise<GarminAccount | undefined> {
  try {
    return (await (deps.engine ?? engineKey).garminAccount()) ?? undefined;
  } catch {
    // empty-on-error: the account is a label beside a connection that stands, so a failed read shows no name
    return undefined;
  }
}

/**
 * Forget the key everywhere it is held. Nothing already fetched is removed.
 * Each place is cleared even when another fails, and the first failure is
 * thrown after, so a locked keychain cannot leave the engine holding the key.
 */
export async function disconnectGarmin(
  deps: Deps & { removeSetting?: (key: string) => void | Promise<void> } = {}
): Promise<void> {
  const forget = deps.removeSetting ?? removeSetting;
  disconnects += 1;
  const results = await Promise.allSettled([
    deleteCredential(deps.io ?? secureStoreIo, GARMIN_KEY_STORAGE_KEY),
    Promise.resolve().then(() => (deps.engine ?? engineKey).clearGarminKey()),
    Promise.resolve().then(() => (deps.setEnabled ?? saveEnabled)(false)),
    ...Object.values(GARMIN_SETTING_KEYS).map((key) => Promise.resolve().then(() => forget(key))),
  ]);
  changed();
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/** Whether a Garmin key is kept on this device. */
export async function isGarminConnected(deps: Deps = {}): Promise<boolean> {
  const { values } = await readCredentialsWithMigration(deps.io ?? secureStoreIo, [
    GARMIN_KEY_STORAGE_KEY,
  ]);
  return Boolean(values[0]);
}

/** The held-back count the feed offer was last declined at, or null when never declined. */
export async function readGarminOfferDeclinedAt(): Promise<number | null> {
  return parseGarminOfferRecord(await getSetting(GARMIN_SETTING_KEYS.offerDeclinedAt));
}

export const saveGarminOfferDeclinedAt = (count: number): Promise<boolean> =>
  setSetting(GARMIN_SETTING_KEYS.offerDeclinedAt, String(count));

/** Give the engine the kept key at launch. Garmin is not asked until a pass needs a token. */
export async function restoreGarminKey(deps: Deps = {}): Promise<void> {
  const { values } = await readCredentialsWithMigration(deps.io ?? secureStoreIo, [
    GARMIN_KEY_STORAGE_KEY,
  ]);
  const key = values[0];
  if (!key) return;
  (deps.engine ?? engineKey).holdGarminKey(key);
  // A kept key is a connected source, whatever an earlier build wrote.
  await (deps.setEnabled ?? saveEnabled)(true);
  changed();
}

/**
 * Whether to warn that uploads from Veloq would duplicate what intervals.icu
 * imports from Garmin itself. With uploads off the import is the recommended
 * setup and nothing is warned. An unknown switch warns of nothing.
 */
export function garminDuplicateWarning(input: {
  syncsActivities: boolean | null | undefined;
  uploadOn: boolean;
}): boolean {
  return input.uploadOn && input.syncsActivities === true;
}
