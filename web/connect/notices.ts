// The words the page shows for a refused ask: the phone being away, and the
// engine's wire tokens it has its own notice for.
import type { ParseKeys } from 'i18next';

import { BAD_ID_ERROR } from './link';

/** What the engine answers a write made while the app is not in front. */
export const PHONE_LOCKED = 'phone locked';

/** What the engine answers a request the phone's app did not answer in time. */
export const PHONE_NO_ANSWER = 'the phone did not answer';

/**
 * Whether a refused write is the phone being away rather than a failure: the
 * app is not in front, so the phone holds the write back and takes it once it
 * is. A transfer waits for it and goes on, where any other refusal ends it.
 */
export function phoneAway(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return text === PHONE_LOCKED;
}

/**
 * The key of the notice to show for a refused ask, or nothing when the page
 * has no words of its own for the refusal and the engine's text stands. The
 * edit was not made, so the page changes nothing it holds.
 */
export function writeNotice(error: unknown): ParseKeys | undefined {
  if (phoneAway(error)) return 'connectPage.notice.phoneLocked';
  const text = error instanceof Error ? error.message : String(error);
  if (text === PHONE_NO_ANSWER) return 'connectPage.notice.phoneNoAnswer';
  if (text === BAD_ID_ERROR) return 'connectPage.notice.badId';
  return undefined;
}

/**
 * The words to show for a refused ask: the page's own notice when it has one,
 * else the engine's text. Every refusal the page shows goes through here, so a
 * wire token never reaches the athlete as it came off the phone.
 */
export function refusalText(error: unknown, translate: (key: ParseKeys) => string): string {
  const notice = writeNotice(error);
  if (notice) return translate(notice);
  return error instanceof Error ? error.message : String(error);
}
