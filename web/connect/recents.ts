// The command palette's recent items. They are sealed in the copy beside its answers
// (`copy.ts`), so the one erase that ends a copy takes them, and they are never kept in
// the clear. The session gives the palette this interface.

import type { Recent } from './palette';

/** Where the recent items are kept. */
export interface RecentStore {
  /** The items held, or none before the copy opens or while it is off. */
  read: () => Promise<Recent[]>;
  /** Keep the items, while the copy is on. */
  write: (list: readonly Recent[]) => void;
}
