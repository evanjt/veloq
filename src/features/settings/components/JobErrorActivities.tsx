import React, { useCallback, useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Stack as RouterStack } from 'expo-router';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import {
  FfiFailedKind,
  FfiJobControl,
  settings,
  type FfiFailedActivity,
  type FfiFailureCursor,
} from 'veloqrs';

import { navigateTo } from '@/shared/app/navigation';
import { Button, Row, ScreenSafeAreaView } from '@/shared/ui';
import { formatShortDate } from '@/shared/format/format';
import { layout, spacing, typography } from '@/theme';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { useJobDetail } from '../hooks/useBackgroundJobs';
import { jobErrorFromToken } from '../lib/jobErrorReasons';

/** The job that stores activities again from the files the phone kept. */
const RESTORE_JOB = 'restoreFromFiles';

/** Rows the engine returns in a page at most. */
const PAGE_SIZE = 50;

function cursorOf(row: FfiFailedActivity): FfiFailureCursor {
  return { startDateLocal: row.startDateLocal, activityId: row.activityId };
}

/**
 * The activities one job failed on for one reason, read from the engine a page
 * at a time. The route's screen: the engine supplies the page reader and the
 * retry, and the list below draws them.
 */
export function JobErrorActivities({ job, reason }: { job: string; reason: string }) {
  const { t } = useTranslation();
  const named = jobErrorFromToken(reason);
  const { detail, reread } = useJobDetail(job);
  const retry = detail?.row.controls.find(
    (entry) => entry.control === FfiJobControl.RetryFailed && entry.enabled
  );

  const read = useCallback(
    (after: FfiFailureCursor | undefined) =>
      settings.getJobFailureActivities(job, named.reason, after, PAGE_SIZE),
    [job, named.reason]
  );
  const onRetryRow = (id: string) => {
    if (runSettingCommand(() => settings.jobRetryRow(job, id))) reread();
  };
  const onRetry = () => {
    if (runSettingCommand(() => settings.jobCommand(job, FfiJobControl.RetryFailed))) reread();
  };

  return (
    <JobErrorActivityList
      title={t(named.key)}
      read={read}
      onRetry={retry ? onRetry : undefined}
      importAgain={job === RESTORE_JOB}
      onRetryRow={retry ? onRetryRow : undefined}
    />
  );
}

/**
 * The activity rows of one reason, a page at a time. `read` returns the page
 * after a cursor, or the first page when none is given. The next page is asked
 * for after the last row drawn when the list reaches its end, and a page short
 * of the page size ends the list, so the whole set is never held.
 */
export function JobErrorActivityList({
  title,
  read,
  onRetry,
  importAgain = false,
  onRetryRow,
}: {
  title: string;
  read: (after: FfiFailureCursor | undefined) => FfiFailedActivity[];
  onRetry?: (() => void) | undefined;
  /** The rows name activities the library does not hold, which importing the file brings back. */
  importAgain?: boolean;
  /** Asks again for one row, offered on each activity row when given. */
  onRetryRow?: ((id: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<FfiFailedActivity[]>(() => read(undefined));
  const exhausted = useRef(rows.length < PAGE_SIZE);
  const requested = useRef<string | null>(null);

  /** The title and detail a row draws, by what the row is about. */
  const linesOf = (item: FfiFailedActivity): { title: string; detail: string } => {
    if (item.kind === FfiFailedKind.GarminRide) {
      return {
        title: t('backgroundJobs.errors.garminRide', { id: item.activityId }),
        detail: t('backgroundJobs.errors.garminRideNotStored'),
      };
    }
    const date = item.startDateLocal ? formatShortDate(item.startDateLocal) : '';
    if (importAgain) {
      return {
        title: item.name || item.sport || item.activityId,
        detail: [date, t('backgroundJobs.errors.importAgain')].filter(Boolean).join(' · '),
      };
    }
    return {
      title: item.name || item.sport || item.activityId,
      detail: [date, item.sport].filter(Boolean).join(' · '),
    };
  };

  const onEndReached = () => {
    const last = rows[rows.length - 1];
    if (exhausted.current || last === undefined) return;
    const key = `${last.startDateLocal}|${last.activityId}`;
    if (requested.current === key) return;
    requested.current = key;
    const next = read(cursorOf(last));
    exhausted.current = next.length < PAGE_SIZE;
    if (next.length > 0) setRows((held) => [...held, ...next]);
  };

  return (
    <ScreenSafeAreaView testID="job-error-screen">
      <RouterStack.Screen options={{ title }} />
      <FlatList
        testID="job-error-activities"
        data={rows}
        keyExtractor={(row) => row.activityId}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.5}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={typography.screenTitle} testID="job-error-title">
              {title}
            </Text>
            {onRetry ? (
              <Button
                testID="job-error-retry"
                label={t('backgroundJobs.errors.retryAll')}
                variant="ghost"
                size="sm"
                onPress={onRetry}
              />
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const { title: rowTitle, detail } = linesOf(item);
          const text = (
            <View style={styles.text}>
              <Text style={typography.body}>{rowTitle}</Text>
              {detail ? <Text style={typography.caption}>{detail}</Text> : null}
            </View>
          );
          // Only an activity row names an activity the library holds. A file or a
          // Garmin ride that was never stored is drawn plain, so nothing guesses one.
          if (item.kind !== FfiFailedKind.Activity) {
            return <Row testID={`job-error-activity-${item.activityId}`}>{text}</Row>;
          }
          return (
            <Row
              testID={`job-error-activity-${item.activityId}`}
              behaviour="navigate"
              accessibilityLabel={item.name || detail || item.activityId}
              onPress={() =>
                navigateTo(importAgain ? '/import-collection' : `/activity/${item.activityId}`)
              }
            >
              {text}
              {onRetryRow ? (
                <Button
                  testID={`job-error-retry-${item.activityId}`}
                  label={t('backgroundJobs.errors.retryRow')}
                  variant="ghost"
                  size="sm"
                  onPress={() => onRetryRow(item.activityId)}
                />
              ) : null}
            </Row>
          );
        }}
      />
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: spacing.md, paddingBottom: spacing.xl },
  header: { marginHorizontal: layout.screenPadding, marginBottom: spacing.md },
  text: { flex: 1 },
});
