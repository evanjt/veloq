/**
 * The one place the auth worker posts a push to Expo.
 *
 * A message is posted, its ticket read, and a refusal or a transport failure
 * reported as a fault with the path it came from. What the caller does with the
 * outcome is its own: the webhook keeps an accepted push for the receipt check
 * and the wake drops its record for a device that is gone.
 */

import { reportFault, errorName, type PushPath } from './faults';
import { isUnregistered, pushRefusal, type ExpoOutcome } from './pushReceipts';

export const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';

export type PushResult = 'sent' | 'unregistered' | 'failed';

export interface PushContext {
  path: PushPath;
  platform: string;
  legacy: boolean;
  accessToken: string | undefined;
}

/**
 * The headers of every request the worker makes to Expo. Enhanced push security
 * refuses a request with no access token, so the token is bound here and nowhere
 * else. A missing token is reported, and the request still goes: a push keeps
 * working through the deploy that sets the secret, and the fault marks the gap.
 */
export function expoHeaders(accessToken: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else {
    reportFault({ kind: 'expo_token_missing' });
  }
  return headers;
}

export interface PushSent {
  outcome: PushResult;
  /**
   * A failure that says nothing about the push itself: a transport error, a 429,
   * a 5xx or an unreadable answer, still failing after the retries. A refused
   * ticket is `failed` without it.
   */
  transient?: boolean;
  /** The ticket id of an accepted push. */
  ticketId?: string;
}

/** Attempts at one message, the first included. */
const SEND_ATTEMPTS = 3;
const RETRY_WAIT_MS = 250;
const RETRY_WAIT_CAP_MS = 2000;

/** The wait before the next attempt: the `Retry-After` seconds, capped, else a short step. */
function retryWait(response: Response | null, attempt: number): number {
  const seconds = Number(response?.headers.get('Retry-After'));
  if (response && Number.isFinite(seconds) && seconds >= 0 && response.headers.has('Retry-After')) {
    return Math.min(seconds * 1000, RETRY_WAIT_CAP_MS);
  }
  return Math.min(RETRY_WAIT_MS * attempt, RETRY_WAIT_CAP_MS);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Posts one message, retrying a transport error, a 429 and a 5xx a few times
 * inside the request. A transport error after the request left may have been
 * accepted, so a retry can send the push twice.
 */
async function postWithRetry(
  message: Record<string, unknown>,
  context: PushContext
): Promise<{ response: Response | null; name?: string }> {
  let last: { response: Response | null; name?: string } = { response: null };
  for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(EXPO_SEND_URL, {
        method: 'POST',
        headers: expoHeaders(context.accessToken),
        body: JSON.stringify(message),
      });
      last = { response };
      if (response.status !== 429 && response.status < 500) return last;
    } catch (err) {
      last = { response: null, name: errorName(err) };
    }
    if (attempt < SEND_ATTEMPTS) await sleep(retryWait(last.response, attempt));
  }
  return last;
}

/**
 * Posts one message. `unregistered` is Expo saying the device is gone for good;
 * `failed` is a transport error, an unreadable answer or any other refusal,
 * none of which may prune a token.
 */
export async function sendPush(
  message: Record<string, unknown>,
  context: PushContext
): Promise<PushSent> {
  const { response, name } = await postWithRetry(message, context);
  if (!response) {
    reportFault({ kind: 'push_failed', path: context.path, name });
    return { outcome: 'failed', transient: true };
  }

  if (!response.ok) {
    reportFault({ kind: 'push_failed', path: context.path, status: response.status });
    return { outcome: 'failed', transient: true };
  }

  let ticket: ExpoOutcome | undefined;
  try {
    ticket = ((await response.json()) as { data?: ExpoOutcome }).data;
  } catch {
    // unreadable body, reported below
  }
  if (!ticket) {
    reportFault({ kind: 'push_failed', path: context.path, status: response.status });
    return { outcome: 'failed', transient: true };
  }

  const refusal = pushRefusal('ticket', ticket, context);
  if (refusal) {
    reportFault({
      kind: 'push_refused',
      path: context.path,
      code: refusal.error,
      stage: refusal.stage,
      platform: refusal.platform,
      legacy: refusal.legacy,
    });
  }
  if (isUnregistered(ticket)) return { outcome: 'unregistered' };
  if (ticket.status === 'ok') return { outcome: 'sent', ticketId: ticket.id };
  return { outcome: 'failed' };
}
