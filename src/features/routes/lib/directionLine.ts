import type { TFunction } from 'i18next';
import type { FfiDirectionLine } from 'veloqrs';

import { formatAttemptFigure, type AttemptBasis } from './attemptBasis';

/** The separator a direction line draws between its best and its average. */
const LINE_SEPARATOR = ' · ';

/** A direction line's words, split so the record can be pressed. */
interface DirectionLineParts {
  /** The best, then the average, each as drawn. The record leads when it is the best. */
  best: string;
  /** The record's words and ride, when the direction holds one. */
  record: { text: string; activityId: string } | null;
  /** The record is the best, so `best` is the record's words and `record` repeats it. */
  bestIsRecord: boolean;
  avg: string | null;
}

/**
 * One direction's best, its record and its average. The record is named whatever the range, so a
 * range best that is not the record still shows the time to beat, called PR and never Best.
 */
export function directionLineParts(
  line: FfiDirectionLine,
  basis: AttemptBasis,
  isMetric: boolean,
  t: TFunction
): DirectionLineParts {
  const time = formatAttemptFigure(basis, line.bestTimeSecs, line.bestPaceText, isMetric);
  const named = line.bestIsRecord
    ? t('routes.prTime', { time })
    : t('sections.bestValue', { value: time });
  const best = line.bestEstimated ? t('sections.estimatedValue', { value: named }) : named;
  const recordTime =
    line.recordTimeSecs == null
      ? null
      : formatAttemptFigure(basis, line.recordTimeSecs, line.recordPaceText, isMetric);
  const record =
    recordTime != null && line.recordActivityId != null
      ? { text: t('routes.prTime', { time: recordTime }), activityId: line.recordActivityId }
      : null;
  const avg =
    line.avgTimeSecs == null
      ? null
      : t('sections.directionAvgValue', {
          value: formatAttemptFigure(basis, line.avgTimeSecs, line.avgPaceText, isMetric),
        });
  return { best, record, bestIsRecord: line.bestIsRecord, avg };
}

/** The line's parts as one string: the best, the record when it is not the best, the average. */
export function directionLineWords(parts: DirectionLineParts): string {
  return [
    parts.best,
    ...(parts.record && !parts.bestIsRecord ? [parts.record.text] : []),
    ...(parts.avg ? [parts.avg] : []),
  ].join(LINE_SEPARATOR);
}

/**
 * One direction's words under a card's stats: its best, its record when the best is not it, then
 * its average, each in the basis the chart plots. An average not read is left off.
 */
export function directionLineText(
  line: FfiDirectionLine,
  basis: AttemptBasis,
  isMetric: boolean,
  t: TFunction
): string {
  return directionLineWords(directionLineParts(line, basis, isMetric, t));
}
