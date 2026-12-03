import type { TFunction } from 'i18next';
import type { FfiDirectionLine } from 'veloqrs';

import { formatAttemptFigure, type AttemptBasis } from './attemptBasis';

/** The separator a direction line draws between its best and its average. */
const LINE_SEPARATOR = ' · ';

/**
 * One direction's words under a card's stats: its best, called PR when it is the record, then
 * its average, each in the basis the chart plots. An average not read is left off.
 */
export function directionLineText(
  line: FfiDirectionLine,
  basis: AttemptBasis,
  isMetric: boolean,
  t: TFunction
): string {
  const time = formatAttemptFigure(basis, line.bestTimeSecs, line.bestPaceText, isMetric);
  const named = line.bestIsRecord
    ? t('routes.prTime', { time })
    : t('sections.bestValue', { value: time });
  const best = line.bestEstimated ? t('sections.estimatedValue', { value: named }) : named;
  if (line.avgTimeSecs == null) return best;
  const avg = formatAttemptFigure(basis, line.avgTimeSecs, line.avgPaceText, isMetric);
  return [best, t('sections.directionAvgValue', { value: avg })].join(LINE_SEPARATOR);
}
