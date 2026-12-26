import React, { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiBesideDone, FfiBesideFigure, FfiBesideRow } from 'veloqrs';
import { FfiBesideFigureKind, FfiBesideKind } from 'veloqrs';

import { formatDistance, formatDuration, formatLoad } from '@/shared/format/format';
import { formatWeight } from '@/shared/format/weight';
import { planStepLines } from '@/features/activity/light';
import { Txt } from '@/shared/ui';
import { spacing } from '@/theme';

/** The mark for a figure nothing gave. */
const ABSENT = '\u2013';

function setText(set: FfiBesideFigure['sets'][number], isMetric: boolean): string {
  const parts = [
    set.reps != null ? `${set.reps}` : null,
    set.weightKg != null ? formatWeight(set.weightKg, isMetric) : null,
    set.durationSecs != null ? formatDuration(set.durationSecs) : null,
  ].filter((part): part is string => part !== null);
  return parts.join(' \u00D7 ');
}

/** One side of a row as the athlete reads it; a figure no source gave is a dash. */
function besideFigureText(figure: FfiBesideFigure, isMetric: boolean): string {
  switch (figure.kind) {
    case FfiBesideFigureKind.Seconds:
      return figure.value != null ? formatDuration(figure.value) : ABSENT;
    case FfiBesideFigureKind.Metres:
      return figure.value != null ? formatDistance(figure.value, isMetric) : ABSENT;
    case FfiBesideFigureKind.Load:
      return figure.value != null ? formatLoad(figure.value) : ABSENT;
    case FfiBesideFigureKind.Sets:
      return figure.sets.map((set) => setText(set, isMetric)).join(', ') || ABSENT;
    default:
      return ABSENT;
  }
}

function rowLabel(row: FfiBesideRow, t: TFunction): string {
  switch (row.kind) {
    case FfiBesideKind.Time:
      return t('plan.measureTime');
    case FfiBesideKind.Distance:
      return t('plan.measureDistance');
    case FfiBesideKind.Load:
      return t('metrics.trainingLoad');
    default:
      return row.label;
  }
}

/** Planned beside done, two columns, with no difference, percentage, colour or remark. */
export function BesideTable({
  beside,
  isMetric,
  swim = false,
  testID,
}: {
  beside: FfiBesideDone | null | undefined;
  isMetric: boolean;
  /** A swim's pace reads per 100 m or 100 yd. */
  swim?: boolean;
  testID: string;
}) {
  const { t } = useTranslation();
  const steps = beside?.steps;
  const lines = useMemo(
    () => planStepLines(steps ?? [], t as unknown as TFunction, isMetric, swim),
    [steps, t, isMetric, swim]
  );
  if (!beside || beside.rows.length === 0) return null;
  return (
    <View testID={testID} style={styles.table}>
      <View style={styles.row}>
        <View style={styles.label} />
        {beside.showPlanned ? (
          <Txt role="caption" tone="secondary" style={styles.cell} numberOfLines={1}>
            {t('weekPlan.planned')}
          </Txt>
        ) : null}
        <Txt role="caption" tone="secondary" style={styles.cell} numberOfLines={1}>
          {t('weekPlan.done')}
        </Txt>
      </View>
      {beside.rows.map((row, index) => (
        <View
          key={`${row.kind}-${row.category ?? ''}-${row.exerciseName ?? ''}-${index}`}
          style={styles.row}
        >
          <Txt role="caption" tone="secondary" style={styles.label} numberOfLines={1}>
            {rowLabel(row, t)}
          </Txt>
          {beside.showPlanned ? (
            <Txt role="body" style={styles.cell} numberOfLines={1}>
              {besideFigureText(row.planned, isMetric)}
            </Txt>
          ) : null}
          <Txt role="body" style={styles.cell} numberOfLines={1}>
            {besideFigureText(row.done, isMetric)}
          </Txt>
        </View>
      ))}
      {lines.map((line) => (
        <View key={`step-${line.key}`} testID={`${testID}-step-${line.key}`} style={styles.row}>
          <Txt role="caption" tone="secondary" style={styles.label} numberOfLines={1}>
            {line.title}
          </Txt>
          {beside.showPlanned ? (
            <Txt role="body" style={styles.cell} numberOfLines={1}>
              {line.planned}
            </Txt>
          ) : null}
          <Txt role="body" style={styles.cell} numberOfLines={1}>
            {line.done}
          </Txt>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  table: { gap: spacing.xs },
  row: { flexDirection: 'row', gap: spacing.sm },
  label: { flex: 2 },
  cell: { flex: 3 },
});
