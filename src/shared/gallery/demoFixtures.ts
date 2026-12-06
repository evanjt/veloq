/**
 * The gallery's fixtures for feature components, read from the demo library.
 *
 * Each read seeds the demo engine first and then asks the same engine read the
 * real screen asks, so a card draws what a demo user's screen would. Reads are
 * lazy: a variant's props are only built when the gallery draws it, and the
 * fixtures are never loaded in a session that does not open the gallery.
 */

import { activities } from 'veloqrs';
import type { FeedCard } from '@/features/activity/types';
import type { Section, RouteGroup } from '@/features/routes/types';
import type { WellnessData } from '@/types';
import { seedDemoEngine } from '@/shared/app/seedDemoEngine';
import { demoRoutes } from '@/shared/demo/routes/routes';
import { readWellness } from '@/features/wellness/hooks/useWellness';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';

const SECONDS_PER_DAY = 86_400;
const WELLNESS_DAYS = { typical: 42, dense: 365 } as const;

let seeded = false;
function seeded_(): void {
  if (seeded) return;
  seedDemoEngine();
  seeded = true;
}

/** Stored wellness days ending today, as the Fitness tab reads them. */
export function demoWellnessDays(kind: keyof typeof WELLNESS_DAYS | 'single'): WellnessData[] {
  seeded_();
  const today = new Date();
  const span = kind === 'single' ? 0 : WELLNESS_DAYS[kind];
  const days = readWellness(
    formatLocalDate(addLocalDays(today, -span)),
    formatLocalDate(today)
  ).days;
  return kind === 'single' ? days.slice(-1) : days;
}

/** Feed cards for the last `days` days, newest first, as the feed reads them. */
export function demoFeedCards(days: number): FeedCard[] {
  seeded_();
  const now = Math.floor(Date.now() / 1000);
  return activities.getFeedCards(now - days * SECONDS_PER_DAY, now) as FeedCard[];
}

/** The zones, maximum heart rate and its source for a demo activity, as the detail screen reads them. */
export function demoDetailData(activityId: string) {
  seeded_();
  return activities.getActivityDetailData(activityId, 1);
}

/** The first demo card of a sport, or the first card when none matches. */
export function demoFeedCard(sport: string): FeedCard {
  const cards = demoFeedCards(365);
  const card = cards.find((c) => c.sportType === sport) ?? cards[0];
  if (!card) throw new Error('The demo library has no activities');
  return card;
}

/** The demo routes' lines, one per route, as the rows' previews draw them. */
function demoTrack(index: number) {
  const route = demoRoutes[index % demoRoutes.length];
  if (!route) throw new Error('The demo library has no routes');
  return {
    route,
    points: route.coordinates.map(([latitude, longitude]) => ({ latitude, longitude })),
  };
}

export function demoRouteGroup(index: number, overrides: Partial<RouteGroup> = {}): RouteGroup {
  const { route, points } = demoTrack(index);
  return {
    id: route.id,
    name: route.name,
    activityIds: ['demo-test-0'],
    activityCount: 1,
    type: route.type as RouteGroup['type'],
    distance: route.distance,
    representativePoints: points as unknown as RouteGroup['representativePoints'],
    ...overrides,
  };
}

export function demoSection(index: number, overrides: Partial<Section> = {}): Section {
  const { route, points } = demoTrack(index);
  return {
    id: `gallery-${route.id}`,
    sectionType: 'auto',
    name: route.name,
    sportTypes: [route.type],
    polyline: points as unknown as Section['polyline'],
    distanceMeters: route.distance,
    activityIds: ['demo-test-0'],
    visitCount: 1,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}
