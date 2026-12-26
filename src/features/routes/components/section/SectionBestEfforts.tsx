/**
 * The shown direction's best efforts under the chart: one row each with rank, date, figure and the
 * heart rate or power where recorded, the record row marked, the selected effort pinned below the
 * five when it ranks lower, and a last row that opens every effort. A row selects its effort on
 * the plot and the map.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useMetricSystem } from '@/shared/app';
import {
  formatAttemptHeadline,
  markEstimated,
  type AttemptBasis,
} from '@/features/routes/lib/attemptBasis';
import type { BestEffortRow } from '@/features/routes/lib/sectionBestEfforts';
import { formatHeartRate, formatPower, formatShortDateWithYear } from '@/shared/format/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { GoldTrophy, Row, Txt } from '@/shared/ui';
import { RowGroup } from '@/shared/ui/RowGroup';
import { iconSize, spacing } from '@/theme';

interface SectionBestEffortsProps {
  rows: readonly BestEffortRow[];
  /** What the figures read as, the basis the chart plots on. */
  basis: AttemptBasis;
  /** The activity the card has selected, whose row reads as chosen. */
  selectedActivityId: string | null;
  /** How many efforts the direction holds, named on the last row. */
  effortCount: number;
  onSelect: (activityId: string, lapId: string) => void;
  onOpenAll: () => void;
}

export function SectionBestEfforts({
  rows,
  basis,
  selectedActivityId,
  effortCount,
  onSelect,
  onOpenAll,
}: SectionBestEffortsProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  if (rows.length === 0) return null;

  return (
    <View testID="section-best-efforts" style={styles.block}>
      <Txt role="bodyBold">{t('sections.bestEfforts')}</Txt>
      <RowGroup>
        {rows.map(({ effort }) => {
          const figure = markEstimated(
            formatAttemptHeadline(basis, effort.timeSecs, effort.speed, isMetric, effort.paceText),
            effort.estimated,
            t
          );
          const recorded = [
            effort.avgHr != null ? formatHeartRate(effort.avgHr) : null,
            effort.avgPower != null ? formatPower(effort.avgPower) : null,
          ]
            .filter((part) => part !== null)
            .join(' · ');
          const date = formatShortDateWithYear(wallClockSecondsToLocalDate(effort.activityDate));
          return (
            <Row
              key={effort.lapId}
              testID={`section-best-effort-${effort.lapId}`}
              behaviour="select"
              selected={effort.activityId === selectedActivityId}
              accessibilityLabel={[`${effort.rank}`, date, figure, recorded]
                .filter((part) => part !== '')
                .join(', ')}
              onPress={() => onSelect(effort.activityId, effort.lapId)}
            >
              <Txt role="bodyBold" style={styles.rank}>
                {effort.rank}
              </Txt>
              <View style={styles.main}>
                <Txt>{figure}</Txt>
                <Txt role="caption" tone="secondary">
                  {recorded === '' ? date : `${date} · ${recorded}`}
                </Txt>
              </View>
              {effort.isRecord ? (
                <GoldTrophy
                  testID="section-best-effort-record"
                  size={iconSize.sm}
                  shine={effort.isRecentRecord}
                  label={t(
                    effort.isRecentRecord ? 'a11y.newPersonalRecord' : 'a11y.personalRecord'
                  )}
                />
              ) : null}
            </Row>
          );
        })}
        <Row
          testID="section-best-efforts-all"
          behaviour="navigate"
          accessibilityLabel={t('insights.sectionPrSheet.allEfforts', { n: effortCount })}
          onPress={onOpenAll}
        >
          <Txt>{t('insights.sectionPrSheet.allEfforts', { n: effortCount })}</Txt>
        </Row>
      </RowGroup>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm },
  rank: { minWidth: spacing.lg },
  main: { flex: 1 },
});
