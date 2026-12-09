// The page components, by the page the router names. The page table in
// `pages.ts` holds each page's title and place; this holds what it draws. Each
// page is its own script, fetched when the address names it or while the shell
// is idle, so the entry holds the shell and no page it is not showing.

import { NAV, type PageKey } from '../pages';
import { pageChunk, type PageChunk } from './chunk';

export const PAGES: Record<PageKey, PageChunk> = {
  feed: pageChunk(() => import('./Feed').then((m) => ({ default: m.FeedPage }))),
  activity: pageChunk(() => import('./ActivityPage').then((m) => ({ default: m.ActivityRoute }))),
  compare: pageChunk(() => import('./ComparePage').then((m) => ({ default: m.ComparePage }))),
  map: pageChunk(() => import('./Map').then((m) => ({ default: m.MapPage }))),
  routes: pageChunk(() => import('./RoutesPage').then((m) => ({ default: m.RoutesPage }))),
  sections: pageChunk(() => import('./SectionsRoute').then((m) => ({ default: m.SectionsRoute }))),
  fitness: pageChunk(() => import('./Dashboard').then((m) => ({ default: m.FitnessPage }))),
  insights: pageChunk(() => import('./Dashboard').then((m) => ({ default: m.InsightsPage }))),
  strength: pageChunk(
    () => import('./Strength').then((m) => ({ default: m.StrengthPage })),
    'strength'
  ),
  exercise: pageChunk(
    () => import('./Exercise').then((m) => ({ default: m.ExercisePage })),
    'strength'
  ),
  workouts: pageChunk(
    () => import('./WorkoutBuilder').then((m) => ({ default: m.WorkoutBuilder })),
    'strength'
  ),
  live: pageChunk(() => import('./LivePage').then((m) => ({ default: () => <m.LivePage /> }))),
  recordings: pageChunk(() => import('./Recordings').then((m) => ({ default: m.RecordingsPage }))),
  recording: pageChunk(() => import('./Recording').then((m) => ({ default: m.RecordingPage }))),
  settings: pageChunk(() => import('./Settings').then((m) => ({ default: m.SettingsPage }))),
  notfound: pageChunk(() => import('./NotFound').then((m) => ({ default: m.NotFoundPage }))),
};

/** The sidebar's pages in its order, then the pages it does not list. */
export function preloadOrder(): PageKey[] {
  const listed: PageKey[] = NAV.flatMap((group) => group.entries.map((entry) => entry.key));
  const rest = (Object.keys(PAGES) as PageKey[]).filter((key) => !listed.includes(key));
  return [...listed, ...rest];
}

/** Fetches every page's script, one after another in the sidebar's order, while the browser is idle. */
export function preloadPagesWhenIdle(): () => void {
  const queue = preloadOrder();
  let stopped = false;
  let handle: number | undefined;
  const idle = (run: () => void) => {
    const request = window.requestIdleCallback;
    handle = request ? request(run, { timeout: 2_000 }) : window.setTimeout(run, 200);
  };
  const next = () => {
    const key = queue.shift();
    if (stopped || key === undefined) return;
    void PAGES[key].preload().then(() => {
      if (!stopped) idle(next);
    });
  };
  idle(next);
  return () => {
    stopped = true;
    if (handle === undefined) return;
    if (window.cancelIdleCallback) window.cancelIdleCallback(handle);
    else window.clearTimeout(handle);
  };
}
