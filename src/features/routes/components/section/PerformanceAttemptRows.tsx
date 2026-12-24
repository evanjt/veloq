/**
 * The attempts of a history too short to plot: the engine's comparison for
 * this activity as one line, then each counted attempt as a row of its date,
 * its figure and its standing against the record, newest first. A row opens
 * its activity. Excluded attempts, while they are shown, follow as rows that select their
 * attempt, so the card under the rows can include it again.
 */

import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { useMetricSystem } from '@/shared/app';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { formatShortDateWithYear } from '@/shared/format/format';
import {
  formatAttemptHeadline,
  markEstimated,
  type AttemptBasis,
} from '@/features/routes/lib/attemptBasis';
import { scatterStanding, scatterStandingText } from '@/features/routes/lib/scatterMarks';
import type { ScatterChartPoint } from '@/features/routes/lib/scatterData';
import { spacing } from '@/theme';
import { Row, Txt } from '@/shared/ui';
import type { ActivityType } from '@/types';
import type { FfiRecordStep } from 'veloqrs';

interface PerformanceAttemptRowsProps {
  /** The counted attempts of the direction on show. */
  attempts: readonly ScatterChartPoint[];
  activityType: ActivityType;
  basis: AttemptBasis;
  thisActivityId: string | undefined;
  progression: readonly FfiRecordStep[];
  recordsSettled: boolean;
  /** The excluded attempts of the direction, listed only while they are shown. */
  excluded?: readonly ScatterChartPoint[];
  /** The attempt the card is on, whose excluded row reads as chosen. */
  selectedId?: string | undefined;
  onSelectExcluded?: ((point: ScatterChartPoint) => void) | undefined;
}

export function PerformanceAttemptRows({
  attempts,
  activityType,
  basis,
  thisActivityId,
  progression,
  recordsSettled,
  excluded = [],
  selectedId,
  onSelectExcluded,
}: PerformanceAttemptRowsProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const openDetail = useOpenDetail();
  const axis = basis === 'time' ? 'time' : 'speed';
  const standingOf = (point: ScatterChartPoint) =>
    recordsSettled
      ? scatterStandingText(
          scatterStanding(point, progression, axis),
          axis,
          activityType,
          isMetric,
          t
        )
      : null;
  const own = attempts.find((point) => point.activityId === thisActivityId);
  const comparison = own ? standingOf(own) : null;
  const newestFirst = [...attempts].sort((a, b) => b.date.getTime() - a.date.getTime());
  const excludedNewestFirst = [...excluded].sort((a, b) => b.date.getTime() - a.date.getTime());

  return (
    <View testID="performance-attempt-rows">
      {comparison ? (
        <Txt role="bodyBold" testID="performance-comparison" style={styles.comparison}>
          {comparison}
        </Txt>
      ) : null}
      {newestFirst.map((point) => {
        const figure = markEstimated(
          formatAttemptHeadline(basis, point.sectionTime, point.speed, isMetric, point.speedPace),
          point.estimated,
          t
        );
        const standing = standingOf(point);
        return (
          <Row
            key={point.id}
            behaviour="navigate"
            inset="none"
            testID={`performance-attempt-row-${point.activityId}`}
            accessibilityLabel={composeAccessibilityLabel(
              t('sections.attemptOpen'),
              point.activityName,
              formatShortDateWithYear(point.date),
              figure,
              standing
            )}
            onPress={() => openDetail({ kind: 'activity', id: point.activityId })}
          >
            <Txt style={styles.date}>{formatShortDateWithYear(point.date)}</Txt>
            <Txt role="bodyBold">{figure}</Txt>
            {standing ? (
              <Txt role="caption" tone="secondary" style={styles.standing}>
                {standing}
              </Txt>
            ) : null}
          </Row>
        );
      })}
      {excludedNewestFirst.map((point) => {
        const figure = markEstimated(
          formatAttemptHeadline(basis, point.sectionTime, point.speed, isMetric, point.speedPace),
          point.estimated,
          t
        );
        return (
          <Row
            key={point.id}
            behaviour="select"
            inset="none"
            selected={point.id === selectedId}
            testID={`performance-excluded-row-${point.activityId}`}
            accessibilityLabel={composeAccessibilityLabel(
              t('sections.attemptExcluded'),
              point.activityName,
              formatShortDateWithYear(point.date),
              figure
            )}
            onPress={() => onSelectExcluded?.(point)}
          >
            <Txt style={styles.date}>{formatShortDateWithYear(point.date)}</Txt>
            <Txt role="bodyBold">{figure}</Txt>
            <Txt role="caption" tone="secondary" style={styles.standing}>
              {t('sections.attemptExcluded')}
            </Txt>
          </Row>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  comparison: {
    marginBottom: spacing.sm,
  },
  date: {
    flex: 1,
  },
  standing: {
    flex: 1,
    textAlign: 'right',
  },
});
