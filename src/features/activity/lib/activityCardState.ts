/**
 * What an activity card shares with the map it sits over, kept as the card's state in the host's
 * entry (`mapSheetHost`): the tab on show, the point a chart scrub is on, the section a row holds
 * highlighted, the detail bundle the card read, and the section a marker tap asked the Sections tab to show. The card holds the
 * first three as its own and writes them for the map, which reads each field on its own, so a
 * scrub renders the map and not the card. A marker tap on the map writes the section to show,
 * which the card reads from its own place in the stack and opens the Sections tab on.
 */
import type { ActivityDetailBundle } from '../hooks/useActivityDetailData';
import {
  patchHostCard,
  useHostCardField,
  useHostTopCardField,
  useMapSheetHosts,
} from '@/shared/app/mapSheetHost';

const ACTIVE_TAB = 'activeTab';
const HIGHLIGHT_INDEX = 'highlightIndex';
const HIGHLIGHTED_SECTION = 'highlightedSectionId';
const FOCUS_SECTION = 'focusSectionId';
const FOCUS_ROUTES = 'focusRoutes';
const DETAIL = 'detail';

/** The tabs an activity card can show. */
export type ActivityTab = 'charts' | 'exercises' | 'lengths' | 'routes' | 'sections';

const ACTIVITY_TABS: readonly ActivityTab[] = [
  'charts',
  'exercises',
  'lengths',
  'routes',
  'sections',
];

/**
 * The tab a card opens on when the reader has not chosen one: the one its link names, else
 * Exercises for a strength session, else Charts.
 */
export function initialActivityTab(tab: string | undefined, isStrength: boolean): ActivityTab {
  if (ACTIVITY_TABS.includes(tab as ActivityTab)) return tab as ActivityTab;
  return isStrength ? 'exercises' : 'charts';
}

/**
 * The tab the card at `index` in its host's stack last showed, or undefined when it has shown none.
 * A stop move presents the sheet again and mounts the card afresh, so this is what gives the tab
 * back.
 */
export function keptActivityTab(hostKey: string, index: number): ActivityTab | undefined {
  const kept = useMapSheetHosts.getState().hosts[hostKey]?.cards[index]?.state[ACTIVE_TAB];
  return ACTIVITY_TABS.includes(kept as ActivityTab) ? (kept as ActivityTab) : undefined;
}

interface ActivityCardWriter {
  setActiveTab: (tab: ActivityTab) => void;
  /** The chart's scrub point, bound so it can be handed to a chart as a stable callback. */
  setHighlightIndex: (index: number | null) => void;
  setHighlightedSectionId: (sectionId: string | null) => void;
  /** A marker tap on the map: the Sections tab, opened on that section's row. */
  showSection: (sectionId: string) => void;
  /** A tap on the matched route on the map: the Routes tab. */
  showRoute: () => void;
  /** The card has switched to the Routes tab a map tap asked for. */
  routeShown: () => void;
  /** The Sections tab has scrolled to the section a marker asked for. */
  sectionShown: () => void;
  /** The bundle the card read for `activityId`, for the map to draw from without a read of its own. */
  setDetail: (activityId: string, bundle: ActivityDetailBundle | null) => void;
}

/**
 * The writes to the state of the activity card at `index` in its host's stack, the root at 0. A
 * card kept mounted under another writes to itself rather than to the card on show.
 */
export function activityCardWriter(hostKey: string, index: number): ActivityCardWriter {
  const patch = (fields: Readonly<Record<string, unknown>>) =>
    patchHostCard(hostKey, index, fields);
  return {
    setActiveTab: (tab) => patch({ [ACTIVE_TAB]: tab }),
    setHighlightIndex: (highlightIndex) => patch({ [HIGHLIGHT_INDEX]: highlightIndex }),
    setHighlightedSectionId: (sectionId) => patch({ [HIGHLIGHTED_SECTION]: sectionId }),
    showSection: (sectionId) => patch({ [FOCUS_SECTION]: sectionId }),
    sectionShown: () => patch({ [FOCUS_SECTION]: null }),
    showRoute: () => patch({ [FOCUS_ROUTES]: true }),
    routeShown: () => patch({ [FOCUS_ROUTES]: false }),
    setDetail: (activityId, bundle) => patch({ [DETAIL]: bundle ? { activityId, bundle } : null }),
  };
}

/** The tab the card on show is on, or `fallback` before the card has written one. */
export function useCardActiveTab(hostKey: string, fallback: ActivityTab): ActivityTab {
  return useHostTopCardField<ActivityTab>(hostKey, ACTIVE_TAB) ?? fallback;
}

/** The point the card's chart scrub is on. */
export function useCardHighlightIndex(hostKey: string): number | null {
  return useHostTopCardField<number | null>(hostKey, HIGHLIGHT_INDEX) ?? null;
}

/** The section a row on the card holds highlighted. */
export function useCardHighlightedSection(hostKey: string): string | null {
  return useHostTopCardField<string | null>(hostKey, HIGHLIGHTED_SECTION) ?? null;
}

/**
 * The section a marker tap asked the Sections tab of the card at `index` to show, until the tab
 * has shown it.
 */
export function useCardFocusSection(hostKey: string, index: number): string | null {
  return useHostCardField<string | null>(hostKey, index, FOCUS_SECTION) ?? null;
}

/** Whether a map tap asked the card at `index` for its Routes tab, until the card has shown it. */
export function useCardFocusRoutes(hostKey: string, index: number): boolean {
  return useHostCardField<boolean>(hostKey, index, FOCUS_ROUTES) ?? false;
}

/** The bundle the card on show read for `activityId`; null before it has written one. */
export function useCardDetail(hostKey: string, activityId: string): ActivityDetailBundle | null {
  const held = useHostTopCardField<{ activityId: string; bundle: ActivityDetailBundle } | null>(
    hostKey,
    DETAIL
  );
  return held?.activityId === activityId ? held.bundle : null;
}
