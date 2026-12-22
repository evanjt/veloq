/**
 * WebDAV credential storage (SecureStore).
 *
 * Separated from autoBackup.ts to avoid circular dependency with webdavBackend.ts.
 */

import { useEffect, useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';

import {
  WEBDAV_PASSWORD_KEY,
  WEBDAV_URL_KEY,
  WEBDAV_USERNAME_KEY,
} from '@/shared/app/credentialKeychain';
import { addressFailure } from './backends/errors';

/** Written by builds that asked for an opt-in to plain http. Nothing reads it now; clearing removes it. */
const LEGACY_PLAIN_LAN_KEY = 'veloq-webdav-plain-lan';

export interface WebdavConfig {
  url: string;
  username: string;
  password: string;
}

export type WebdavUrlProblem = 'empty' | 'invalid' | 'not-http';

/**
 * Why an address cannot be a WebDAV server, or null. Both http and https are
 * accepted for any host, because people self-host WebDAV; `isPlainHttp` is what
 * the form warns on.
 */
export function webdavUrlProblem(url: string): WebdavUrlProblem | null {
  const trimmed = url.trim();
  if (!trimmed) return 'empty';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'invalid';
  }
  if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return null;
  return 'not-http';
}

/** The `scheme://` an address carries when it names its protocol. */
const SCHEME_PREFIX = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Whether an address has no scheme of its own. A bare address is not a problem:
 * `webdavCandidates` supplies the scheme, and the form probes it before it is stored.
 */
export function isBareWebdavAddress(url: string): boolean {
  const trimmed = url.trim();
  return trimmed !== '' && !SCHEME_PREFIX.test(trimmed);
}

/**
 * The addresses to try for a typed server, in order. An http address, or one with
 * no scheme, comes first in its https form, on the same port when it names one and
 * on the default port otherwise (port 80 is the default, so it is dropped). The
 * typed address follows, and is tried only when https does not answer. An https
 * address, or another scheme, is its own only candidate.
 */
export function webdavCandidates(url: string): string[] {
  const typed = url.trim();
  if (!typed) return [typed];
  if (/^https:\/\//i.test(typed)) return [typed];
  if (SCHEME_PREFIX.test(typed) && !/^http:\/\//i.test(typed)) return [typed];
  const plain = /^http:\/\//i.test(typed) ? typed : `http://${typed}`;
  const secure = plain.replace(/^http:\/\/([^/?#]*?)(?::80)?(?=[/?#]|$)/i, 'https://$1');
  return [secure, plain];
}

/** Whether an address sends the password unencrypted. */
export function isPlainHttp(url: string): boolean {
  return /^\s*http:/i.test(url);
}

// In-memory cache (SecureStore is async but we need sync access for isAvailable).
// Three states: read and present, read and absent, unread. A keychain read that
// threw leaves it unread, so a locked phone is never taken for a missing server.
let _webdavCache: WebdavConfig | null = null;
let _webdavRead = false;
let _readInFlight: Promise<void> | null = null;
let _webdavVersion = 0;
const _webdavListeners = new Set<() => void>();

/**
 * Records a settled state (a read that answered, a save, a clear) and tells every
 * subscriber, so a screen that drew the state before it landed draws it again.
 */
function settleWebdavConfig(config: WebdavConfig | null): void {
  _webdavCache = config;
  _webdavRead = true;
  _webdavVersion += 1;
  for (const listener of _webdavListeners) listener();
}

/** Calls `listener` each time the stored config settles: a late read, a save or a clear. */
export function subscribeWebdavConfig(listener: () => void): () => void {
  _webdavListeners.add(listener);
  return () => {
    _webdavListeners.delete(listener);
  };
}

/** Whether the stored config has not been read yet, or the last read failed. */
export function isWebdavConfigUnread(): boolean {
  return !_webdavRead;
}

/** Get WebDAV config (synchronous from cache, call initWebdavConfig first). */
export function getWebdavConfig(): WebdavConfig | null {
  return _webdavCache;
}

/**
 * The stored config as a rendered screen reads it. `unread` is a state of its own:
 * a screen shows a pending server while it is set, never "not set up". The screen
 * re-renders when the state settles, and a screen that mounts while it is unread
 * asks for the read again, so one opened before the foreground read still settles.
 */
export function useWebdavConfigState(): { config: WebdavConfig | null; unread: boolean } {
  useSyncExternalStore(subscribeWebdavConfig, () => _webdavVersion);
  useEffect(() => {
    void ensureWebdavConfigRead();
  }, []);
  return { config: _webdavCache, unread: !_webdavRead };
}

/**
 * The address problem of the stored config, or of the config given, so a backend
 * never sends to one.
 */
export function webdavConfigProblem(
  config: WebdavConfig | null = _webdavCache
): WebdavUrlProblem | null {
  if (!config) return 'empty';
  return webdavUrlProblem(config.url);
}

async function readWebdavConfig(): Promise<void> {
  try {
    const [url, username, password] = await Promise.all([
      SecureStore.getItemAsync(WEBDAV_URL_KEY),
      SecureStore.getItemAsync(WEBDAV_USERNAME_KEY),
      SecureStore.getItemAsync(WEBDAV_PASSWORD_KEY),
    ]);
    // A save or clear that settled the state while this read was in flight wins.
    if (_webdavRead) return;
    settleWebdavConfig(url && username && password ? { url, username, password } : null);
  } catch {
    // Unread, not absent: a later call reads again.
  }
}

/**
 * Read the stored config once it can be read. Does nothing while the state is
 * settled, and shares one read in flight. A read that throws leaves it unread.
 */
export function ensureWebdavConfigRead(): Promise<void> {
  if (_webdavRead) return Promise.resolve();
  if (!_readInFlight) {
    _readInFlight = readWebdavConfig().finally(() => {
      _readInFlight = null;
    });
  }
  return _readInFlight;
}

/** Load WebDAV config from SecureStore into cache. Call on app startup. */
export function initWebdavConfig(): Promise<void> {
  return ensureWebdavConfigRead();
}

/**
 * Save WebDAV config to SecureStore and cache. Rejects with an `address` failure
 * for an address that is not http or https.
 */
export async function setWebdavConfig(
  url: string,
  username: string,
  password: string
): Promise<void> {
  const problem = webdavUrlProblem(url);
  if (problem) throw addressFailure('Save WebDAV server', problem);
  const opts = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
  await Promise.all([
    SecureStore.setItemAsync(WEBDAV_URL_KEY, url, opts),
    SecureStore.setItemAsync(WEBDAV_USERNAME_KEY, username, opts),
    SecureStore.setItemAsync(WEBDAV_PASSWORD_KEY, password, opts),
  ]);
  settleWebdavConfig({ url, username, password });
}

/**
 * Switches the stored server to another address of the same server, keeping the
 * credential. The cache moves first, so the run in hand uses the new address even
 * when the keychain is locked and refuses the write; the address is then stored by
 * a later run. Returns whether the keychain now holds it.
 */
export async function moveWebdavUrl(url: string): Promise<boolean> {
  const current = _webdavCache;
  if (!current || webdavUrlProblem(url)) return false;
  settleWebdavConfig({ ...current, url });
  try {
    await SecureStore.setItemAsync(WEBDAV_URL_KEY, url, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Clear WebDAV config from SecureStore and cache. The cache goes first, so a
 * failed keychain delete cannot leave the config readable. Every key is still
 * attempted, and the first failure is thrown once all of them have settled.
 */
export async function clearWebdavConfig(): Promise<void> {
  settleWebdavConfig(null);
  const results = await Promise.allSettled(
    [WEBDAV_URL_KEY, WEBDAV_USERNAME_KEY, WEBDAV_PASSWORD_KEY, LEGACY_PLAIN_LAN_KEY].map((key) =>
      Promise.resolve().then(() => SecureStore.deleteItemAsync(key))
    )
  );
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}
