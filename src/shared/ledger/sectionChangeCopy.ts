/**
 * The words for one ledger change: a headline and at most one reason, shared
 * by the section's history and the activity screen. The engine decides what
 * moved and why. This only picks the sentence and fills it in.
 */

import type { TFunction } from 'i18next';
import type { FfiChangeReason, FfiSectionChangeSummary } from 'veloqrs';
import { formatDistance, formatDuration } from '@/shared/format/format';
import { FIXED_LABEL_LEDGER_KINDS } from './sectionLedger';

type Translate = TFunction;

/** The reasons the copy can word. A tag outside it draws no reason. */
const REASON_KINDS = new Set([
  'usage_change',
  'fork',
  'traffic_cliff',
  'terminus',
  'low_support',
  'trim',
  'seam_clip',
  'pass_end',
]);

/** The sides of a hand-over between two sections the copy can word. */
const HAND_OVER_ROLES = new Set(['replaced', 'took_over', 'merged_into', 'absorbed']);

/** What a row carries beyond its summary that a headline can use. */
interface ChangeSource {
  kind: string;
  summary?: FfiSectionChangeSummary | undefined;
  /** Sections a split left, when the row names them. */
  siblingCount?: number | undefined;
  /** The version a revert put back. */
  version?: number | string | undefined;
  /** Whether a reference anchoring moved the line. */
  anchoredInPlace?: boolean | undefined;
  /** Activities on the line when it formed. */
  rideCount?: number | undefined;
  /** A sport change's sport before and after. */
  sportFrom?: string | undefined;
  sportTo?: string | undefined;
  /** How the row names the activity it is read for. Absent on the section's own history. */
  relation?: string | undefined;
}

interface ChangeCopy {
  headline: string | null;
  reason: string | null;
  /** How the row names the activity it is read for, when that is worth saying. */
  relationLine: string | null;
  /** The records that moved with the change, one line each. */
  records: string[];
}

/** The relations that say something about the activity beyond the change itself. */
const RELATION_LINES = new Set(['record_gained', 'record_lost', 'reference']);

/** One record move. A record is held within one sport and one direction, so the line names both. */
function recordLine(
  t: Translate,
  record: { sport?: string | undefined; direction?: string | undefined; from?: number; to?: number }
): string {
  const parts: string[] = [];
  if (record.sport) {
    parts.push(t(`activityTypes.${record.sport}` as never, { defaultValue: record.sport }));
  }
  if (record.direction) {
    parts.push(t(record.direction === 'reverse' ? 'sections.reverse' : 'sections.forward'));
  }
  parts.push(
    t('sectionHistory.prMoved', {
      from: formatDuration(record.from ?? 0),
      to: formatDuration(record.to ?? 0),
    })
  );
  return parts.join(' · ');
}

const NAME_FALLBACK = 'sectionHistory.pairUnnamed';

function partOf(moved: string | undefined): 'start' | 'end' | 'both' {
  return moved === 'start' || moved === 'end' ? moved : 'both';
}

function reasonLine(
  t: Translate,
  reason: FfiChangeReason,
  summary: FfiSectionChangeSummary,
  isMetric: boolean
): string | null {
  if (!REASON_KINDS.has(reason.kind)) return null;
  const part = partOf(summary.moved);
  const name = reason.neighbour?.name?.trim() || t(NAME_FALLBACK as never);
  const key = `sectionHistory.reason_${reason.kind}_${part}` as never;
  switch (reason.kind) {
    case 'seam_clip':
      if (reason.metres == null) return null;
      return t(key, { distance: formatDistance(reason.metres, isMetric), name });
    case 'trim':
      return t(key, {
        distance: formatDistance(reason.metres ?? 0, isMetric),
        name,
      });
    case 'low_support': {
      if (summary.lengthBefore == null || summary.lengthAfter == null) return null;
      const dropped = Math.abs(summary.lengthBefore - summary.lengthAfter);
      return t(key, { distance: formatDistance(dropped, isMetric), of: reason.of ?? 0 });
    }
    case 'pass_end':
      return t(key);
    default:
      if (reason.count == null || reason.of == null) return null;
      return t(key, { activities: reason.count, of: reason.of, name });
  }
}

/** The headline and the one reason for a change, in the approved wording. */
export function changeCopy(t: Translate, source: ChangeSource, isMetric: boolean): ChangeCopy {
  const { headline, reason } = headlineAndReason(t, source, isMetric);
  const relation = source.relation;
  return {
    headline,
    reason,
    relationLine:
      relation != null && RELATION_LINES.has(relation)
        ? t(`sectionHistory.relation_${relation}` as never)
        : null,
    records: (source.summary?.records ?? []).map((record) =>
      recordLine(t, {
        sport: record.sport ?? undefined,
        direction: record.direction ?? undefined,
        from: record.from ?? 0,
        to: record.to ?? 0,
      })
    ),
  };
}

function headlineAndReason(
  t: Translate,
  source: ChangeSource,
  isMetric: boolean
): { headline: string | null; reason: string | null } {
  const { kind, summary } = source;
  const reason = summary?.reason;

  if (kind === 'recut' && summary?.moved === 'side' && summary.offsetMetres != null) {
    return {
      headline: t('sectionHistory.headline_side' as never, {
        distance: formatDistance(summary.offsetMetres, isMetric),
      }),
      reason: passesLine(t, summary),
    };
  }

  if (
    kind === 'recut' &&
    summary?.moved &&
    summary.lengthBefore != null &&
    summary.lengthAfter != null
  ) {
    const direction = summary.lengthAfter >= summary.lengthBefore ? 'longer' : 'shorter';
    return {
      headline: t(`sectionHistory.headline_${direction}_${partOf(summary.moved)}` as never, {
        from: formatDistance(summary.lengthBefore, isMetric),
        to: formatDistance(summary.lengthAfter, isMetric),
      }),
      reason: reason ? reasonLine(t, reason, summary, isMetric) : null,
    };
  }

  if (kind === 'split' && summary?.moved === 'split' && summary.atMetres != null) {
    const distance = formatDistance(summary.atMetres, isMetric);
    if (reason?.kind === 'fork' && reason.count != null && reason.of != null) {
      return {
        headline: t('sectionHistory.headline_split_fork' as never, {
          distance,
          activities: reason.count,
          of: reason.of,
          name: reason.neighbour?.name?.trim() || t(NAME_FALLBACK as never),
        }),
        reason: null,
      };
    }
    return { headline: t('sectionHistory.headline_split_at' as never, { distance }), reason: null };
  }

  const handOver = handOverHeadline(t, summary);
  if (handOver) return { headline: handOver, reason: null };

  return { headline: kindHeadline(t, source), reason: null };
}

/** How many of the passes over the moved ground now take the new line, when the row counted them. */
function passesLine(t: Translate, summary: FfiSectionChangeSummary): string | null {
  const { passesNewLine, passesOldLine } = summary;
  if (passesNewLine == null || passesOldLine == null) return null;
  return t('sectionHistory.passesNewLine' as never, {
    count: passesNewLine,
    of: passesNewLine + passesOldLine,
  });
}

/** The sentence for a row that names the other section it handed over to or from. */
function handOverHeadline(
  t: Translate,
  summary: FfiSectionChangeSummary | undefined
): string | null {
  const role = summary?.role;
  if (!role || !HAND_OVER_ROLES.has(role)) return null;
  const name = summary?.other?.name?.trim() || t(NAME_FALLBACK as never);
  return t(`sectionHistory.headline_${role}` as never, { name });
}

function kindHeadline(t: Translate, source: ChangeSource): string | null {
  const { kind } = source;
  switch (kind) {
    case 'split': {
      const count = source.siblingCount ?? source.summary?.pieceCount;
      return count != null ? t('sectionHistory.kind_split' as never, { count }) : null;
    }
    case 'reverted':
      return source.version != null
        ? t('sectionHistory.kind_reverted' as never, { version: source.version })
        : null;
    case 'reference_anchored':
      return t(
        (source.anchoredInPlace
          ? 'sectionHistory.kind_reference_anchored_in_place'
          : 'sectionHistory.kind_reference_anchored') as never
      );
    case 'sport_changed': {
      const { sportFrom, sportTo } = source;
      if (!sportFrom || !sportTo) return null;
      const sport = (name: string) => t(`activityTypes.${name}` as never, { defaultValue: name });
      return t('sectionHistory.kind_sport_changed' as never, {
        from: sport(sportFrom),
        to: sport(sportTo),
      });
    }
    case 'formed':
      return source.rideCount
        ? t('sectionHistory.headline_formed' as never, { count: source.rideCount })
        : t('sectionHistory.kind_formed' as never);
    default:
      return FIXED_LABEL_LEDGER_KINDS.has(kind) ? t(`sectionHistory.kind_${kind}` as never) : null;
  }
}

/** One end of a section as its page words it: the label, why it stops there and what lies beyond. */
interface SectionEndLine {
  label: string;
  text: string;
  next: { id: string; name: string } | null;
}

/**
 * The line for the start or the end of a section, from the reason the engine kept for it. Only a
 * count of rides that begin or stop there is worded, so another kind, or a count the engine did
 * not give, draws nothing. The riders through the join are the ones that carry on, so the rides
 * the figure is out of are those and the ones that stop.
 */
export function sectionEndLine(
  t: Translate,
  which: 'start' | 'end',
  reason: FfiChangeReason | null | undefined
): SectionEndLine | null {
  if (reason?.kind !== 'terminus' || reason.count == null || reason.of == null) return null;
  const text = t(which === 'start' ? 'sectionEnds.terminusStart' : 'sectionEnds.terminusEnd', {
    count: reason.count,
    total: reason.count + reason.of,
    rest: reason.of,
  });
  const next = reason.neighbour?.available
    ? { id: reason.neighbour.id, name: reason.neighbour.name?.trim() || t(NAME_FALLBACK as never) }
    : null;
  return { label: t(which === 'start' ? 'sectionEnds.start' : 'sectionEnds.end'), text, next };
}
