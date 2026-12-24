// The Garmin pane's words for what the phone answers. Pure, so a test drives
// it without a browser. The status is the phone's own word; a word the page
// does not know is shown as unknown rather than guessed at.

import type { ParseKeys, TFunction } from 'i18next';

import type { FfiProviderRemoval, Methods } from './schema';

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

/**
 * The remove dialog's text, from the strings the phone's own confirm uses:
 * activities stay, which other sources hold them, the ones no other source
 * holds, the profile values the source supplied (only when the phone says
 * there are some) and what happens to the key.
 */
export function removalText(t: TFunction, removal: FfiProviderRemoval | null | undefined): string {
  const lines = removal
    ? [
        ...removal.shared.map(({ labelKey, rides }) =>
          t('sources.removeShared', { count: rides, name: t(labelKey as ParseKeys) })
        ),
        ...(removal.onlyHere > 0 ? [t('sources.removeOnlyHere', { count: removal.onlyHere })] : []),
        ...(removal.forgetsProfile ? [t('sources.removeProfile')] : []),
      ].map((line) => `• ${line}`)
    : [];
  return [
    t('sources.removeMessage'),
    ...(lines.length > 0 ? [lines.join('\n')] : []),
    t('garmin.removeKey'),
  ].join('\n\n');
}
