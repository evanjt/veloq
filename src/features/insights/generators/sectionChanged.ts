import type { Insight } from '../types';
import {
  textArg,
  type InsightCandidate,
  type LocaleKey,
  type WordingContext,
} from '../lib/insightCandidate';
import type { LatLngShort } from '@/shared/geo/distance';
import type { FfiSectionChangeSummary } from 'veloqrs';
import type { RoutePath } from '@/shared/app/navigation';
import { changeCopy } from '@/features/routes/lib/sectionChangeCopy';
import { routeChangeCopy, type RouteHistoryEvent } from '@/features/routes/lib/routeChangeCopy';

/**
 * Section changed insights.
 *
 * The detector re-cut, split, restored, reverted, merged, dissolved or
 * replaced a section recently, or a route merged away or dissolved, and the
 * ledger says so. The insight says what moved and the one reason the engine
 * recorded, and opens the history at that entry.
 *
 * The engine decides which changes are said, from its ledger of visible
 * changes on live sections, and sends one candidate per section. This words
 * it and draws the section's line as the bundle carries it.
 */

export interface SectionChangeInput {
  sectionId: string;
  sectionName: string;
  /** A section's ledger kind, or a route's. */
  kind: string;
  /** Whether `sectionId` names a section or a route. A section when absent. */
  subject?: 'section' | 'route' | undefined;
  /** The ledger row the history opens at. */
  eventId?: number | undefined;
  /** What the change did, as the section's history words it. */
  summary?: FfiSectionChangeSummary | undefined;
  /** Epoch ms of the change. */
  at: number;
  points?: LatLngShort[] | undefined;
}

/** The kind each of the engine's messages names, which picks the subtitle and the row sentence. */
const KINDS: Readonly<Record<string, string>> = {
  'section_changed.recut': 'recut',
  'section_changed.split': 'split',
  'section_changed.restored': 'restored',
  'section_changed.reverted': 'reverted',
  'section_changed.merged': 'merged',
  'section_changed.dissolved': 'dissolved',
  'section_changed.replaced': 'superseded',
  'section_changed.route_merged': 'merged',
  'section_changed.route_dissolved': 'dissolved',
};

/** The kinds that kept a card sentence of their own before the engine said what moved. */
const FIXED_LINE_KINDS: ReadonlySet<string> = new Set(['recut', 'split', 'restored', 'reverted']);

/** The locale keys a changed-section card reads. */
export const SECTION_CHANGED_WORDS: readonly LocaleKey[] = [
  { key: 'insights.sectionChanged.title' },
  { key: 'insights.sectionChanged.body' },
  ...[...FIXED_LINE_KINDS].flatMap((kind) => [
    { key: `insights.sectionChanged.${kind}` },
    { key: `insights.line.sectionChanged.${kind}` },
  ]),
];

/**
 * The card for one changed section, or none when the bundle no longer holds a
 * change on it, as while the library holds no sections.
 */
export function sectionChangedInsight(
  candidate: InsightCandidate,
  context: WordingContext
): Insight | null {
  const { t, now } = context;
  const kind = KINDS[candidate.key];
  const isRoute = candidate.key.startsWith('section_changed.route_');
  const subjectId = isRoute ? candidate.routeId : candidate.sectionId;
  if (!kind || !subjectId) return null;
  // The bundle lists the ledger newest first, and the engine said the newest
  // change of each subject, so the first row on it is the one said.
  const change = (context.sectionChanges ?? []).find(
    (row) => row.sectionId === subjectId && (row.subject === 'route') === isRoute
  );
  if (!change) return null;
  const name = textArg(candidate, 'name') || change.sectionName;
  const at = change.at;
  const copy = isRoute
    ? {
        headline: routeChangeCopy(
          t as never,
          {
            kind,
            routes: [],
            quietCount: 0,
            activitiesIn: [],
            activitiesOut: [],
          } as unknown as RouteHistoryEvent
        ).headline,
        reason: null,
      }
    : changeCopy(t as never, { kind, summary: change.summary }, context.isMetric ?? true);
  // A change the engine measured is said by what it measured. One that stored
  // nothing keeps the plain sentence for its kind.
  const plain = FIXED_LINE_KINDS.has(kind) && (isRoute || !change.summary);
  const line = plain ? t(`insights.line.sectionChanged.${kind}`, { name }) : copy.headline;
  if (!line) return null;
  const target: RoutePath = isRoute
    ? (`/route/history/${subjectId}` as RoutePath)
    : change.eventId != null
      ? (`/section/history/${subjectId}?event=${change.eventId}` as RoutePath)
      : (`/section/${subjectId}` as RoutePath);

  return {
    id: `section_changed-${subjectId}-${at}`,
    category: 'section_changed',
    priority: candidate.priority as Insight['priority'],
    icon: 'history',
    iconTone: 'info',
    title: t('insights.sectionChanged.title', { name }),
    subtitle: plain ? t(`insights.sectionChanged.${kind}`) : line,
    line,
    ...(copy.reason ? { body: copy.reason } : {}),
    navigationTarget: target,
    timestamp: now,
    // The dot is the fingerprint diff's to set, so a card the athlete has
    // seen loses it.
    isNew: false,
    confidence: candidate.confidence ?? null,
    supportingData:
      change.points && change.points.length >= 2
        ? {
            history: {
              kind: 'line',
              points: change.points,
              target,
            },
          }
        : undefined,
    meta: {
      sourceTimestamp: at,
      comparisonKind: 'none',
      placeName: name,
      ...(isRoute ? {} : { sectionId: subjectId }),
    },
  };
}
