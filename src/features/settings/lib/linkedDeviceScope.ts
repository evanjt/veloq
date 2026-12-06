import type { TFunction } from 'i18next';

/** The rights in the order the screens list them. */
const RIGHTS = ['read', 'edit', 'import', 'delete'] as const;

const SENTENCE_KEYS = {
  read: 'remoteLink.scopeRead',
  edit: 'remoteLink.scopeEdit',
  import: 'remoteLink.scopeImport',
  delete: 'remoteLink.scopeDelete',
} as const;

const WORD_KEYS = {
  read: 'remoteLink.scopeWordRead',
  edit: 'remoteLink.scopeWordEdit',
  import: 'remoteLink.scopeWordImport',
  delete: 'remoteLink.scopeWordDelete',
} as const;

/** The rights a device holds, in listing order. Read is always among them. */
function held(scope: readonly string[]): (typeof RIGHTS)[number][] {
  return RIGHTS.filter((right) => right === 'read' || scope.includes(right));
}

/** One sentence per right the device holds, for its own page. */
export function scopeSentences(scope: readonly string[], t: TFunction): string[] {
  return held(scope).map((right) => t(SENTENCE_KEYS[right]));
}

/** The rights in a few words for a list row: "Read only", or "Read, edit". */
export function scopeSummary(scope: readonly string[], t: TFunction): string {
  const rights = held(scope);
  if (rights.length === 1) return t('remoteLink.scopeReadOnly');
  return rights.map((right) => t(WORD_KEYS[right])).join(', ');
}
