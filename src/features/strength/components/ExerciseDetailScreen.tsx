import React, { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useTheme, useMetricSystem } from '@/shared/app';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { formatEpochDayUtc } from '@/shared/format/format';
import { formatWeight } from '@/shared/format/weight';
import { useEngineOpenCount } from '@/shared/native/useEngineReady';
import { queryKeys } from '@/shared/query/queryKeys';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import {
  composeAccessibilityLabel,
  EmptyState,
  ErrorState,
  InfoButton,
  Row,
  RowGroup,
  ScreenScrollView,
  SectionTitle,
  Spinner,
  StatTile,
  Txt,
  useTextScaleColumns,
} from '@/shared/ui';
import { InsightSeriesChart } from '@/shared/charts';
import { spacing } from '@/theme';

import { readExerciseDetailData } from '../hooks/useStrengthScreenData';
import {
  exerciseTrendSamples,
  oneRepMaxChangeNote,
  recordCells,
  sessionRowTitle,
  type RecordKey,
} from '../lib/exerciseTrend';
import { formatBestSet } from '../lib/formatting';
import { navigateTo } from '@/shared/app/navigation';

type RecordView = { key: RecordKey; label: string; value: string; date: number };

function ExerciseDetailScreen() {
  const { category, name } = useLocalSearchParams<{ category: string; name?: string }>();
  const exerciseCategory = Number(category);
  const exerciseName = name === undefined ? undefined : Number(name);
  // A read taken before the engine opens answers empty, and opening announces nothing, so the
  // open is what makes the read repeat. An announcement stays out of the key: it marks this read
  // through useClosedScreenInvalidation, which refetches with the rows still drawn.
  const engineOpened = useEngineOpenCount();
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: [
      ...queryKeys.strength.exerciseDetail(exerciseCategory, exerciseName),
      engineOpened,
    ],
    queryFn: () => readExerciseDetailData(exerciseCategory, exerciseName),
    enabled:
      Number.isInteger(exerciseCategory) &&
      exerciseCategory >= 0 &&
      (exerciseName === undefined || (Number.isInteger(exerciseName) && exerciseName >= 0)),
  });
  const sessions = useMemo(() => data?.sessions ?? [], [data]);
  const trend = useMemo(() => exerciseTrendSamples(sessions), [sessions]);
  const formatEstimate = useCallback((value: number) => formatWeight(value, isMetric), [isMetric]);
  const changeNote = useMemo(() => {
    const change = data?.oneRepMaxChange;
    if (!change) return undefined;
    return t('strength.oneRepMaxChange', oneRepMaxChangeNote(change, isMetric));
  }, [data, isMetric, t]);
  const records = data?.records;
  const latestEstimate = trend.at(-1)?.value;
  const recordViews = useMemo<RecordView[]>(() => {
    if (!records) return [];
    const texts: Record<RecordKey, { label: string; value: string } | undefined> = {
      'best-set': records.bestSet && {
        label: t('strength.bestSet'),
        value: formatBestSet(records.bestSet.bestSet, isMetric, t),
      },
      'one-rep-max': records.oneRepMax && {
        label: t('strength.estimatedOneRepMax'),
        value: formatWeight(records.oneRepMax.value, isMetric),
      },
      'best-volume': records.bestVolume && {
        label: t('strength.bestVolume'),
        value: formatWeight(records.bestVolume.value, isMetric),
      },
    };
    return recordCells(records, latestEstimate).flatMap((cell) => {
      const text = texts[cell.key];
      return text ? [{ ...cell, ...text }] : [];
    });
  }, [records, latestEstimate, isMetric, t]);
  const newestFirst = useMemo(() => [...sessions].reverse(), [sessions]);
  const trendColor = sportMarkColour('WeightTraining', isDark);
  const recordColumns = useTextScaleColumns(3);
  const recordShare = recordColumns >= 3 ? '30%' : recordColumns === 2 ? '45%' : '100%';

  return (
    <ScreenScrollView contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: data?.exerciseName || t('strength.history') }} />
      {isLoading ? <Spinner label={t('common.loading')} /> : null}
      {isError ? (
        <ErrorState
          error={error}
          fallbackKey="strength.exerciseActivitiesFailed"
          onRetry={() => void refetch()}
          testID="exercise-detail-failure"
        />
      ) : null}
      {!isLoading && !isError && sessions.length === 0 ? (
        <EmptyState
          variant="compact"
          icon="dumbbell"
          title={t('strength.exerciseActivitiesEmpty')}
        />
      ) : null}
      {sessions.length > 0 ? (
        <>
          {recordViews.length > 0 ? (
            <View testID="exercise-records" style={styles.records}>
              {recordViews.map((cell) => (
                <View key={cell.key} style={[styles.record, { flexBasis: recordShare }]}>
                  <StatTile
                    size="sm"
                    label={cell.label}
                    value={cell.value}
                    caption={formatEpochDayUtc(cell.date)}
                    testID={`exercise-record-${cell.key}`}
                    captionTestID={`exercise-record-${cell.key}-date`}
                  />
                </View>
              ))}
            </View>
          ) : null}
          <InsightSeriesChart
            samples={trend}
            title={t('strength.estimatedOneRepMax')}
            titleAccessory={
              <InfoButton
                testID="exercise-one-rep-max-info"
                title={t('strength.estimatedOneRepMax')}
                message={t('strength.epleyMethod')}
              />
            }
            color={trendColor}
            pointColor={trendColor}
            formatValue={formatEstimate}
            changeNote={changeNote}
            area={false}
          />
          <View testID="exercise-sessions">
            <SectionTitle level="group">{t('strength.history')}</SectionTitle>
            <RowGroup inset="edge">
              {newestFirst.map((session, i) => {
                const bestSet = formatBestSet(session.bestSet, isMetric, t);
                const fullTitle = `${formatEpochDayUtc(session.date)} · ${session.activityName}`;
                return (
                  <Row
                    key={session.activityId}
                    testID={`exercise-session-${session.activityId}`}
                    value={bestSet}
                    valueTestID={`exercise-session-${session.activityId}-best-set`}
                    behaviour="navigate"
                    onPress={() => navigateTo(`/activity/${session.activityId}`)}
                    accessibilityLabel={composeAccessibilityLabel(
                      fullTitle,
                      `${t('strength.bestSet')}: ${bestSet}`
                    )}
                  >
                    <Txt role="body" style={styles.sessionTitle}>
                      {sessionRowTitle(session, i > 0 ? newestFirst[i - 1] : undefined)}
                    </Txt>
                  </Row>
                );
              })}
            </RowGroup>
          </View>
        </>
      ) : null}
    </ScreenScrollView>
  );
}

export default withScreenBoundary(ExerciseDetailScreen, 'ExerciseDetail');

const styles = StyleSheet.create({
  content: { padding: spacing.md, gap: spacing.sm },
  records: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  record: { flexGrow: 1 },
  sessionTitle: { flex: 1 },
});
