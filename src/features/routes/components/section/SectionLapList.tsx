/**
 * Laps of the activities that crossed the section more than once, every lap of
 * each, read only. Each activity's heading opens the activity. Edit enters an
 * exclusion mode where each lap offers Exclude or Include, held until Done and
 * dropped by Cancel or back. An excluded lap stays listed, muted, in both. The
 * record lap is the one the engine names, and carries the trophy.
 */

import React, { useCallback, useState } from 'react';
import { View, StyleSheet, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { formatDuration, formatPower, formatFullDate } from '@/shared/format/format';
import { Button, Card, composeAccessibilityLabel } from '@/shared/ui';
import { Row } from '@/shared/ui/Row';
import { Icon } from '@/shared/ui/Icon';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { useBackDismiss } from '@/shared/app/useBackDismiss';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  layout,
  opacity,
  spacing,
  typography,
} from '@/theme';
import type {
  SectionLap,
  SectionPerformanceRecord,
} from '@/features/routes/hooks/useSectionPerformances';
import { NameText } from '@/shared/ui/NameText';

interface SectionLapListProps {
  isDark: boolean;
  /** Off where the screen's own header already names the laps. */
  showTitle?: boolean;
  /** Every lap of each activity, the excluded ones flagged. */
  records: SectionPerformanceRecord[];
  /** The activity the list was opened for, marked among the others. */
  focusActivityId?: string | undefined;
  /** Called once the marked activity is laid out, with its view, so the screen can scroll to it. */
  onFocusLayout?: ((target: ViewInstance) => void) | undefined;
  onExcludeLap: (activityId: string, startIndex: number) => void;
  onIncludeLap: (activityId: string, startIndex: number) => void;
}

function lapKey(lap: SectionLap): string {
  return `${lap.activityId}-${lap.startIndex}`;
}

function RecordMark({ testID, isDark, label }: { testID: string; isDark: boolean; label: string }) {
  return (
    <View testID={testID} accessible accessibilityRole="image" accessibilityLabel={label}>
      <Icon
        name="trophy"
        size={iconSize.xs}
        color={isDark ? darkColors.achievement : colors.achievement}
      />
    </View>
  );
}

/** Beside a time the engine projected to a gate, so it does not read as measured. */
function EstimatedTag({ testID, isDark }: { testID: string; isDark: boolean }) {
  const { t } = useTranslation();
  return (
    <Text testID={testID} style={[styles.tag, isDark && styles.textSecondaryDark]}>
      {t('sections.estimated')}
    </Text>
  );
}

export function SectionLapList({
  isDark,
  showTitle = true,
  records,
  focusActivityId,
  onFocusLayout,
  onExcludeLap,
  onIncludeLap,
}: SectionLapListProps) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  const [editing, setEditing] = useState(false);
  // The exclusion each lap is set to while editing, by lap, applied on Done.
  const [staged, setStaged] = useState<Readonly<Record<string, boolean>>>({});

  const cancel = useCallback(() => {
    setStaged({});
    setEditing(false);
  }, []);
  useBackDismiss(editing, cancel);

  const lapped = records.filter((r) => r.laps.length > 1);
  if (lapped.length === 0) return null;

  const isExcluded = (lap: SectionLap) => staged[lapKey(lap)] ?? lap.excluded;
  const stage = (lap: SectionLap, excluded: boolean) =>
    setStaged((current) => ({ ...current, [lapKey(lap)]: excluded }));
  const done = () => {
    for (const r of lapped) {
      for (const lap of r.laps) {
        const wanted = staged[lapKey(lap)];
        if (wanted === undefined || wanted === lap.excluded) continue;
        if (wanted) onExcludeLap(lap.activityId, lap.startIndex);
        else onIncludeLap(lap.activityId, lap.startIndex);
      }
    }
    setStaged({});
    setEditing(false);
  };

  return (
    <Card variant="flat" testID="section-lap-list">
      <View style={styles.header}>
        {showTitle ? (
          <>
            <Icon
              name="repeat"
              size={iconSize.md}
              color={isDark ? darkColors.textPrimary : colors.textPrimary}
            />
            <Text accessibilityRole="header" style={[styles.title, isDark && styles.textDark]}>
              {t('sections.laps')}
            </Text>
          </>
        ) : null}
        <View style={styles.headerActions}>
          {editing ? (
            <>
              <Button
                testID="section-lap-cancel"
                label={t('common.cancel')}
                variant="ghost"
                size="sm"
                onPress={cancel}
              />
              <Button
                testID="section-lap-done"
                label={t('common.done')}
                variant="primary"
                size="sm"
                onPress={done}
              />
            </>
          ) : (
            <Button
              testID="section-lap-edit"
              label={t('sections.editLaps')}
              variant="secondary"
              size="sm"
              onPress={() => setEditing(true)}
            />
          )}
        </View>
      </View>
      {lapped.map((r) => {
        const focused = r.activityId === focusActivityId;
        const date = formatFullDate(r.activityDate);
        const heading = (
          <View style={styles.headingText}>
            <NameText style={[styles.activityName, isDark && styles.textDark]}>
              {r.activityName}
            </NameText>
            <Text style={[styles.activityDate, isDark && styles.textSecondaryDark]}>{date}</Text>
          </View>
        );
        return (
          <View
            key={r.activityId}
            testID={`section-lap-activity-${r.activityId}`}
            style={[styles.activity, focused && styles.focused]}
            onLayout={
              focused && onFocusLayout
                ? (event) => onFocusLayout(event.currentTarget as unknown as ViewInstance)
                : undefined
            }
          >
            {editing ? (
              <Row inset="none" testID={`section-lap-heading-${r.activityId}`}>
                {heading}
              </Row>
            ) : (
              <Row
                inset="none"
                testID={`section-lap-heading-${r.activityId}`}
                behaviour="navigate"
                selected={focused || undefined}
                accessibilityLabel={composeAccessibilityLabel(
                  t('sections.attemptOpen'),
                  r.activityName,
                  date
                )}
                onPress={() => openDetail({ kind: 'activity', id: r.activityId })}
              >
                {heading}
              </Row>
            )}
            {[...r.laps]
              .sort((a, b) => a.startIndex - b.startIndex)
              .map((lap, i) => {
                const excluded = isExcluded(lap);
                const id = lapKey(lap);
                return (
                  <View
                    key={lap.id}
                    style={[styles.lapRow, excluded && styles.lapRowExcluded]}
                    testID={`section-lap-row-${id}`}
                  >
                    <Text style={[styles.lapLabel, isDark && styles.textDark]}>
                      {t('sections.lap', { n: i + 1 })}
                      {lap.direction === 'reverse' ? ` · ${t('sections.reverse')}` : ''}
                    </Text>
                    {lap.isRecord ? (
                      <RecordMark
                        testID={`section-lap-record-${id}`}
                        isDark={isDark}
                        label={t('a11y.recordLap')}
                      />
                    ) : null}
                    {lap.direction === 'partial' ? (
                      <Text style={[styles.tag, isDark && styles.textSecondaryDark]}>
                        {t('sections.partialPass')}
                      </Text>
                    ) : (
                      <Text
                        testID={`section-lap-time-${id}`}
                        style={[styles.lapTime, isDark && styles.textDark]}
                        accessibilityLabel={
                          lap.estimated
                            ? t('sections.estimatedValue', { value: formatDuration(lap.time) })
                            : undefined
                        }
                      >
                        {formatDuration(lap.time)}
                      </Text>
                    )}
                    {lap.estimated && lap.direction !== 'partial' ? (
                      <EstimatedTag testID={`section-lap-estimated-${id}`} isDark={isDark} />
                    ) : null}
                    {lap.avgPower != null && Number.isFinite(lap.avgPower) && lap.avgPower > 0 ? (
                      <Text style={[styles.lapPower, isDark && styles.textSecondaryDark]}>
                        {formatPower(lap.avgPower)}
                      </Text>
                    ) : null}
                    {excluded ? (
                      <Text
                        testID={`section-lap-excluded-${id}`}
                        style={[styles.tag, isDark && styles.textSecondaryDark]}
                      >
                        {t('sections.lapExcluded')}
                      </Text>
                    ) : null}
                    {editing ? (
                      excluded ? (
                        <Button
                          testID={`section-lap-include-${id}`}
                          label={t('sections.includeLap')}
                          accessibilityLabel={t('sections.includeLapNumber', { n: i + 1 })}
                          variant="ghost"
                          size="sm"
                          onPress={() => stage(lap, false)}
                        />
                      ) : (
                        <Button
                          testID={`section-lap-exclude-${id}`}
                          label={t('sections.excludeLap')}
                          accessibilityLabel={t('sections.excludeLapNumber', { n: i + 1 })}
                          variant="ghost"
                          size="sm"
                          icon="eye-off-outline"
                          onPress={() => stage(lap, true)}
                        />
                      )
                    ) : null}
                  </View>
                );
              })}
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  headerActions: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  title: { ...typography.cardTitle, color: colors.textPrimary },
  activity: { marginTop: spacing.xs, borderRadius: layout.borderRadiusSm },
  // The activity the list was opened for, marked as a marked interval row is.
  // The tint reaches past the column by its padding, so names and times stay in line.
  focused: {
    backgroundColor: colorWithOpacity(colors.markCyan, opacity.tint2),
    marginHorizontal: -spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  headingText: { flex: 1 },
  activityName: { ...typography.bodySmall, color: colors.textPrimary },
  activityDate: { ...typography.caption, color: colors.textSecondary },
  lapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xxs,
  },
  lapRowExcluded: { opacity: opacity.dim },
  lapLabel: { ...typography.bodySmall, color: colors.textPrimary, flex: 1 },
  lapTime: { ...typography.metricValue, color: colors.textPrimary },
  lapPower: { ...typography.caption, color: colors.textSecondary },
  tag: { ...typography.caption, color: colors.textSecondary },
  textDark: { color: darkColors.textPrimary },
  textSecondaryDark: { color: darkColors.textSecondary },
});
