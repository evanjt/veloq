import { create } from 'zustand';
import type { FfiStorageShortfall, FfiInitOutcome } from 'veloqrs';

/**
 * Why the library is not usable: the engine's own outcome, or a launch wipe
 * that rejected while the open handle still holds the previous athlete's rows.
 */
export type EngineInitReason = FfiInitOutcome | 'wipeFailed';

interface EngineStatusState {
  /** Whether the Rust engine failed to initialise after all retries */
  initFailed: boolean;
  setInitFailed: (v: boolean) => void;
  /**
   * Why it failed, as the engine recorded it, or null when nothing was
   * recorded. A newer build, a held file and an unwritable directory each
   * need a different sentence, and the banner cannot re-derive which.
   */
  initFailureReason: EngineInitReason | null;
  setInitFailureReason: (v: EngineInitReason | null) => void;
  /** The bytes an upgrade needed when the reason is a full volume, else null. */
  storageShortfall: FfiStorageShortfall | null;
  setStorageShortfall: (v: FfiStorageShortfall | null) => void;
  /**
   * Whether a library open is running for a signed-in athlete. An open that
   * has a schema upgrade to run takes seconds, and the login screen is what the
   * athlete sees until it ends, so it says so while this is true.
   */
  libraryOpening: boolean;
  setLibraryOpening: (v: boolean) => void;
  /** Whether the user dismissed the engine init failure banner */
  /**
   * Bumped by the failure banner's retry button. The root layout's init
   * effect depends on it, so a bump re-runs the full init sequence
   * (identity check, name translations, settings migration) rather than a
   * bare re-open.
   */
  retryNonce: number;
  requestRetry: () => void;
  /**
   * Bumped once the engine is open and usable. Effects that need a live
   * engine but mount before the root layout's init effect runs depend on it,
   * so they retry the moment the handle exists instead of latching on a
   * call that never reached Rust.
   */
  readyNonce: number;
  markEngineReady: () => void;
  /**
   * Bumped each time a library open really ran, never on a repeat open of the
   * library already open. Readers key on it to read again; `readyNonce` stays
   * the identity gate for what writes with the athlete's credentials.
   */
  openNonce: number;
  markEngineOpened: () => void;
}

export const useEngineStatus = create<EngineStatusState>((set) => ({
  initFailed: false,
  setInitFailed: (v: boolean) => set({ initFailed: v }),
  libraryOpening: false,
  setLibraryOpening: (v: boolean) => set({ libraryOpening: v }),
  initFailureReason: null,
  setInitFailureReason: (v: EngineInitReason | null) => set({ initFailureReason: v }),
  storageShortfall: null,
  setStorageShortfall: (v: FfiStorageShortfall | null) => set({ storageShortfall: v }),
  retryNonce: 0,
  requestRetry: () => set((s) => ({ retryNonce: s.retryNonce + 1 })),
  readyNonce: 0,
  markEngineReady: () => set((s) => ({ readyNonce: s.readyNonce + 1 })),
  openNonce: 0,
  markEngineOpened: () => set((s) => ({ openNonce: s.openNonce + 1 })),
}));
