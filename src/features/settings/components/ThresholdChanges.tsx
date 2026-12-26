import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { EmptyState, Row, RowGroup, SectionTitle } from '@/shared/ui';
import { formatEpochDayUtcWithYear } from '@/shared/format/format';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { RangeCoverage } from 'veloqrs';
import { useThresholdHistory } from '../hooks/useThresholdHistory';
import { changeGroups, type ChangeRow } from '../lib/thresholdChanges';
import { sportTitle } from '../lib/thresholdEditor';
import { settingsStyles } from './settingsStyles';
import { SettingsCard } from './SettingsCard';

function ChangeLine({ row }: { row: ChangeRow }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };
  const day = formatEpochDayUtcWithYear(row.date);
  const was = row.before === null ? null : t('thresholds.changes.was', { value: row.before });
  const text = (
    <View style={styles.rowText}>
      <Text style={styles.rowLabel}>{row.label}</Text>
      <Text style={[styles.caption, note]}>{[day, was].filter(Boolean).join(' · ')}</Text>
    </View>
  );
  const activityId = row.activityId;
  const testID = `threshold-change-${row.key}`;
  if (activityId === null) {
    return (
      <Row testID={testID} value={row.after}>
        {text}
      </Row>
    );
  }
  return (
    <Row
      testID={testID}
      value={row.after}
      behaviour="navigate"
      accessibilityLabel={[row.label, row.after, day, was].filter(Boolean).join(', ')}
      onPress={() => navigateTo({ pathname: '/activity/[id]', params: { id: activityId } })}
    >
      {text}
    </Row>
  );
}

/**
 * Every dated change of the athlete's FTP, threshold and maximum heart rate and
 * threshold pace, grouped by sport and newest first. A change opens the
 * activity that first carried it. The read is the engine's own and answers off
 * the JS thread.
 */
export function ThresholdChanges() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { data, failed } = useThresholdHistory();
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };

  if (failed) {
    return (
      <Text style={[styles.note, note]} testID="threshold-changes-failed">
        {t('thresholds.changes.loadFailed')}
      </Text>
    );
  }
  if (!data) return null;

  const groups = changeGroups(t, data, isMetric);
  return (
    <View testID="threshold-changes">
      {data.activityCoverage === RangeCoverage.NotFetched ? (
        <Text style={[styles.note, note]} testID="threshold-changes-incomplete">
          {data.completeFrom
            ? t('thresholds.changes.incompleteFrom', {
                day: formatEpochDayUtcWithYear(Date.parse(`${data.completeFrom}T00:00:00Z`) / 1000),
              })
            : t('thresholds.changes.incomplete')}
        </Text>
      ) : null}
      {groups.length === 0 ? (
        <EmptyState
          variant="screen"
          icon="history"
          testID="threshold-changes-empty"
          title={t('thresholds.changes.empty')}
          description={t('thresholds.changes.emptyDescription')}
        />
      ) : (
        groups.map((group) => (
          <React.Fragment key={group.sport}>
            <SectionTitle
              level="group"
              testID={`threshold-changes-group-${group.sport}`}
              style={settingsStyles.groupLabel}
            >
              {sportTitle(t, group.sport)}
            </SectionTitle>
            <SettingsCard>
              <RowGroup inset="none">
                {group.rows.map((row) => (
                  <ChangeLine key={row.key} row={row} />
                ))}
              </RowGroup>
            </SettingsCard>
          </React.Fragment>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rowText: { flex: 1, gap: spacing.xs },
  rowLabel: typography.bodySmallBold,
  caption: typography.caption,
  note: {
    ...typography.bodySmall,
    marginHorizontal: layout.screenPadding,
    marginVertical: spacing.sm,
  },
});
