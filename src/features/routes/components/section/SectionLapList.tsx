/**
 * Laps of the activities that crossed the section more than once, every lap of
 * each, read only. Each activity's heading opens the activity. Edit enters an
 * exclusion mode where each lap offers Exclude or Include, held until Done and
 * dropped by Cancel or back. An excluded lap stays listed, muted, in both. The
 * record lap is the one the engine names, and carries the trophy.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { formatDuration, formatPower, formatFullDate, M_TO_FT } from '@/shared/format/format';
import { formatDecimal } from '@/shared/format';
import { useMetricSystem } from '@/shared/app';
import { useExperimental } from '@/features/settings/lib/experimental';
import {
  Button,
  Card,
  CardHeader,
  composeAccessibilityLabel,
  PressTarget,
  textStyle,
  Txt,
} from '@/shared/ui';
import { Row } from '@/shared/ui/Row';
import { Icon } from '@/shared/ui/Icon';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { rowIsMarked, rowScrollTarget, useRowPress } from '@/shared/app/rowFocus';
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
  /** Called with the view of the activity holding the lap the map's selection marks, as it changes. */
  onMarkedRow?: ((target: ViewInstance) => void) | undefined;
  onExcludeLap: (activityId: string, startIndex: number) => void;
  onIncludeLap: (activityId: string, startIndex: number) => void;
}

/** The lap's climb rate and, beside it, its vertical power when the engine gave one. */
function climbText(
  lap: SectionLap,
  isMetric: boolean,
  units: { metresPerHour: string; feetPerHour: string; wattsPerKg: string }
): string {
  const vam = lap.vamMPerH ?? 0;
  const rate = isMetric
    ? `${formatDecimal(vam, 0)} ${units.metresPerHour}`
    : `${formatDecimal(vam * M_TO_FT, 0)} ${units.feetPerHour}`;
  return lap.verticalWPerKg != null && Number.isFinite(lap.verticalWPerKg)
    ? `${rate} · ${formatDecimal(lap.verticalWPerKg, 2)} ${units.wattsPerKg}`
    : rate;
}

function lapKey(lap: SectionLap): string {
  return `${lap.activityId}-${lap.startIndex}`;
}

/** An activity that rode the section more than once, the only kind the list shows. */
export function isLapped(record: SectionPerformanceRecord): boolean {
  return record.laps.length > 1;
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
function EstimatedTag({ testID }: { testID: string }) {
  const { t } = useTranslation();
  return (
    <Txt role="caption" tone="secondary" testID={testID}>
      {t('sections.estimated')}
    </Txt>
  );
}

export function SectionLapList({
  isDark,
  showTitle = true,
  records,
  focusActivityId,
  onFocusLayout,
  onMarkedRow,
  onExcludeLap,
  onIncludeLap,
}: SectionLapListProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const showClimb = useExperimental('climbingBests');
  const openDetail = useOpenDetail();
  const { selection, press } = useRowPress();
  const [editing, setEditing] = useState(false);
  // The exclusion each lap is set to while editing, by lap, applied on Done.
  const [staged, setStaged] = useState<Readonly<Record<string, boolean>>>({});

  const cancel = useCallback(() => {
    setStaged({});
    setEditing(false);
  }, []);
  useBackDismiss(editing, cancel);

  const lapped = useMemo(() => records.filter(isLapped), [records]);
  const markedActivity = useMemo(() => {
    const rows = lapped.flatMap((r) =>
      r.laps.map((lap) => ({
        key: r.activityId,
        subject: {
          kind: 'effort',
          id: lap.activityId,
          range: { start: lap.startIndex, end: lap.endIndex },
        } as const,
      }))
    );
    return rowScrollTarget(selection, rows);
  }, [selection, lapped]);
  const activityViews = useRef<Record<string, ViewInstance | null>>({});
  useEffect(() => {
    const view = markedActivity === null ? null : activityViews.current[markedActivity];
    if (view) onMarkedRow?.(view);
  }, [markedActivity, onMarkedRow]);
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

  const actions = (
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
  );

  return (
    <Card variant="flat" testID="section-lap-list">
      {showTitle ? (
        <CardHeader
          testID="section-lap-header"
          title={t('sections.laps')}
          leading={
            <Icon
              name="repeat"
              size={iconSize.md}
              color={isDark ? darkColors.textPrimary : colors.textPrimary}
            />
          }
          accessory={actions}
        />
      ) : (
        <View style={styles.header}>{actions}</View>
      )}
      {lapped.map((r) => {
        const focused = r.activityId === focusActivityId;
        const date = formatFullDate(r.activityDate);
        const heading = (
          <View style={styles.headingText}>
            <NameText style={textStyle('bodySmall', 'primary', isDark)}>{r.activityName}</NameText>
            <Txt role="caption" tone="secondary">
              {date}
            </Txt>
          </View>
        );
        return (
          <View
            key={r.activityId}
            ref={(view) => {
              activityViews.current[r.activityId] = view as unknown as ViewInstance | null;
            }}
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
                const subject = {
                  kind: 'effort',
                  id: lap.activityId,
                  range: { start: lap.startIndex, end: lap.endIndex },
                } as const;
                const marked = !editing && rowIsMarked(selection, subject);
                const lapContent = (
                  <>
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
                      <Txt role="caption" tone="secondary">
                        {t('sections.partialPass')}
                      </Txt>
                    ) : (
                      <Txt
                        role="metricValue"
                        testID={`section-lap-time-${id}`}
                        accessibilityLabel={
                          lap.estimated
                            ? t('sections.estimatedValue', { value: formatDuration(lap.time) })
                            : undefined
                        }
                      >
                        {formatDuration(lap.time)}
                      </Txt>
                    )}
                    {lap.estimated && lap.direction !== 'partial' ? (
                      <EstimatedTag testID={`section-lap-estimated-${id}`} />
                    ) : null}
                    {lap.avgPower != null && Number.isFinite(lap.avgPower) && lap.avgPower > 0 ? (
                      <Txt role="caption" tone="secondary">
                        {formatPower(lap.avgPower)}
                      </Txt>
                    ) : null}
                    {showClimb && lap.vamMPerH != null && Number.isFinite(lap.vamMPerH) ? (
                      <Txt role="caption" tone="secondary" testID={`section-lap-climb-${id}`}>
                        {climbText(lap, isMetric, {
                          metresPerHour: t('units.metresPerHour'),
                          feetPerHour: t('units.feetPerHour'),
                          wattsPerKg: t('units.wattsPerKg'),
                        })}
                      </Txt>
                    ) : null}
                    {excluded ? (
                      <Txt role="caption" tone="secondary" testID={`section-lap-excluded-${id}`}>
                        {t('sections.lapExcluded')}
                      </Txt>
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
                  </>
                );
                const rowStyle = [
                  styles.lapRow,
                  excluded && styles.lapRowExcluded,
                  marked && styles.focused,
                ];
                // A lap shows its line on the map first, and opens its activity once it is marked.
                return editing ? (
                  <View key={lap.id} style={rowStyle} testID={`section-lap-row-${id}`}>
                    {lapContent}
                  </View>
                ) : (
                  // press-area: a table row
                  <PressTarget
                    key={lap.id}
                    style={rowStyle}
                    testID={`section-lap-row-${id}`}
                    accessibilityRole="button"
                    accessibilityLabel={composeAccessibilityLabel(
                      t('sections.lap', { n: i + 1 }),
                      lap.direction === 'reverse' && t('sections.reverse'),
                      lap.direction === 'partial'
                        ? t('sections.partialPass')
                        : lap.estimated
                          ? t('sections.estimatedValue', { value: formatDuration(lap.time) })
                          : formatDuration(lap.time),
                      lap.isRecord && t('a11y.recordLap'),
                      excluded && t('sections.lapExcluded')
                    )}
                    accessibilityState={{ selected: marked }}
                    onPress={() =>
                      press(subject, () => openDetail({ kind: 'activity', id: lap.activityId }))
                    }
                  >
                    {lapContent}
                  </PressTarget>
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
  activity: { marginTop: spacing.xs, borderRadius: layout.borderRadiusSm },
  // The activity the list was opened for, marked as a marked interval row is.
  // The tint reaches past the column by its padding, so names and times stay in line.
  focused: {
    backgroundColor: colorWithOpacity(colors.markCyan, opacity.tint2),
    marginHorizontal: -spacing.xs,
    paddingHorizontal: spacing.xs,
  },
  headingText: { flex: 1 },
  lapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xxs,
  },
  lapRowExcluded: { opacity: opacity.dim },
  lapLabel: { ...typography.bodySmall, color: colors.textPrimary, flex: 1 },
  textDark: { color: darkColors.textPrimary },
});
