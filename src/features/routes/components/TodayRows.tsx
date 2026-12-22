import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { FfiPlanTarget, type FfiPlannedEvent } from 'veloqrs';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useTodayWorkout } from '@/features/home';
import { formZoneColor, formZoneLabel } from '@/features/fitness';
import type { TodayForm } from '@/types';
import { formatDuration, formatLoad, isolateNumeric } from '@/shared/format/format';
import { SportIcon } from '@/shared/activity/SportIcon';
import { WorkoutStepBar } from '@/shared/ui/WorkoutStepBar';
import { colors, darkColors, iconSize, opacity, spacing, typography, stroke } from '@/theme';
import { Dot, Row, Stack, Txt } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import { Card } from '@/shared/ui/Card';
import { RowDivider } from '@/shared/ui/RowGroup';

interface TodayRowsProps {
  /**
   * The newest form reading from the same bundle, or null when the window
   * holds no wellness row. Without one the readiness row is not drawn.
   */
  form: TodayForm | null;
  /** More rows follow on the same surface, so the last row here is closed by a hairline. */
  followed?: boolean;
  /** Nothing shares the surface, so the rows draw their own card, and none when they draw nothing. */
  surface?: boolean;
  /**
   * Sections holding a record set this week, by sport, as the engine counts
   * them. Absent draws no count row.
   */
  recentPrCounts?: Readonly<Record<string, number>> | undefined;
  /** The days those records are counted over, named on the count row. */
  recentRecordDays?: number | undefined;
}

/**
 * The day's rows at the head of the Insights list: the readiness reading, then
 * the planned workout with its section highlights. Each is one row of its own,
 * and a day with neither draws nothing.
 */
export const TodayRows = React.memo(function TodayRows({
  form: formLoads,
  followed = false,
  surface = false,
  recentPrCounts,
  recentRecordDays,
}: TodayRowsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { todayWorkout, tomorrowWorkout, todayLines = [], isLoading } = useTodayWorkout();

  const sportType = todayWorkout?.sport ?? tomorrowWorkout?.sport;
  const prCount = (sportType ? recentPrCounts?.[sportType] : undefined) ?? 0;

  if (isLoading) return null;
  if (!todayWorkout && !tomorrowWorkout && !formLoads && todayLines.length === 0) return null;

  const isTomorrow = !todayWorkout && !!tomorrowWorkout;
  const workout = todayWorkout ?? tomorrowWorkout;

  const rows = (
    <>
      {formLoads ? (
        <View style={styles.row} testID="insights-form-row">
          <ReadinessRow loads={formLoads} isTomorrow={isTomorrow} isDark={isDark} />
        </View>
      ) : null}
      {formLoads && (workout || todayLines.length > 0) ? <RowDivider inset="edge" /> : null}
      {workout ? (
        <View style={styles.row} testID="insights-workout-row">
          <WorkoutCard workout={workout} isTomorrow={isTomorrow} isDark={isDark} />
          {!isTomorrow ? (
            <Txt role="caption" tone="secondary" testID="insights-workout-owner">
              {t('weekPlan.source')}
            </Txt>
          ) : null}
          {!isTomorrow && prCount > 0 && (
            <SectionPrRow
              count={prCount}
              sport={sportType}
              days={recentRecordDays}
              isDark={isDark}
            />
          )}
        </View>
      ) : null}
      {todayLines.map((line) => (
        <View key={line.id} style={styles.row} testID={`insights-plan-line-${line.id}`}>
          <Txt role="bodyBold">
            <SportIcon
              type={line.sport}
              size={iconSize.md}
              color={isDark ? darkColors.textPrimary : colors.textPrimary}
            />{' '}
            {line.text !== '' ? line.text : (line.savedWorkoutName ?? line.sport)}
          </Txt>
          <Txt role="caption" tone="secondary">
            {t('weekPlan.own')}
          </Txt>
        </View>
      ))}
    </>
  );

  if (surface) {
    return (
      <Card variant="flat" padding="none">
        {rows}
      </Card>
    );
  }
  return (
    <>
      {rows}
      {followed ? <RowDivider inset="edge" /> : null}
    </>
  );
});

/** Readiness header: the form zone and figure for one pair of loads */
const ReadinessRow = React.memo(function ReadinessRow({
  loads,
  isTomorrow,
  isDark,
}: {
  loads: TodayForm;
  isTomorrow: boolean;
  isDark: boolean;
}) {
  const { t } = useTranslation();
  const { zone: formZone, text: formValue, asPercent } = loads;
  const formColor = formZone ? formZoneColor(formZone, isDark) : 'transparent';
  const formLabel = formZone ? formZoneLabel(formZone) : '';
  const formFigure =
    formValue !== null
      ? `${t(asPercent ? 'metrics.form' : 'activity.stats.formTSB')} ${isolateNumeric(formValue)}`
      : null;
  const reading = [formFigure, formLabel].filter(Boolean).join(' \u00B7 ');

  return (
    <Stack row>
      <Dot color={formColor} style={styles.formDot} />
      {isTomorrow ? (
        <Text style={[styles.readinessLabel, isDark && styles.textLight]}>
          {t('routeIntelligence.tomorrow', 'Tomorrow')}
        </Text>
      ) : null}
      <Txt role="captionBold">{reading}</Txt>
    </Stack>
  );
});

/** Planned workout summary card */
const WorkoutCard = React.memo(function WorkoutCard({
  workout,
  isTomorrow,
  isDark,
}: {
  workout: FfiPlannedEvent;
  isTomorrow: boolean;
  isDark: boolean;
}) {
  const { t } = useTranslation();
  const targetLabel =
    workout.target === FfiPlanTarget.Power
      ? t('routes.targetPower')
      : workout.target === FfiPlanTarget.HeartRate
        ? t('routes.targetHr')
        : workout.target === FfiPlanTarget.Pace
          ? t('routes.targetPace')
          : '';

  return (
    <View style={[styles.workoutCard, isTomorrow && styles.dimmed]}>
      <Txt role="bodyBold">
        <SportIcon
          type={workout.sport}
          size={iconSize.md}
          color={isDark ? darkColors.textPrimary : colors.textPrimary}
        />{' '}
        {workout.name}
      </Txt>
      <Text style={[styles.workoutMeta, isDark && styles.textSecondary]}>
        {formatDuration(workout.movingTime ?? Number.NaN)}
        {workout.trainingLoad != null &&
          ` \u00B7 ${t('metrics.trainingLoad')} ${formatLoad(workout.trainingLoad)}`}
        {targetLabel ? ` \u00B7 ${targetLabel}` : null}
      </Text>
      <WorkoutStepBar blocks={workout.bar} />
    </View>
  );
});

/**
 * One row counting the sport's sections with a recent record, opening the
 * Sections list narrowed to that sport and those records.
 */
const SectionPrRow = React.memo(function SectionPrRow({
  count,
  sport,
  days,
  isDark,
}: {
  count: number;
  sport: string | undefined;
  days: number | undefined;
  isDark: boolean;
}) {
  const { t } = useTranslation();
  const label = t('todayBanner.prCountInDays', {
    count,
    days: days ?? 0,
    defaultValue: '{{count}} section PRs in the last {{days}} days',
  });
  const link = new URLSearchParams({ tab: 'sections', recentRecords: '1' });
  if (sport) link.set('sectionSport', sport);

  return (
    <View style={[styles.sectionsContainer, isDark && styles.sectionsContainerDark]}>
      <Row
        behaviour="navigate"
        inset="none"
        icon="trophy-outline"
        testID="insights-section-pr-row"
        onPress={() => navigateTo(`/insights?${link.toString()}`)}
        accessibilityLabel={label}
      >
        <Text style={[styles.prSummaryText, isDark && styles.prGoldDark]}>{label}</Text>
      </Row>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  formDot: {
    marginRight: spacing.xs,
  },
  readinessLabel: {
    ...typography.label,
    color: colors.textSecondary,
    marginRight: spacing.sm,
  },
  // The zone is named in body text; the dot beside it carries the zone colour.
  textLight: {
    color: darkColors.textPrimary,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
  workoutCard: {
    marginBottom: spacing.xs,
  },
  dimmed: {
    opacity: opacity.dim,
  },
  workoutMeta: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
  sectionsContainer: {
    marginTop: spacing.sm,
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  sectionsContainerDark: {
    borderTopColor: darkColors.border,
  },
  prSummaryText: {
    flex: 1,
    ...typography.captionBold,
    color: colors.achievementText,
    fontVariant: ['tabular-nums'],
  },
  prGoldDark: {
    color: darkColors.achievementText,
  },
});
