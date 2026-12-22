// The command palette's recent items: the one owner of the key they are kept under. The
// session writes them only while the copy is kept, and erases them at every end of a link
// and when the copy is switched off, so they leave with the copy.

import { parseRecent, type Recent } from './palette';

/** The key the recent items are kept under in this browser's localStorage. */
export const RECENT_KEY = 'veloq-connect-recent';

/** Where the recent items are kept. Absent storage keeps nothing. */
export interface RecentStore {
  read: () => Recent[];
  write: (list: readonly Recent[]) => void;
  /** Remove the key, so no item it held is left in the browser. */
  erase: () => void;
}

/** This browser's localStorage. Blocked storage keeps the list for the visit only. */
export const browserRecents: RecentStore = {
  read() {
    try {
      return parseRecent(localStorage.getItem(RECENT_KEY));
    } catch {
      return [];
    }
  },
  write(list) {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch {
      // Storage that is blocked keeps nothing.
    }
  },
  erase() {
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      // Storage that is blocked holds no key to remove.
    }
  },
};
