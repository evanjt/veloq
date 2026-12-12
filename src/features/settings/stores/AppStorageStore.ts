import { create } from 'zustand';
import { getAppStorageSize } from '@/shared/storage/librarySize';

interface AppStorageState {
  /** The app's total as the platform last reported it, zero before any answer. */
  bytes: number;
  /**
   * Reads the total again. A read is dropped when a later read has started, so
   * the figure never steps back to an earlier answer.
   */
  refresh: () => Promise<void>;
}

let latestRead = 0;

/**
 * The app's total storage, held once for every reader. The settings hub row and
 * the Storage headline both take it from here, so they print one figure: the
 * read that answered last is the figure both show.
 */
export const useAppStorageStore = create<AppStorageState>((set) => ({
  bytes: 0,
  refresh: async () => {
    const read = ++latestRead;
    const size = await getAppStorageSize();
    if (read === latestRead) set({ bytes: size });
  },
}));
