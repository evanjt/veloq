/**
 * The push token registry in `DEVICE_TOKENS`: registration, unregistration and
 * the pruning of tokens Expo reports gone.
 */

import { authoriseDevice, type DeviceAuth, intervalsAthleteResolver } from './deviceAuth';
import type { Env } from './env';
import { jsonResponse, readCappedText, RATE_LIMIT_WINDOW_SECONDS } from './http';
import { athleteKey, tokenOwnerKey } from './keys';
import { limited } from './link/room';
import { spendLegacyDraw } from './legacyBudget';
import { matchesStoredHash, secretHash } from './secrets';
import { isPushKey } from './pushSeal';
import { capTokenRows } from './tokenCap';

export interface DeviceToken {
  token: string;
  platform: 'ios' | 'android';
  registeredAt: string;
  /** Registered with no credential, by a build from before device verification. */
  legacy?: boolean;
  /**
   * The SHA-256 of the release key the verified registration carried. The
   * install keeps the key apart from its intervals.icu credential, so an
   * unregister can still prove this row once a sign-out has deleted that.
   */
  releaseHash?: string;
  /**
   * The 32-byte key, in hex, the phone seals activity pushes under. It is not
   * the release key: the worker has to use this one, so it is stored whole.
   */
  pushKey?: string;
}

/**
 * The hash to store for a registration's release key, or undefined when it
 * carried none worth storing. Only a verified registration stores one: a
 * legacy row is removable with no credential already.
 */
async function releaseHashFor(releaseKey: unknown, legacy: boolean): Promise<string | undefined> {
  if (legacy || typeof releaseKey !== 'string') return undefined;
  const key = releaseKey.trim();
  if (key.length < MIN_RELEASE_KEY_LENGTH || key.length > MAX_RELEASE_KEY_LENGTH) return undefined;
  return secretHash(key);
}

/** Whether an unregister's release key is the one this row was registered with. */
async function releasedBy(row: DeviceToken | null, releaseKey: unknown): Promise<boolean> {
  if (!row?.releaseHash || typeof releaseKey !== 'string') return false;
  return matchesStoredHash(releaseKey.trim(), row.releaseHash);
}

/** The app sends 32 random bytes in hex; anything far off that is not a key. */
const MIN_RELEASE_KEY_LENGTH = 32;
const MAX_RELEASE_KEY_LENGTH = 256;

/** The longest athlete id a device request may name, in characters. */
const MAX_ATHLETE_ID_LENGTH = 32;

/** The store's key limit, in bytes. The token's owner key has to fit under it. */
const MAX_KEY_BYTES = 512;

/**
 * Whether a device request's athlete id and push token are within what the
 * store holds. Register and unregister both check them here before they read a
 * row, look an athlete up or write one. The token is bounded by the bytes of
 * its owner key, `tokenOwnerKey(token)`, which is the longer of the two keys.
 */
export function identityWithinBounds(athleteId: unknown, token: unknown): boolean {
  if (
    typeof athleteId !== 'string' ||
    athleteId.length === 0 ||
    athleteId.length > MAX_ATHLETE_ID_LENGTH
  ) {
    return false;
  }
  if (typeof token !== 'string' || token.length === 0) return false;
  return new TextEncoder().encode(tokenOwnerKey(token)).length <= MAX_KEY_BYTES;
}

/**
 * Whether a stored row is legacy. A row stored before the flag existed came
 * from a registration with no credential, so only an explicit `false` reads
 * as verified.
 */
export function isLegacy(device: DeviceToken): boolean {
  return device.legacy !== false;
}

/**
 * Whether a device request carries no credential at all, which is how builds
 * from before device verification register and unregister. A header that is
 * present but unreadable is not this: it is refused as a bad credential.
 */
function carriesNoCredential(request: Request): boolean {
  const header = request.headers.get('Authorization');
  return header === null || header.trim() === '';
}

/**
 * The rows still inside the device token lifetime. A row's own expiry is
 * renewed by every write to its athlete's list, so an entry outlives its
 * registration unless it is dropped by age: the owner key lapses with the
 * registration, and a phone handed to another athlete would otherwise stay
 * here and be pushed to. Every read of an athlete's list goes through this.
 */
export function liveRows(rows: DeviceToken[] | null, now: number): DeviceToken[] {
  const lifetimeMs = DEVICE_TOKEN_TTL_SECONDS * 1000;
  return (rows ?? []).filter((entry) => now - Date.parse(entry.registeredAt) < lifetimeMs);
}

async function findTokenRow(
  env: Env,
  athleteId: string,
  token: string
): Promise<DeviceToken | null> {
  const rows = liveRows(
    (await env.DEVICE_TOKENS.get(athleteKey(athleteId), 'json')) as DeviceToken[] | null,
    Date.now()
  );
  return rows.find((entry) => entry.token === token) ?? null;
}

function missingCredential(): Response {
  return jsonResponse({ error: 'Missing credential' }, 401);
}

async function removeTokenFromAthlete(env: Env, athleteId: string, token: string): Promise<void> {
  const key = athleteKey(athleteId);
  const stored = (await env.DEVICE_TOKENS.get(key, 'json')) as DeviceToken[] | null;
  if (!stored) return;

  const existing = liveRows(stored, Date.now());
  const filtered = existing.filter((entry) => entry.token !== token);
  if (filtered.length === stored.length) return;
  if (filtered.length === 0) {
    await env.DEVICE_TOKENS.delete(key);
  } else {
    await env.DEVICE_TOKENS.put(key, JSON.stringify(filtered), {
      expirationTtl: DEVICE_TOKEN_TTL_SECONDS,
    });
  }
}

async function clearTokenOwner(env: Env, athleteId: string, token: string): Promise<void> {
  const key = tokenOwnerKey(token);
  if ((await env.DEVICE_TOKENS.get(key)) === athleteId) {
    await env.DEVICE_TOKENS.delete(key);
  }
}

/** Device token TTL: 30 days (re-registered on every app open) */
const DEVICE_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * A stored registration is renewed once it is this far through its lifetime.
 * Until then an identical registration writes nothing, and the list and owner
 * key still outlive it, since both were written no earlier than the row.
 */
const DEVICE_TOKEN_RENEW_AFTER_MS = (DEVICE_TOKEN_TTL_SECONDS * 1000) / 2;

/**
 * Soft cap on tokens stored per athlete. A real user has at most a handful
 * of devices (phone, tablet, maybe a watch companion). Anything beyond this
 * is almost certainly token rotation noise from dev/release reinstalls. The
 * webhook path also reactively prunes tokens Expo flags as
 * DeviceNotRegistered. This cap is a backstop for the case where no webhooks
 * fire.
 */
const MAX_TOKENS_PER_ATHLETE = 10;

/**
 * Renew a verified row on the install's release key alone, which is how the
 * phone keeps a row alive without sending its intervals.icu credential again.
 * The key has to hash to the one stored on a live verified row for the same
 * athlete, token and platform; it cannot create a row, move one to another
 * athlete, or replace the token. Anything else is refused as a missing
 * credential, and the phone decides for itself when to send one. A credential-less
 * registration that carries no key is a build from before device verification
 * and stays on the legacy path.
 */
async function renewByReleaseKey(
  env: Env,
  request: { athleteId: string; token: string; platform: string; releaseKey: string }
): Promise<Response> {
  const key = athleteKey(request.athleteId);
  const storedRows = (await env.DEVICE_TOKENS.get(key, 'json')) as DeviceToken[] | null;
  const tokens = liveRows(storedRows, Date.now());
  const stored = tokens.find((t) => t.token === request.token);
  if (
    !stored ||
    isLegacy(stored) ||
    stored.platform !== request.platform ||
    !(await releasedBy(stored, request.releaseKey)) ||
    (await env.DEVICE_TOKENS.get(tokenOwnerKey(request.token))) !== request.athleteId
  ) {
    return missingCredential();
  }
  if (
    (storedRows?.length ?? 0) === tokens.length &&
    Date.now() - Date.parse(stored.registeredAt) < DEVICE_TOKEN_RENEW_AFTER_MS
  ) {
    return jsonResponse({ success: true });
  }
  stored.registeredAt = new Date(Date.now()).toISOString();
  await env.DEVICE_TOKENS.put(key, JSON.stringify(tokens), {
    expirationTtl: DEVICE_TOKEN_TTL_SECONDS,
  });
  await env.DEVICE_TOKENS.put(tokenOwnerKey(request.token), request.athleteId, {
    expirationTtl: DEVICE_TOKEN_TTL_SECONDS,
  });
  return jsonResponse({ success: true });
}

/**
 * Register a device push token for an athlete.
 * Called after user opts in to notifications.
 * Body: { athleteId: string, token: string, platform: "ios" | "android" }
 * Authorization: the caller's own intervals.icu credential, which has to
 * resolve to the athlete the body names. A request with none is a build from
 * before device verification: it is accepted unverified and the row is
 * flagged legacy, unless a verified row already holds the token, which a
 * credential-less request never displaces. A request with no Authorization but
 * a release key renews a verified row on the key alone (`renewByReleaseKey`).
 */
export async function handleDeviceRegister(request: Request, env: Env): Promise<Response> {
  // Spent before the credential is forwarded to intervals.icu. Each address block
  // (an IPv6 /64, or an IPv4 address) has its own budget, so a caller holding
  // several blocks has one budget per block.
  if (!(await limited(env.REGISTER_LIMIT, request))) {
    return deviceRateLimited();
  }
  try {
    const text = await readCappedText(request);
    if (text === null) return jsonResponse({ error: 'Invalid request' }, 400);
    const body = JSON.parse(text) as {
      athleteId?: string;
      token?: string;
      platform?: string;
      releaseKey?: unknown;
      pushKey?: unknown;
    };

    if (!body.athleteId || !body.token || !body.platform) {
      return jsonResponse({ error: 'Missing required fields' }, 400);
    }

    if (!identityWithinBounds(body.athleteId, body.token)) {
      return jsonResponse({ error: 'Invalid athlete id or token' }, 400);
    }

    if (body.platform !== 'ios' && body.platform !== 'android') {
      return jsonResponse({ error: 'Invalid platform' }, 400);
    }

    const legacy = carriesNoCredential(request);
    if (legacy && typeof body.releaseKey === 'string') {
      return await renewByReleaseKey(env, {
        athleteId: body.athleteId,
        token: body.token,
        platform: body.platform,
        releaseKey: body.releaseKey,
      });
    }
    if (!legacy) {
      const auth = await authoriseDevice(
        request.headers.get('Authorization'),
        body.athleteId,
        intervalsAthleteResolver()
      );
      if (!auth.ok) {
        return deviceAuthRefusal(auth);
      }
    }

    const releaseHash = await releaseHashFor(body.releaseKey, legacy);
    const pushKey = !legacy && isPushKey(body.pushKey) ? body.pushKey.toLowerCase() : undefined;

    const ownerKey = tokenOwnerKey(body.token);
    const previousAthlete = await env.DEVICE_TOKENS.get(ownerKey);
    if (legacy) {
      for (const holder of new Set([body.athleteId, previousAthlete])) {
        if (!holder) continue;
        const row = await findTokenRow(env, holder, body.token);
        if (row && !isLegacy(row)) return missingCredential();
      }
    }
    const key = athleteKey(body.athleteId);
    const storedRows = (await env.DEVICE_TOKENS.get(key, 'json')) as DeviceToken[] | null;
    const tokens = liveRows(storedRows, Date.now());

    // A registration that matches the stored row in token, platform, owner and
    // credential changes nothing, so it writes nothing until the row is due for
    // renewal. A daily re-registration is then a read and no write. A stored
    // list holding a lapsed row is not unchanged: the write prunes it.
    const stored = tokens.find((t) => t.token === body.token);
    if (
      stored &&
      (storedRows?.length ?? 0) === tokens.length &&
      previousAthlete === body.athleteId &&
      stored.platform === body.platform &&
      isLegacy(stored) === legacy &&
      stored.releaseHash === releaseHash &&
      stored.pushKey === pushKey &&
      Date.now() - Date.parse(stored.registeredAt) < DEVICE_TOKEN_RENEW_AFTER_MS
    ) {
      return jsonResponse({ success: true });
    }

    // A registration with no credential that would write draws on one daily
    // budget shared by every address; a credentialed one never does.
    if (legacy && !(await spendLegacyDraw(env))) {
      return deviceRateLimited();
    }

    if (previousAthlete && previousAthlete !== body.athleteId) {
      await removeTokenFromAthlete(env, previousAthlete, body.token);
    }

    // Update existing token or add new one
    const idx = tokens.findIndex((t) => t.token === body.token);
    const entry: DeviceToken = {
      token: body.token,
      platform: body.platform as 'ios' | 'android',
      registeredAt: new Date().toISOString(),
      legacy,
    };
    if (releaseHash) entry.releaseHash = releaseHash;
    if (pushKey) entry.pushKey = pushKey;

    if (idx >= 0) {
      tokens[idx] = entry;
    } else {
      tokens.push(entry);
    }

    // Hard cap against runaway accumulation when reactive pruning has not
    // run. A credential-less row proves nothing about the athlete id, so it
    // is dropped before any verified one.
    const { kept, dropped } = capTokenRows(tokens, MAX_TOKENS_PER_ATHLETE);
    tokens.splice(0, tokens.length, ...kept);
    for (const entry of dropped) {
      await clearTokenOwner(env, body.athleteId, entry.token);
    }

    // Store with TTL
    await env.DEVICE_TOKENS.put(key, JSON.stringify(tokens), {
      expirationTtl: DEVICE_TOKEN_TTL_SECONDS,
    });
    if (tokens.some((entry) => entry.token === body.token)) {
      await env.DEVICE_TOKENS.put(ownerKey, body.athleteId, {
        expirationTtl: DEVICE_TOKEN_TTL_SECONDS,
      });
    }

    return jsonResponse({ success: true });
  } catch {
    return jsonResponse({ error: 'Invalid request' }, 400);
  }
}

/**
 * Unregister a device push token.
 * Called on logout or when user disables notifications, so it runs before the
 * credential is cleared.
 * Body: { athleteId: string, token: string, releaseKey?: string }
 * A release key that hashes to the one the row was registered with proves the
 * request on its own, with no intervals.icu lookup: it is how an unregister
 * lands after a sign-out has deleted the credential. Otherwise the
 * Authorization header has to carry the caller's own intervals.icu credential,
 * which has to resolve to the athlete the body names, and a request with none
 * may remove a legacy row only.
 */
export async function handleDeviceUnregister(request: Request, env: Env): Promise<Response> {
  // Its own budget, so registrations that spent theirs still let the
  // unregister at sign-out through.
  if (!(await limited(env.UNREGISTER_LIMIT, request))) {
    return deviceRateLimited();
  }
  try {
    const text = await readCappedText(request);
    if (text === null) return jsonResponse({ error: 'Invalid request' }, 400);
    const body = JSON.parse(text) as {
      athleteId?: string;
      token?: string;
      releaseKey?: unknown;
    };

    if (!body.athleteId || !body.token) {
      return jsonResponse({ error: 'Missing required fields' }, 400);
    }

    if (!identityWithinBounds(body.athleteId, body.token)) {
      return jsonResponse({ error: 'Invalid athlete id or token' }, 400);
    }

    const row = await findTokenRow(env, body.athleteId, body.token);
    if (!(await releasedBy(row, body.releaseKey))) {
      if (carriesNoCredential(request)) {
        if (row && !isLegacy(row)) return missingCredential();
      } else {
        const auth = await authoriseDevice(
          request.headers.get('Authorization'),
          body.athleteId,
          intervalsAthleteResolver()
        );
        if (!auth.ok) {
          return deviceAuthRefusal(auth);
        }
      }
    }

    await removeTokenFromAthlete(env, body.athleteId, body.token);
    await clearTokenOwner(env, body.athleteId, body.token);

    return jsonResponse({ success: true });
  } catch {
    return jsonResponse({ error: 'Invalid request' }, 400);
  }
}

/** Remove tokens Expo reported unregistered from one athlete's row. */
export async function pruneDeadTokens(env: Env, athleteId: string, dead: string[]): Promise<void> {
  if (dead.length === 0) return;
  const key = athleteKey(athleteId);
  const latest = (await env.DEVICE_TOKENS.get(key, 'json')) as DeviceToken[] | null;
  const surviving = liveRows(latest, Date.now()).filter((t) => !dead.includes(t.token));
  if (surviving.length === 0) {
    await env.DEVICE_TOKENS.delete(key);
  } else {
    await env.DEVICE_TOKENS.put(key, JSON.stringify(surviving), {
      expirationTtl: DEVICE_TOKEN_TTL_SECONDS,
    });
  }
  for (const token of dead) {
    await clearTokenOwner(env, athleteId, token);
  }
}

/** A device request that proved nothing, with intervals.icu's wait on a 429. */
function deviceAuthRefusal(auth: Exclude<DeviceAuth, { ok: true }>): Response {
  const response = jsonResponse({ error: auth.error }, auth.status);
  if (auth.status === 429 && auth.retryAfter) {
    response.headers.set('Retry-After', auth.retryAfter);
  }
  return response;
}

function deviceRateLimited(): Response {
  const response = jsonResponse({ error: 'Too many requests' }, 429);
  response.headers.set('Retry-After', String(RATE_LIMIT_WINDOW_SECONDS));
  return response;
}
