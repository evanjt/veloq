// The one owner of this page's browser storage outside the key store (`keys.ts`), the copy
// (`copyStore.ts`) and the service worker. Every key is declared here with what it belongs to:
// `page` is a preference of this page, `link` goes only when the link itself ends, `athlete`
// holds something of the athlete's and goes with the copy. The guard `check:connect-storage`
// refuses the storage APIs anywhere else.

export type Scope = 'page' | 'link' | 'athlete';

/** Every key this page keeps in localStorage or sessionStorage, and what it belongs to. */
export const STORAGE_KEYS = {
  theme: { key: 'veloq-connect-theme', scope: 'page' },
  textSize: { key: 'veloq-connect-text-size', scope: 'page' },
  language: { key: 'connect.language', scope: 'page' },
  shortcuts: { key: 'veloq-connect-shortcuts', scope: 'page' },
  sidebar: { key: 'veloq-connect-sidebar', scope: 'page' },
  map: { key: 'veloq-connect-map', scope: 'page' },
  healMark: { key: 'veloq-connect-reloaded', scope: 'page' },
  newerPhoneMark: { key: 'veloq-connect-reloaded-for-phone', scope: 'page' },
  /** Where an earlier build kept the palette's recent items in the clear. Only ever erased. */
  legacyRecent: { key: 'veloq-connect-recent', scope: 'athlete' },
} as const satisfies Record<string, { key: string; scope: Scope }>;

type Declared = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/** The keys of one scope. */
export function keysOf(scope: Scope): string[] {
  return Object.values(STORAGE_KEYS as Record<string, Declared>)
    .filter((entry) => entry.scope === scope)
    .map((entry) => entry.key);
}

/** The storage a preference is kept in. Blocked or absent storage throws, as the browser's does. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** This browser's localStorage, for the keys a pane keeps its width under, or null where it is absent or blocked. */
export function pageStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readStored(key: string): string | null {
  return localStorage.getItem(key);
}

export function writeStored(key: string, value: string): void {
  localStorage.setItem(key, value);
}

export function removeStored(key: string): void {
  localStorage.removeItem(key);
}

/** This tab's sessionStorage, for a mark that lasts one visit. */
export const visitMarks: KeyValueStorage = {
  getItem: (key) => sessionStorage.getItem(key),
  setItem: (key, value) => sessionStorage.setItem(key, value),
  removeItem: (key) => sessionStorage.removeItem(key),
};

/**
 * Clear every key that holds something of the athlete's, and tell the other tabs once through
 * `post`. Blocked storage holds none.
 */
export function forgetAthlete(post?: () => void): void {
  for (const key of keysOf('athlete')) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage that is blocked holds no key to remove.
    }
  }
  post?.();
}
