import type { TFunction } from 'i18next';

/** The line a failed source connection shows: one translated sentence, with the raw error kept to the log. */
export function sourceFailureNotice(t: TFunction, error: unknown): string {
  console.warn('[Sources] Connection failed:', String(error));
  return t('errorState.defaultTitle');
}
