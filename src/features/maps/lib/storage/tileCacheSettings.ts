/**
 * The persisted tile cache settings: the athlete's storage ceiling, and a
 * one-off migration of the proactive cache mode an older install may hold.
 *
 * Tiles are cached passively as the athlete browses. On both handsets they
 * live in the Rust store, which takes `budgetMb` as its ceiling. `cacheMode` has had no runtime reader since it was
 * flattened to ambient.
 */

import { create } from 'zustand';

import { getSetting, setSetting } from '@/shared/storage';
import { applyBasemapBudget } from '@/features/maps/lib/basemapCache';
import {
  clampTileCacheBudgetMb,
  DEFAULT_TILE_CACHE_BUDGET_MB,
} from '@/features/maps/lib/tileCacheBudget';

const STORAGE_KEY = 'veloq-tile-cache';

interface TileCacheSettingsState {
  budgetMb: number;
  /** Keep the ground and elevation tiles around the athlete's areas after a sync. */
  keepAreas: boolean;
  isLoaded: boolean;
  initialise: () => Promise<void>;
  setBudgetMb: (mb: number) => Promise<void>;
  setKeepAreas: (on: boolean) => Promise<void>;
}

/** Store one field beside the others, which the engine reads from the same row. */
async function persistField(field: string, value: unknown): Promise<boolean> {
  let stored: Record<string, unknown> = {};
  try {
    const raw = await getSetting(STORAGE_KEY);
    if (raw) stored = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    // A corrupt value is replaced rather than merged into.
  }
  return setSetting(STORAGE_KEY, JSON.stringify({ ...stored, [field]: value }));
}

export const useTileCacheSettings = create<TileCacheSettingsState>((set, get) => ({
  budgetMb: DEFAULT_TILE_CACHE_BUDGET_MB,
  // On until stored off, so an install that never saw the switch keeps its offline maps.
  keepAreas: true,
  isLoaded: false,

  /**
   * Load the ceiling from storage. Launch runs it, and so does a restore, and
   * either way the store is brought under the ceiling it read.
   */
  initialise: async () => {
    let budgetMb = DEFAULT_TILE_CACHE_BUDGET_MB;
    let keepAreas = true;
    let parsed: Record<string, unknown> = {};
    try {
      const raw = await getSetting(STORAGE_KEY);
      parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      budgetMb = clampTileCacheBudgetMb(parsed.budgetMb);
      keepAreas = parsed.keepAreas !== false;
    } catch {
      // A corrupt or unreadable value takes the default.
    }
    set({ budgetMb, keepAreas, isLoaded: true });
    // Not awaited: launch awaits this initialiser, and bringing the store under
    // a lowered ceiling can delete thousands of files on a Rust thread.
    void applyBasemapBudget(budgetMb);
    try {
      await flattenCacheMode(parsed);
    } catch {
      // Startup must not fail on a migration nothing reads.
    }
  },

  setBudgetMb: async (mb: number) => {
    const budgetMb = clampTileCacheBudgetMb(mb);
    const before = get().budgetMb;
    set({ budgetMb });
    // Resolves once the store has evicted down to the new ceiling, so a caller
    // that re-reads what the store holds sees the post-eviction size.
    const [, stored] = await Promise.all([
      applyBasemapBudget(budgetMb),
      persistField('budgetMb', budgetMb),
    ]);
    if (stored === false) {
      set({ budgetMb: before });
      await applyBasemapBudget(before);
    }
  },

  /**
   * Turning the switch off stops new fetches only. Tiles already kept stay, and
   * the store still evicts them by the limit as before.
   */
  setKeepAreas: async (on: boolean) => {
    const before = get().keepAreas;
    set({ keepAreas: on });
    const stored = await persistField('keepAreas', on);
    if (stored === false) set({ keepAreas: before });
  },
}));

export async function initialiseTileCacheSettings(): Promise<void> {
  await useTileCacheSettings.getState().initialise();
}

/** An older install's proactive cache mode is flattened to ambient in place. */
async function flattenCacheMode(raw: Record<string, unknown>): Promise<void> {
  if (raw.cacheMode && raw.cacheMode !== 'ambient') {
    await setSetting(STORAGE_KEY, JSON.stringify({ cacheMode: 'ambient' }));
  }
}
