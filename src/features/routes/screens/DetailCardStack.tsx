/**
 * The cards a route or section screen's sheet can hold, by kind, and the stack that draws them.
 *
 * Each kind's card takes the subject's id and what it was opened with. A kind with no card here
 * opens as its own screen.
 *
 * The activity's card is loaded when it is first drawn rather than imported: the activity feature
 * reads this one's barrel, and a module of its own read at evaluation would close that cycle.
 */
import React from 'react';

import {
  MapSheetCards,
  type MapSheetCardProps,
  type MapSheetCardRegistry,
} from '@/shared/app/MapSheetCards';
import type { MapSheetCardParams } from '@/shared/app/mapSheetHost';
import { parseComparedBlocks } from '@/shared/format/efficiencyBlocks';
import { RouteCalendarCard, SectionCalendarCard } from './DetailCalendarCard';
import { RouteDetailCard } from './RouteDetailCard';
import { SectionDetailCard } from './SectionDetailCard';
import { RouteHistoryCard } from './RouteHistoryCard';
import { SectionHistoryCard } from './SectionHistoryCard';
import { SectionLapsCard } from './SectionLapsCard';

function RouteCard({ id, params }: MapSheetCardProps) {
  return <RouteDetailCard id={id} activityId={params.activityId} />;
}

function SectionCard({ id, params }: MapSheetCardProps) {
  return (
    <SectionDetailCard
      id={id}
      activityId={params.activityId}
      origin={params.origin}
      compared={parseComparedBlocks(params.baselineFrom, params.recentFrom)}
    />
  );
}

function ActivityCard({ id, params }: MapSheetCardProps) {
  const { ActivityDetailCard } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@/features/activity/components/ActivityDetailCard') as typeof import('@/features/activity/components/ActivityDetailCard');
  return <ActivityDetailCard id={id} tab={params.tab} />;
}

function ActivityZones({ id }: MapSheetCardProps) {
  const { ActivityZonesCard } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@/features/activity/components/ActivityZonesCard') as typeof import('@/features/activity/components/ActivityZonesCard');
  return <ActivityZonesCard id={id} />;
}

function SectionHistory({ id, params }: MapSheetCardProps) {
  return <SectionHistoryCard id={id} event={params.event} />;
}

function RouteHistory({ id, params }: MapSheetCardProps) {
  return <RouteHistoryCard id={id} event={params.event} />;
}

function SectionLaps({ id, params }: MapSheetCardProps) {
  return (
    <SectionLapsCard
      id={id}
      range={params.range}
      sport={params.sport}
      activityId={params.activityId}
    />
  );
}

function SectionCalendar({ id, params }: MapSheetCardProps) {
  return <SectionCalendarCard id={id} range={params.range} sport={params.sport} />;
}

function RouteCalendar({ id, params }: MapSheetCardProps) {
  return <RouteCalendarCard id={id} range={params.range} sport={params.sport} />;
}

export const DETAIL_CARDS: MapSheetCardRegistry = {
  route: RouteCard,
  section: SectionCard,
  activity: ActivityCard,
  'activity-zones': ActivityZones,
  'section-history': SectionHistory,
  'section-laps': SectionLaps,
  'section-calendar': SectionCalendar,
  'route-calendar': RouteCalendar,
  'route-history': RouteHistory,
};

/** The host's sheet of cards. `rootParams` are what the host's route was opened with. */
export function DetailCardStack({ rootParams }: { rootParams: MapSheetCardParams }) {
  return <MapSheetCards registry={DETAIL_CARDS} rootParams={rootParams} />;
}
