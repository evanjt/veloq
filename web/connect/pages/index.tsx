// The page components, by the page the router names. The page table in
// `pages.ts` holds each page's title and place; this holds what it draws. Each
// page is its own script, fetched when the address names it or while the shell
// is idle, so the entry holds the shell and no page it is not showing.

import { NAV, type PageKey } from '../pages';
import { pageChunk, type PageChunk } from './chunk';

export const PAGES: Record<PageKey, PageChunk> = {
  feed: pageChunk(() => import('./Feed').then((m) => ({ default: m.FeedPage })), 'datePicker'),
  calendar: pageChunk(
    () => import('./Calendar').then((m) => ({ default: m.CalendarPage })),
    'calendar'
  ),
  activity: pageChunk(
    () => import('./ActivityPage').then((m) => ({ default: m.ActivityRoute })),
    ['activity', 'sections']
  ),
  compare: pageChunk(
    () => import('./ComparePage').then((m) => ({ default: m.ComparePage })),
    ['activity', 'compare']
  ),
  map: pageChunk(
    () => import('./Map').then((m) => ({ default: m.MapPage })),
    ['activity', 'sections', 'datePicker']
  ),
  routes: pageChunk(
    () => import('./RoutesPage').then((m) => ({ default: m.RoutesPage })),
    ['routes', 'sections', 'datePicker']
  ),
  sections: pageChunk(
    () => import('./SectionsRoute').then((m) => ({ default: m.SectionsRoute })),
    ['routes', 'sections', 'datePicker']
  ),
  fitness: pageChunk(
    () => import('./Dashboard').then((m) => ({ default: m.FitnessPage })),
    ['dashboard', 'datePicker']
  ),
  insights: pageChunk(
    () => import('./Dashboard').then((m) => ({ default: m.InsightsPage })),
    'dashboard'
  ),
  explore: pageChunk(
    () => import('./Explore').then((m) => ({ default: m.ExplorePage })),
    ['explore', 'datePicker']
  ),
  curves: pageChunk(
    () => import('./Curves').then((m) => ({ default: m.CurvesPage })),
    ['explore', 'datePicker']
  ),
  volume: pageChunk(
    () => import('./Volume').then((m) => ({ default: m.VolumePage })),
    ['volume', 'datePicker']
  ),
  periods: pageChunk(
    () => import('./Periods').then((m) => ({ default: m.PeriodsPage })),
    ['periods', 'datePicker']
  ),
  zones: pageChunk(
    () => import('./Zones').then((m) => ({ default: m.ZonesPage })),
    ['zones', 'datePicker']
  ),
  strength: pageChunk(
    () => import('./Strength').then((m) => ({ default: m.StrengthPage })),
    ['strength', 'datePicker']
  ),
  exercises: pageChunk(
    () => import('./Exercises').then((m) => ({ default: m.ExercisesPage })),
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
  live: pageChunk(
    () => import('./LivePage').then((m) => ({ default: () => <m.LivePage /> })),
    'strength'
  ),
  recordings: pageChunk(
    () => import('./Recordings').then((m) => ({ default: m.RecordingsPage })),
    ['recordings', 'settings']
  ),
  recording: pageChunk(
    () => import('./Recording').then((m) => ({ default: m.RecordingPage })),
    ['recordings', 'settings', 'activity']
  ),
  library: pageChunk(
    () => import('./Library').then((m) => ({ default: m.LibraryPage })),
    ['library', 'settings', 'datePicker']
  ),
  settings: pageChunk(
    () => import('./Settings').then((m) => ({ default: m.SettingsPage })),
    'settings'
  ),
  detection: pageChunk(
    () => import('./DetectionLab').then((m) => ({ default: m.DetectionLabPage })),
    ['settings', 'slider']
  ),
  notfound: pageChunk(() => import('./NotFound').then((m) => ({ default: m.NotFoundPage }))),
};

/** The sidebar's pages in its order, then the pages it does not list. */
function preloadOrder(): PageKey[] {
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
