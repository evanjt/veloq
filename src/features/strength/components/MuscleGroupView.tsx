import React, { useState, useCallback, useMemo } from 'react';
import { View, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { Text } from 'react-native-paper';
import type { ExtendedBodyPart } from 'react-native-body-highlighter';
import { useTranslation } from 'react-i18next';
import type { ActivityRecord, FfiExerciseSet } from 'veloqrs';

import { useMetricSystem } from '@/shared/app';
import { formatDuration } from '@/shared/format/format';
import {
  bodyDiagram,
  iconSize,
  layers,
  layout,
  spacing,
  themedStyles,
  type Palette,
  typography,
  sizes,
} from '@/theme';

import { useExerciseSets, useMuscleGroups } from '../hooks/useExerciseSets';
import {
  STRENGTH_HERO_SCALE,
  STRENGTH_HERO_TITLE_ROW,
  strengthHeroLayout,
} from '../lib/strengthHeroLayout';
import { useMuscleDetail } from '../hooks/useMuscleDetail';
import { formatWeightRounded } from '@/shared/format/weight';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { BodyPairWithLoupe } from './BodyPairWithLoupe';
import { IconButton, Stack as UiStack, Txt, textTone, useHeroHeaderBottom } from '@/shared/ui';
import { ChartKey } from '@/shared/charts';
import { Icon } from '@/shared/ui/Icon';
import { RowDivider } from '@/shared/ui/RowGroup';
import { ErrorState } from '@/shared/ui/ErrorState';
import { NAME_LINES, NameText } from '@/shared/ui/NameText';
import { useLargeText } from '@/shared/ui/useLargeText';

interface MuscleGroupViewProps {
  activityId: string;
  activity: ActivityRecord;
  hasExercises: boolean;
  isDark: boolean;
  athleteSex?: string | undefined;
  exerciseSets?: FfiExerciseSet[];
}

// A primary muscle is drawn at the top sequential step and an assisting one at the
// middle step, the same scale the strength body diagram shades volume on.
function muscleRoleColours(isDark: boolean) {
  const steps = bodyDiagram[isDark ? 'dark' : 'light'].steps;
  const primary = steps[4];
  const secondary = steps[2];
  return { primary, secondary, body: [secondary, primary] as const };
}

export function MuscleGroupView({
  activityId,
  activity,
  hasExercises,
  isDark,
  athleteSex,
  exerciseSets,
}: MuscleGroupViewProps) {
  const { t } = useTranslation();
  const styles = themedStyles(makeStyles, isDark);
  const roleColours = muscleRoleColours(isDark);
  const headerBottom = useHeroHeaderBottom();
  const largeText = useLargeText();
  const isMetric = useMetricSystem();
  const { height: windowHeight } = useWindowDimensions();
  const heroLayout = strengthHeroLayout({
    windowHeight,
    headerBottom,
    scale: STRENGTH_HERO_SCALE,
  });
  const openSheet = useSheetOpener();
  const { session } = useExerciseSets(activityId, activity.sportType ?? '');
  const {
    data: muscleGroups,
    error: muscleGroupsError,
    refetch: refetchMuscleGroups,
  } = useMuscleGroups(activityId, hasExercises);
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);
  const [infoHeight, setInfoHeight] = useState(0);
  const muscleDetail = useMuscleDetail(activityId, selectedMuscle);

  const handleMuscleTap = useCallback(
    (slug: string) => {
      if ((exerciseSets ?? []).length > 0) {
        setSelectedMuscle((prev) => (prev === slug ? null : slug));
      }
    },
    [exerciseSets]
  );

  // During loupe scrub, always set (no toggle) to avoid flickering
  const handleMuscleScrub = useCallback((slug: string) => {
    setSelectedMuscle(slug);
  }, []);

  const bodyData: ExtendedBodyPart[] = useMemo(
    () =>
      (muscleGroups ?? []).map((g) => ({
        slug: g.slug as NonNullable<ExtendedBodyPart['slug']>,
        intensity: g.intensity,
      })),
    [muscleGroups]
  );

  const tappableSlugs = useMemo(
    () => new Set((muscleGroups ?? []).map((g) => g.slug)),
    [muscleGroups]
  );

  const titleStats = [
    formatDuration(activity.movingTime),
    session.activeSetCount > 0
      ? t('activity.muscle.setCount', { count: session.activeSetCount })
      : null,
    session.totalVolumeKg > 0 ? formatWeightRounded(session.totalVolumeKg, isMetric) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');

  const gender = athleteSex === 'F' ? 'female' : 'male';
  const openSourceInfo = () => {
    void openSheet('sheets/exercise-source-info', {
      hasSex: athleteSex === 'M' || athleteSex === 'F',
      bodyType: t(athleteSex === 'F' ? 'strength.female' : 'strength.male'),
    });
  };
  const hasInteractiveData = (exerciseSets ?? []).length > 0 && tappableSlugs.size > 0;

  return (
    <View style={styles.hero}>
      {/* Body diagrams with unified loupe + center column */}
      <View
        testID="muscle-hero-body"
        style={[
          styles.bodyContainer,
          {
            paddingTop: heroLayout.topPadding,
            // The title row grows with the text size, so the figures clear it at any size.
            paddingBottom: Math.max(STRENGTH_HERO_TITLE_ROW, infoHeight),
          },
        ]}
      >
        <BodyPairWithLoupe
          data={bodyData}
          selectedSlug={selectedMuscle}
          gender={gender}
          maxScale={STRENGTH_HERO_SCALE}
          colors={roleColours.body}
          onMuscleTap={hasInteractiveData ? handleMuscleTap : undefined}
          onMuscleScrub={hasInteractiveData ? handleMuscleScrub : undefined}
          tappableSlugs={tappableSlugs}
          accessibilityLabel={t('strength.muscleGroupVolume')}
          accessibilityValueText={
            muscleDetail
              ? `${muscleDetail.name}, ${t('activity.muscle.setCount', { count: muscleDetail.totalSets })}, ${t('activity.muscle.repsCount', { count: muscleDetail.totalReps })}`
              : undefined
          }
          centerWidth={CENTER_COLUMN_WIDTH}
          centerContent={
            <View style={styles.centerColumn}>
              <UiStack row gap="xs">
                <ChartKey
                  isDark={isDark}
                  entries={[
                    {
                      kind: 'dot',
                      color: roleColours.primary,
                      label: t('activityDetail.primary'),
                    },
                    {
                      kind: 'dot',
                      color: roleColours.secondary,
                      label: t('activityDetail.secondary'),
                    },
                  ]}
                />
                <IconButton
                  testID="muscle-data-info"
                  accessibilityLabel={t('strength.muscleDataInfo')}
                  onPress={openSourceInfo}
                >
                  <Icon
                    name="information-outline"
                    size={iconSize.md}
                    color={textTone('secondary', isDark)}
                  />
                </IconButton>
              </UiStack>

              {muscleGroupsError ? (
                <ErrorState
                  variant="inline"
                  error={muscleGroupsError}
                  onRetry={() => void refetchMuscleGroups()}
                  testID="muscle-groups-failure"
                />
              ) : null}

              {muscleDetail ? (
                <>
                  <RowDivider inset="none" space="xs" />
                  <UiStack row gap="xs">
                    <View
                      style={[
                        styles.detailDot,
                        {
                          backgroundColor:
                            muscleDetail.primaryExercises > 0
                              ? roleColours.primary
                              : roleColours.secondary,
                        },
                      ]}
                    />
                    <Txt role="bodyCompactBold">{muscleDetail.name}</Txt>
                    <IconButton
                      accessibilityLabel={t('common.close', 'Close')}
                      onPress={() => setSelectedMuscle(null)}
                    >
                      <Icon name="close" size={iconSize.xs} color={textTone('secondary', isDark)} />
                    </IconButton>
                  </UiStack>
                  <Txt role="caption" tone="secondary">
                    {t('activity.muscle.setCount', {
                      count: muscleDetail.totalSets,
                    })}{' '}
                    ·{' '}
                    {t('activity.muscle.repsCount', {
                      count: muscleDetail.totalReps,
                    })}
                  </Txt>
                  {muscleDetail.volumeKg > 0 && (
                    <Txt role="caption" tone="secondary">
                      {formatWeightRounded(muscleDetail.volumeKg, isMetric)}
                    </Txt>
                  )}
                  <ScrollView
                    style={styles.detailExList}
                    showsVerticalScrollIndicator={muscleDetail.exercises.length > 3}
                    nestedScrollEnabled
                  >
                    {muscleDetail.exercises.map((ex, idx) => (
                      <View key={`${ex.name}-${idx}`} style={styles.detailExItem}>
                        <View style={styles.detailExNameRow}>
                          <View
                            style={[
                              styles.detailExDot,
                              {
                                backgroundColor:
                                  ex.role === 'primary'
                                    ? roleColours.primary
                                    : roleColours.secondary,
                              },
                            ]}
                          />
                          <NameText style={styles.detailExName}>{ex.name}</NameText>
                        </View>
                        <Text style={styles.detailExSub}>
                          {t('activity.muscle.setCount', { count: ex.sets })} ·{' '}
                          {t('activity.muscle.repsCount', { count: ex.reps })}
                        </Text>
                      </View>
                    ))}
                  </ScrollView>
                </>
              ) : null}
            </View>
          }
        />
      </View>

      {/* Title row under the figures */}
      <View
        testID="muscle-hero-info"
        style={[styles.infoOverlay, largeText && styles.infoOverlayStacked]}
        pointerEvents="none"
        onLayout={(event) => setInfoHeight(event.nativeEvent.layout.height)}
      >
        <NameText
          accessibilityRole="header"
          numberOfLines={largeText ? NAME_LINES : 1}
          style={[styles.activityName, styles.titleName]}
        >
          {activity.name}
        </NameText>
        <Text
          accessibilityLabel={`${t('activity.duration')}: ${formatDuration(activity.movingTime)}`}
          style={styles.titleStat}
        >
          {titleStats}
        </Text>
      </View>
    </View>
  );
}

/** The legend between the two figures. */
const CENTER_COLUMN_WIDTH = 120;

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    hero: {
      position: 'relative',
      backgroundColor: palette.surfaceRaised,
    },
    bodyContainer: {
      paddingHorizontal: spacing.sm,
    },
    centerColumn: {
      width: CENTER_COLUMN_WIDTH,
      alignItems: 'flex-start',
      justifyContent: 'flex-start',
      gap: spacing.xs,
      paddingHorizontal: spacing.xs,
      paddingTop: spacing.xl,
    },
    detailDot: {
      width: sizes.dot,
      height: sizes.dot,
      borderRadius: layout.borderRadiusFull,
    },
    detailExList: {
      maxHeight: 120,
      width: '100%',
    },
    detailExItem: {
      marginBottom: spacing.xs,
      width: '100%',
    },
    detailExNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      width: '100%',
    },
    detailExDot: {
      width: sizes.dotSm,
      height: sizes.dotSm,
      borderRadius: layout.borderRadiusFull,
      flexShrink: 0,
    },
    detailExName: {
      ...typography.badge,
      color: palette.textPrimary,
      flexShrink: 1,
    },
    detailExSub: {
      ...typography.caption,
      color: palette.textSecondary,
      paddingLeft: spacing.sm,
    },
    infoOverlay: {
      position: 'absolute',
      left: spacing.md,
      right: spacing.md,
      bottom: 0,
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: spacing.sm,
      zIndex: layers.raised,
    },
    // Past the dense cap the stats sit under the name, which keeps the full width.
    infoOverlayStacked: {
      flexDirection: 'column',
      alignItems: 'flex-start',
    },
    activityName: {
      ...typography.statsValue,
      color: palette.textPrimary,
    },
    titleName: {
      flexShrink: 1,
    },
    titleStat: {
      ...typography.bodyCompactBold,
      color: palette.textSecondary,
      flexShrink: 0,
    },
  });
