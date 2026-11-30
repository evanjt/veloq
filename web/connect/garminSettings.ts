// The Garmin pane's words for what the phone answers. Pure, so a test drives
// it without a browser. The status is the phone's own word; a word the page
// does not know is shown as unknown rather than guessed at.

import type { ParseKeys } from 'i18next';

import type { Methods } from './schema';

/** What the phone says about a key it was sent. */
export type KeyResult = Methods['garmin.connectKey']['result'];

const RESULT_KEY = {
  connected: 'connectPage.settings.garmin.result.connected',
  rejected: 'connectPage.settings.garmin.result.rejected',
  malformed: 'connectPage.settings.garmin.result.malformed',
  unreachable: 'connectPage.settings.garmin.result.unreachable',
  noActivityAccess: 'connectPage.settings.garmin.result.noActivityAccess',
  notKept: 'connectPage.settings.garmin.result.notKept',
  refused: 'connectPage.settings.garmin.result.refused',
} as const satisfies Record<string, ParseKeys>;

/** The sentence for a key's outcome, or null for a status the page does not know. */
export function resultKey(status: string): ParseKeys | null {
  return status in RESULT_KEY ? RESULT_KEY[status as keyof typeof RESULT_KEY] : null;
}

/** Whether the phone kept the key. */
export const wasKept = (result: KeyResult): boolean => result.status === 'connected';

/** Whether a pasted key is worth sending: something besides whitespace. */
export const canSend = (pasted: string): boolean => pasted.trim() !== '';
