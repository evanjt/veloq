import type { FfiRouteInsight } from 'veloqrs';
import type {
  DataPoint,
  Insight,
  InsightMethodology,
  SupportingRoute,
  SupportingTrend,
  TFunc,
} from '../types';
import { makeInsight } from '../lib/insightBuilder';
import { sectionWithSport } from '../lib/cardSport';
import { sparkline } from '../lib/sparkline';
import {
  candidateTrend,
  numberArg,
  optionalNumberArg,
  type InsightCandidate,
  type LocaleKey,
  type WordingContext,
} from '../lib/insightCandidate';
import { formatDuration, formatDurationDelta, formatMonthYear } from '@/shared/format/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { verdictIcon, verdictRung } from '@/shared/format/trend';
import { printedValue } from '../lib/printedValue';

/** The engine's message keys for a route card. */
const RECORD = 'route.record';
const FASTER = 'route.faster';
const SLOWER = 'route.slower';
const GROUP = 'route.group';

/** The locale keys a route card reads. */
export const ROUTE_WORDS: readonly LocaleKey[] = [
  { key: 'insights.route.recordTitle' },
  { key: 'insights.route.fasterTitle' },
  { key: 'insights.route.slowerTitle' },
  { key: 'insights.route.recordCount', plural: true },
  { key: 'insights.route.fasterCount', plural: true },
  { key: 'insights.route.slowerCount', plural: true },
  { key: 'insights.route.groupMore' },
  { key: 'insights.sectionWithSport' },
  { key: 'insights.line.routeRecord' },
  { key: 'insights.line.routeFaster' },
  { key: 'insights.line.routeSlower' },
  { key: 'insights.line.routeFasterBy' },
  { key: 'insights.line.routeSlowerBy' },
  { key: 'insights.line.routeGroup' },
  { key: 'insights.data.bestTime' },
  { key: 'insights.data.change' },
  { key: 'insights.data.recentEfforts' },
  { key: 'insights.methodology.route' },
  { key: 'insights.methodology.routeSince' },
];

const MAX_ROUTES_IN_BODY = 3;

const directionOf = (row: FfiRouteInsight) => (row.isReverse ? 'reverse' : 'forward');

const rowKeyOf = (row: FfiRouteInsight) => `${row.routeId}-${row.sportType}-${directionOf(row)}`;

const pairOf = (routeId: string, sportType: string) => `${routeId}:${sportType}`;

/**
 * The bundle's rows for the routes the card lists, in the bundle's order. A
 * route ridden both ways is one listed route and two rows, so both come.
 */
function listedRows(candidate: InsightCandidate, context: WordingContext): FfiRouteInsight[] {
  const listed = new Set(candidate.rows.map((row) => pairOf(row.id, row.sportType)));
  return (context.routeInsights ?? []).filter((row) =>
    listed.has(pairOf(row.routeId, row.sportType))
  );
}

function supportingRoutes(rows: readonly FfiRouteInsight[]): SupportingRoute[] {
  // A direction is named where the list holds both of a route's, or the row is
  // the reverse one, so a route ridden one way reads as its plain name.
  const bothWays = new Set<string>();
  const seen = new Map<string, boolean>();
  for (const row of rows) {
    const bucket = pairOf(row.routeId, row.sportType);
    const other = seen.get(bucket);
    if (other !== undefined && other !== row.isReverse) bothWays.add(bucket);
    seen.set(bucket, row.isReverse);
  }
  return rows.map((row) => ({
    rowKey: rowKeyOf(row),
    routeId: row.routeId,
    routeName: row.routeName,
    sportType: row.sportType,
    direction:
      row.isReverse || bothWays.has(pairOf(row.routeId, row.sportType))
        ? directionOf(row)
        : undefined,
    isRecentRecord: row.isRecentRecord,
    trend: row.trend,
    trendSeconds: row.trendSeconds,
    bestTime: row.bestTime,
    daysSinceLast: row.daysSinceLast,
    attemptCount: row.attemptCount,
    recentEfforts: row.recentEfforts,
    navigationTarget: `/route/${row.routeId}`,
  }));
}

function summaryTitle(candidate: InsightCandidate, t: TFunc): string {
  const records = numberArg(candidate, 'records');
  const faster = numberArg(candidate, 'faster');
  const slower = numberArg(candidate, 'slower');
  const parts = [
    records > 0 ? t('insights.route.recordCount', { count: records }) : null,
    faster > 0 ? t('insights.route.fasterCount', { count: faster }) : null,
    slower > 0 ? t('insights.route.slowerCount', { count: slower }) : null,
  ].filter((part): part is string => part !== null);
  return parts.join(', ');
}

/** The single card's title, icon and its tone, by the engine's message. */
const SINGLE: Readonly<
  Record<string, { title: string; icon: string; tone: 'record' | 'positive' | 'negative' }>
> = {
  [RECORD]: { title: 'insights.route.recordTitle', icon: 'trophy-outline', tone: 'record' },
  [FASTER]: { title: 'insights.route.fasterTitle', icon: 'trending-up', tone: 'positive' },
  [SLOWER]: { title: 'insights.route.slowerTitle', icon: 'trending-down', tone: 'negative' },
};

/** A card about one route: its record, or its recent times against the earlier ones. */
function singleRouteInsight(
  candidate: InsightCandidate,
  context: WordingContext,
  methodology: InsightMethodology
): Insight | null {
  const { t, now } = context;
  const shape = SINGLE[candidate.key];
  const [row] = listedRows(candidate, context);
  if (!shape || !row) return null;
  const isRecord = candidate.key === RECORD;
  const faster = candidate.key === FASTER;

  const bestTime: DataPoint = {
    label: t('insights.data.bestTime'),
    value: formatDuration(numberArg(candidate, 'best_time')),
    context: 'good',
  };
  // The engine's change between the two median windows, negative faster,
  // where it measured one.
  const trendSeconds = optionalNumberArg(candidate, 'change');
  // A trend's method names the month of the oldest attempt it compared.
  const trendSince = optionalNumberArg(candidate, 'since');
  const rowMethodology: InsightMethodology =
    trendSince === undefined
      ? methodology
      : {
          description: `${methodology.description} ${t('insights.methodology.routeSince', {
            month: formatMonthYear(wallClockSecondsToLocalDate(trendSince)),
          })}`,
        };
  const change: DataPoint | undefined =
    trendSeconds === undefined
      ? undefined
      : {
          label: t('insights.data.change'),
          value: `${trendSeconds < 0 ? '-' : '+'}${formatDurationDelta(Math.abs(trendSeconds))}`,
          context: trendSeconds < 0 ? 'good' : 'concern',
        };
  const line = isRecord
    ? t('insights.line.routeRecord', { name: row.routeName, time: printedValue(bestTime) })
    : trendSeconds !== undefined
      ? t(faster ? 'insights.line.routeFasterBy' : 'insights.line.routeSlowerBy', {
          name: row.routeName,
          change: formatDurationDelta(Math.abs(trendSeconds)),
          time: printedValue(bestTime),
        })
      : t(faster ? 'insights.line.routeFaster' : 'insights.line.routeSlower', {
          name: row.routeName,
          time: printedValue(bestTime),
        });

  return makeInsight({
    id: `route-${rowKeyOf(row)}`,
    category: 'route',
    priority: candidate.priority as Insight['priority'],
    icon: shape.icon,
    iconTone: shape.tone,
    title: t(shape.title, { name: sectionWithSport(row.routeName, row.sportType, t) }),
    line,
    navigationTarget: `/route/${row.routeId}`,
    timestamp: now,
    confidence: candidate.confidence ?? null,
    supportingData: {
      ...sparkline(row.recentEfforts, t('insights.data.recentEfforts'), `/route/${row.routeId}`, {
        kind: 'timeline',
        format: (seconds) => formatDuration(Math.round(seconds)),
      }),
      // The figure and change a card too short a history to draw states instead.
      hero: bestTime,
      change,
      trend: candidateTrend(candidate),
      routes: supportingRoutes([row]),
    },
    methodology: rowMethodology,
    meta: {
      comparisonKind: 'self',
      sourceTimestamp: candidate.sourceDate * 1000,
      repetitionCount: candidate.repetitionCount,
      placeName: row.routeName,
    },
  });
}

/** One card over every route the engine found, stating its counts. */
function routeGroupInsight(
  candidate: InsightCandidate,
  context: WordingContext,
  methodology: InsightMethodology
): Insight | null {
  const { t, now } = context;
  const rows = listedRows(candidate, context);
  const [first] = rows;
  if (!first) return null;
  const hasRecord = rows.some((row) => row.isRecentRecord);
  const trend: SupportingTrend = candidateTrend(candidate) ?? {
    direction: 'flat',
    verdict: 'flat',
  };
  const named = rows
    .slice(0, MAX_ROUTES_IN_BODY)
    .map((row) => sectionWithSport(row.routeName, row.sportType, t))
    .join(', ');
  const more =
    rows.length > MAX_ROUTES_IN_BODY
      ? ` ${t('insights.route.groupMore', { n: rows.length - MAX_ROUTES_IN_BODY })}`
      : '';
  const counted = summaryTitle(candidate, t);

  return makeInsight({
    id: 'route-group',
    category: 'route',
    priority: candidate.priority as Insight['priority'],
    icon: hasRecord ? 'trophy-outline' : verdictIcon(trend.verdict, trend.direction),
    iconTone: hasRecord ? 'record' : verdictRung(trend.verdict),
    title: counted,
    line: t('insights.line.routeGroup', { counts: counted }),
    body: named + more,
    navigationTarget: `/route/${first.routeId}`,
    timestamp: now,
    confidence: candidate.confidence ?? null,
    supportingData: { routes: supportingRoutes(rows) },
    methodology,
    meta: {
      comparisonKind: 'self',
      sourceTimestamp: candidate.sourceDate * 1000,
      repetitionCount: candidate.repetitionCount,
    },
  });
}

/**
 * Route records and trends as one card: a single card for one route, a group
 * card for two or more, in the stale-PR group's shape.
 *
 * The engine decides which routes qualify, which card they make and counts
 * them, so this only words its candidate over the rows the bundle carries. No
 * rows, as with route matching off, is no card.
 */
export function routeInsight(candidate: InsightCandidate, context: WordingContext): Insight | null {
  const methodology: InsightMethodology = {
    description: context.t('insights.methodology.route'),
  };
  return candidate.key === GROUP
    ? routeGroupInsight(candidate, context, methodology)
    : singleRouteInsight(candidate, context, methodology);
}
