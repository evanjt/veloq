import type { Insight } from '../types';
import {
  textArg,
  type InsightCandidate,
  type LocaleKey,
  type WordingContext,
} from '../lib/insightCandidate';
import type { LatLngShort } from '@/shared/geo/distance';

/**
 * Section changed insights.
 *
 * The detector re-cut, split, restored or reverted a section recently, and
 * its ledger says so. The insight points at the section's history rather
 * than judging the change: what moved and when, never why it was right.
 *
 * The engine decides which changes are said, from its ledger of visible
 * changes on live sections, and sends one candidate per section. This words
 * it and draws the section's line as the bundle carries it.
 */

export interface SectionChangeInput {
  sectionId: string;
  sectionName: string;
  /** recut, split, restored or reverted. */
  kind: string;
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
};

/** The locale keys a changed-section card reads. */
export const SECTION_CHANGED_WORDS: readonly LocaleKey[] = [
  { key: 'insights.sectionChanged.title' },
  { key: 'insights.sectionChanged.body' },
  ...Object.values(KINDS).flatMap((kind) => [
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
  const sectionId = candidate.sectionId;
  if (!kind || !sectionId) return null;
  // The bundle lists the ledger newest first, and the engine said the newest
  // change of each section, so the first row on the section is the one said.
  const change = (context.sectionChanges ?? []).find((row) => row.sectionId === sectionId);
  if (!change) return null;
  const name = textArg(candidate, 'name') || change.sectionName;
  const at = change.at;

  return {
    id: `section_changed-${sectionId}-${at}`,
    category: 'section_changed',
    priority: candidate.priority as Insight['priority'],
    icon: 'history',
    iconTone: 'info',
    title: t('insights.sectionChanged.title', { name }),
    subtitle: t(`insights.sectionChanged.${kind}`),
    line: t(`insights.line.sectionChanged.${kind}`, { name }),
    body: t('insights.sectionChanged.body'),
    navigationTarget: `/section/${sectionId}`,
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
              target: `/section/${sectionId}`,
            },
          }
        : undefined,
    meta: {
      sourceTimestamp: at,
      comparisonKind: 'none',
      placeName: name,
      sectionId,
    },
  };
}
