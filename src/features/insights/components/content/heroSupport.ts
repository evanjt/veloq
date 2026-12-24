import type { TFunction } from 'i18next';
import { formatDuration, formatEpochDayUtc } from '@/shared/format/format';
import type { Insight } from '@/types';

/**
 * The line under an insight sheet's figure, where the kind has one to say. A
 * section record states what it beat: the margin and the earlier best with its
 * day. A record with no earlier best has no line.
 */
export function heroSupport(insight: Insight, t: TFunction): string | undefined {
  if (insight.category !== 'section_pr') return undefined;
  const pr = insight.supportingData?.sections?.[0];
  if (pr?.deltaSeconds == null || pr.deltaSeconds <= 0) return undefined;
  if (pr.previousBestTime == null || pr.previousBestDate == null) return undefined;
  return t('insights.sectionPrSheet.heroSupport', {
    delta: formatDuration(pr.deltaSeconds),
    time: pr.bestEstimated
      ? t('sections.estimatedValue', { value: formatDuration(pr.previousBestTime) })
      : formatDuration(pr.previousBestTime),
    date: formatEpochDayUtc(pr.previousBestDate),
  });
}
