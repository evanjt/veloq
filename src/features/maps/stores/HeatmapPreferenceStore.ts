/**
 * Whether the map draws the heatmap, and which layers its layers menu has checked.
 *
 * It lives here rather than in the routes and detection store because it is
 * something the map draws, and settings offers it on the maps spoke beside the
 * other things it draws. `RegionalMapView` and the launch path read it outside
 * React, so it is a store with a synchronous getter rather than a context.
 *
 * Every install that has ever turned it off persisted the choice under the
 * routes key, so the first load without a key of its own adopts that value and
 * writes it here.
 *
 * `enabled` is the settings switch, whether the heatmap layer exists at all.
 * `heatmapVisible`, `activitiesVisible` and `routesVisible` are the checks in
 * the map's layers menu, persisted like any other view setting.
 * `applyFilterToHeatmap` is the switch in the Map tab's filters that says whether
 * the filter reaches the heatmap, on by default.
 */

import { create } from 'zustand';

import { getSetting, setSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';
import { debug } from '@/shared/debug/debug';

const log = debug.create('HeatmapPreference');

const HEATMAP_KEY = 'veloq-heatmap-enabled';
const ROUTES_VISIBLE_KEY = 'veloq-map-routes-visible';
const HEATMAP_VISIBLE_KEY = 'veloq-map-heatmap-visible';
const ACTIVITIES_VISIBLE_KEY = 'veloq-map-activities-visible';
const FILTER_ON_HEATMAP_KEY = 'veloq-map-filter-on-heatmap';
/** One key per map kind, each default off; the detail maps remember their own choice. */
const DETAIL_HEATMAP_KEYS = {
  activity: 'veloq-map-heatmap-detail-activity',
  section: 'veloq-map-heatmap-detail-section',
  route: 'veloq-map-heatmap-detail-route',
} as const;
/** The library's sections and routes drawn under a detail map's subject, per layer and map kind. */
const DETAIL_CONTEXT_KEYS = {
  sections: {
    activity: 'veloq-map-sections-detail-activity',
    section: 'veloq-map-sections-detail-section',
    route: 'veloq-map-sections-detail-route',
  },
  routes: {
    activity: 'veloq-map-routes-detail-activity',
    section: 'veloq-map-routes-detail-section',
    route: 'veloq-map-routes-detail-route',
  },
} as const;
const ROUTE_SETTINGS_KEY = 'veloq-route-settings';

const DEFAULT_ENABLED = true;

/** The detail maps that offer the heatmap in their layers menu. */
export type DetailMapKind = keyof typeof DETAIL_HEATMAP_KEYS;

/** The library layers a detail map can draw under its subject, beside the heatmap. */
type DetailContextLayer = keyof typeof DETAIL_CONTEXT_KEYS;

const DETAIL_CONTEXT_LAYERS = Object.keys(DETAIL_CONTEXT_KEYS) as DetailContextLayer[];

const DETAIL_KINDS = Object.keys(DETAIL_HEATMAP_KEYS) as DetailMapKind[];

const DETAIL_HEATMAP_OFF: Record<DetailMapKind, boolean> = {
  activity: false,
  section: false,
  route: false,
};

type DetailChecks = Record<DetailMapKind, boolean>;

const DETAIL_CONTEXT_OFF: Record<DetailContextLayer, DetailChecks> = {
  sections: DETAIL_HEATMAP_OFF,
  routes: DETAIL_HEATMAP_OFF,
};

interface HeatmapPreferenceState {
  enabled: boolean;
  /** Whether the global map draws route lines. Off until the athlete turns it on. */
  routesVisible: boolean;
  /** Whether the global map draws the heatmap layer, when settings has it on. */
  heatmapVisible: boolean;
  /** Whether the global map draws activity markers and traces. */
  activitiesVisible: boolean;
  sectionsVisible: boolean;
  /** Whether the Map tab's filter also narrows the heatmap. Off, the heatmap is the whole library's. */
  applyFilterToHeatmap: boolean;
  /** Whether each kind of detail map draws the heatmap under its subject. Off until turned on. */
  detailHeatmap: Record<DetailMapKind, boolean>;
  /** Whether each kind of detail map draws the library's sections or routes under its subject. */
  detailContext: Record<DetailContextLayer, DetailChecks>;
  isLoaded: boolean;
  setEnabled: (enabled: boolean) => Promise<void>;
  setRoutesVisible: (visible: boolean) => void;
  setHeatmapVisible: (visible: boolean) => void;
  setActivitiesVisible: (visible: boolean) => void;
  setSectionsVisible: (visible: boolean) => void;
  setApplyFilterToHeatmap: (apply: boolean) => void;
  setDetailHeatmap: (kind: DetailMapKind, visible: boolean) => void;
  setDetailContext: (layer: DetailContextLayer, kind: DetailMapKind, visible: boolean) => void;
  initialise: () => Promise<void>;
}

/** A layer check that starts on, so only a stored `false` hides it. */
async function readVisible(key: string): Promise<boolean> {
  return (await getSetting(key)) !== 'false';
}

/** The value the routes store persisted, for an install that predates this key. */
async function adoptedFromRouteSettings(): Promise<boolean> {
  const stored = await getSetting(ROUTE_SETTINGS_KEY);
  if (!stored) return DEFAULT_ENABLED;
  try {
    const parsed = JSON.parse(stored) as { heatmapEnabled?: unknown };
    return typeof parsed.heatmapEnabled === 'boolean' ? parsed.heatmapEnabled : DEFAULT_ENABLED;
  } catch {
    return DEFAULT_ENABLED;
  }
}

async function readDetailHeatmap(): Promise<Record<DetailMapKind, boolean>> {
  const stored = await Promise.all(
    DETAIL_KINDS.map(
      async (kind) => [kind, (await getSetting(DETAIL_HEATMAP_KEYS[kind])) === 'true'] as const
    )
  );
  return { ...DETAIL_HEATMAP_OFF, ...Object.fromEntries(stored) };
}

async function readDetailContext(): Promise<Record<DetailContextLayer, DetailChecks>> {
  const stored = await Promise.all(
    DETAIL_CONTEXT_LAYERS.map(async (layer) => {
      const checks = await Promise.all(
        DETAIL_KINDS.map(
          async (kind) =>
            [kind, (await getSetting(DETAIL_CONTEXT_KEYS[layer][kind])) === 'true'] as const
        )
      );
      return [layer, { ...DETAIL_HEATMAP_OFF, ...Object.fromEntries(checks) }] as const;
    })
  );
  return { ...DETAIL_CONTEXT_OFF, ...Object.fromEntries(stored) };
}

/** False when the value could not be stored. */
function stored(write: Promise<boolean>, what: string): Promise<boolean | void> {
  return write.catch((error) => {
    log.error(`Failed to save ${what}:`, error);
    return false;
  });
}

export const useHeatmapPreference = create<HeatmapPreferenceState>((set, get) => ({
  enabled: DEFAULT_ENABLED,
  routesVisible: false,
  heatmapVisible: true,
  activitiesVisible: true,
  sectionsVisible: true,
  applyFilterToHeatmap: true,
  detailHeatmap: DETAIL_HEATMAP_OFF,
  detailContext: DETAIL_CONTEXT_OFF,
  isLoaded: false,

  initialise: async () => {
    try {
      set({
        routesVisible: (await getSetting(ROUTES_VISIBLE_KEY)) === 'true',
        heatmapVisible: await readVisible(HEATMAP_VISIBLE_KEY),
        activitiesVisible: await readVisible(ACTIVITIES_VISIBLE_KEY),
        applyFilterToHeatmap: await readVisible(FILTER_ON_HEATMAP_KEY),
        detailHeatmap: await readDetailHeatmap(),
        detailContext: await readDetailContext(),
      });
      const own = await getSetting(HEATMAP_KEY);
      if (own !== null && own !== undefined) {
        set({ enabled: own === 'true', isLoaded: true });
        return;
      }
      const adopted = await adoptedFromRouteSettings();
      await setSetting(HEATMAP_KEY, String(adopted));
      set({ enabled: adopted, isLoaded: true });
    } catch (error) {
      log.error('Failed to read the heatmap preference:', error);
      set({ isLoaded: true });
    }
  },

  setRoutesVisible: (visible: boolean) => {
    const { routesVisible } = get();
    void showWhileStoring(
      () => set({ routesVisible: visible }),
      () => stored(setSetting(ROUTES_VISIBLE_KEY, String(visible)), 'the routes visibility'),
      () => set({ routesVisible })
    );
  },

  setHeatmapVisible: (visible: boolean) => {
    const { heatmapVisible } = get();
    void showWhileStoring(
      () => set({ heatmapVisible: visible }),
      () => stored(setSetting(HEATMAP_VISIBLE_KEY, String(visible)), 'the heatmap visibility'),
      () => set({ heatmapVisible })
    );
  },

  setActivitiesVisible: (visible: boolean) => {
    const { activitiesVisible } = get();
    void showWhileStoring(
      () => set({ activitiesVisible: visible }),
      () =>
        stored(setSetting(ACTIVITIES_VISIBLE_KEY, String(visible)), 'the activities visibility'),
      () => set({ activitiesVisible })
    );
  },

  setSectionsVisible: (visible: boolean) => set({ sectionsVisible: visible }),

  setApplyFilterToHeatmap: (apply: boolean) => {
    const { applyFilterToHeatmap } = get();
    void showWhileStoring(
      () => set({ applyFilterToHeatmap: apply }),
      () => stored(setSetting(FILTER_ON_HEATMAP_KEY, String(apply)), 'the filter on the heatmap'),
      () => set({ applyFilterToHeatmap })
    );
  },

  setDetailHeatmap: (kind: DetailMapKind, visible: boolean) => {
    const before = get().detailHeatmap[kind];
    const show = (checked: boolean) =>
      set((state) => ({ detailHeatmap: { ...state.detailHeatmap, [kind]: checked } }));
    void showWhileStoring(
      () => show(visible),
      () =>
        stored(
          setSetting(DETAIL_HEATMAP_KEYS[kind], String(visible)),
          'the detail map heatmap choice'
        ),
      () => show(before)
    );
  },

  setDetailContext: (layer: DetailContextLayer, kind: DetailMapKind, visible: boolean) => {
    const before = get().detailContext[layer][kind];
    const show = (checked: boolean) =>
      set((state) => ({
        detailContext: {
          ...state.detailContext,
          [layer]: { ...state.detailContext[layer], [kind]: checked },
        },
      }));
    void showWhileStoring(
      () => show(visible),
      () =>
        stored(
          setSetting(DETAIL_CONTEXT_KEYS[layer][kind], String(visible)),
          'the detail map layer choice'
        ),
      () => show(before)
    );
  },

  setEnabled: async (enabled: boolean) => {
    const before = get().enabled;
    await showWhileStoring(
      () => set({ enabled }),
      () => stored(setSetting(HEATMAP_KEY, String(enabled)), 'the heatmap preference'),
      () => set({ enabled: before })
    );
  },
}));

/** For the map and the launch path, which read this outside React. */
export function isHeatmapEnabled(): boolean {
  return useHeatmapPreference.getState().enabled;
}

export async function initialiseHeatmapPreference(): Promise<void> {
  await useHeatmapPreference.getState().initialise();
}
