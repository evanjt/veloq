import React, { useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useTheme, useMetricSystem } from '@/shared/app';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { formatEpochDayUtc } from '@/shared/format/format';
import { formatWeight } from '@/shared/format/weight';
import { useEngineSubscription } from '@/shared/native/useEngineSubscription';
import { queryKeys } from '@/shared/query/queryKeys';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import {
  composeAccessibilityLabel,
  Card,
  EmptyState,
  ErrorState,
  Row,
  RowGroup,
  ScreenScrollView,
  Spinner,
  Txt,
} from '@/shared/ui';
import { InsightSeriesChart } from '@/features/insights';
import { colors, darkColors, spacing } from '@/theme';

import { readExerciseDetailData } from '../hooks/useStrengthScreenData';
import { exerciseTrendSamples } from '../lib/exerciseTrend';
import { formatBestSet } from '../lib/formatting';
import { navigateTo } from '@/shared/app/navigation';

type RecordCell = { key: string; label: string; value: string; date: number };

function ExerciseDetailScreen() {
  const { category } = useLocalSearchParams<{ category: string }>();
  const exerciseCategory = Number(category);
  const readGeneration = useEngineSubscription(['activities', 'fitParsed']);
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: [...queryKeys.strength.exerciseDetail(exerciseCategory), readGeneration],
    queryFn: () => readExerciseDetailData(exerciseCategory),
    enabled: Number.isInteger(exerciseCategory) && exerciseCategory >= 0,
  });
  const sessions = useMemo(() => data?.sessions ?? [], [data]);
  const trend = useMemo(() => exerciseTrendSamples(sessions), [sessions]);
  const formatEstimate = useCallback((value: number) => formatWeight(value, isMetric), [isMetric]);
  const records = data?.records;
  const recordCells = useMemo(() => {
    const cells: RecordCell[] = [];
    if (records?.bestSet) {
      cells.push({
        key: 'best-set',
        label: t('strength.bestSet'),
        value: formatBestSet(records.bestSet.bestSet, isMetric, t),
        date: records.bestSet.date,
      });
    }
    if (records?.oneRepMax) {
      cells.push({
        key: 'one-rep-max',
        label: t('strength.estimatedOneRepMax'),
        value: formatWeight(records.oneRepMax.value, isMetric),
        date: records.oneRepMax.date,
      });
    }
    if (records?.bestVolume) {
      cells.push({
        key: 'best-volume',
        label: t('strength.bestVolume'),
        value: formatWeight(records.bestVolume.value, isMetric),
        date: records.bestVolume.date,
      });
    }
    return cells;
  }, [records, isMetric, t]);
  const trendColor = sportMarkColour('WeightTraining', isDark);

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
          {recordCells.length > 0 ? (
            <View testID="exercise-records" style={styles.records}>
              {recordCells.map((cell) => (
                <View key={cell.key} style={styles.record}>
                  <Text style={[styles.method, isDark && styles.secondaryDark]}>{cell.label}</Text>
                  <Txt role="bodySmallBold" testID={`exercise-record-${cell.key}-value`}>
                    {cell.value}
                  </Txt>
                  <Text
                    testID={`exercise-record-${cell.key}-date`}
                    style={[styles.method, isDark && styles.secondaryDark]}
                  >
                    {formatEpochDayUtc(cell.date)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          <InsightSeriesChart
            samples={trend}
            title={t('strength.estimatedOneRepMax')}
            color={trendColor}
            pointColor={trendColor}
            formatValue={formatEstimate}
            area={false}
          />
          <Text style={[styles.method, isDark && styles.secondaryDark]}>
            {t('strength.epleyMethod')}
          </Text>
          <Card
            variant="flat"
            padding="none"
            testID="exercise-sessions"
            title={t('strength.history')}
          >
            <RowGroup inset="edge">
              {[...sessions].reverse().map((session) => {
                const title = `${formatEpochDayUtc(session.date)} · ${session.activityName}`;
                const bestSet = formatBestSet(session.bestSet, isMetric, t);
                return (
                  <Row
                    key={session.activityId}
                    testID={`exercise-session-${session.activityId}`}
                    value={bestSet}
                    valueTestID={`exercise-session-${session.activityId}-best-set`}
                    behaviour="navigate"
                    onPress={() => navigateTo(`/activity/${session.activityId}`)}
                    accessibilityLabel={composeAccessibilityLabel(
                      title,
                      `${t('strength.bestSet')}: ${bestSet}`
                    )}
                  >
                    <Txt role="body" style={styles.sessionTitle}>
                      {title}
                    </Txt>
                  </Row>
                );
              })}
            </RowGroup>
          </Card>
        </>
      ) : null}
    </ScreenScrollView>
  );
}

export default withScreenBoundary(ExerciseDetailScreen, 'ExerciseDetail');

const styles = StyleSheet.create({
  content: { padding: spacing.md, gap: spacing.sm },
  method: { color: colors.textSecondary },
  secondaryDark: { color: darkColors.textSecondary },
  records: { flexDirection: 'row', gap: spacing.md },
  record: { flex: 1, gap: spacing.xs },
  sessionTitle: { flex: 1 },
});
