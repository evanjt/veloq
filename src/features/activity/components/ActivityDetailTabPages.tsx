/** The activity card's pages that wrap one table: the exercises of a strength session and the pool lengths. */
import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiLiftPairing, FfiPlacesSummary, FfiWatchQuestion } from 'veloqrs';

import { Badge } from '@/shared/ui/Badge';
import { PageScrollView } from '@/shared/ui/PageScrollView';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';
import { ExerciseTable } from '@/features/strength';
import { spacing } from '@/theme';
import { PoolLengthsTable } from './PoolLengthsTable';
import { ActivityGarminUpdate } from './ActivityGarminUpdate';
import { LiftPairingControl } from './LiftPairingControl';
import { WatchQuestionRow } from './WatchQuestionRow';
import { ActivityPlacesRow } from './ActivityPlaces';

const BOTTOM_BAR_HEIGHT = 80;

type ExerciseTableProps = React.ComponentProps<typeof ExerciseTable>;

/**
 * A strength session's exercises, under the volume record it set when it set one, in the words
 * of the push it sent, so the page a record push opens says the same thing.
 */
export function ActivityExercisesPage({
  strengthRecord,
  liftPairing,
  watchQuestion,
  placesSummary,
  onPairingChanged,
  ...props
}: ExerciseTableProps & {
  strengthRecord?: string | null | undefined;
  /** The lift's pairing with a recording from elsewhere, for a lift this phone recorded. */
  liftPairing?: FfiLiftPairing | null | undefined;
  /** The sets a watch's file holds past the phone's, until the athlete answers. */
  watchQuestion?: FfiWatchQuestion | null | undefined;
  /** The "Where it is" row's line, which sits at the foot of this first tab. */
  placesSummary?: FfiPlacesSummary | null | undefined;
  onPairingChanged?: ((key: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <PageScrollView style={styles.page} contentContainerStyle={styles.content}>
      {strengthRecord ? (
        <Stack row gap="sm" wrap testID="activity-strength-record" style={styles.record}>
          <Badge tone="record" text={t('notifications.activityPr.title')} isDark={props.isDark} />
          <Txt role="bodySmall" style={styles.recordText}>
            {strengthRecord}
          </Txt>
        </Stack>
      ) : null}
      <ExerciseTable {...props} />
      {watchQuestion && props.activityId ? (
        <WatchQuestionRow activityId={props.activityId} question={watchQuestion} />
      ) : null}
      {liftPairing && onPairingChanged && props.activityId ? (
        <LiftPairingControl
          activityId={props.activityId}
          pairing={liftPairing}
          onChanged={onPairingChanged}
        />
      ) : null}
      {props.activityId ? <ActivityGarminUpdate activityId={props.activityId} /> : null}
      {props.activityId ? (
        <ActivityPlacesRow
          activityId={props.activityId}
          summary={placesSummary}
          onPairingChanged={onPairingChanged}
        />
      ) : null}
    </PageScrollView>
  );
}

export function ActivityLengthsPage({
  poolSwim,
}: {
  poolSwim: React.ComponentProps<typeof PoolLengthsTable>['poolSwim'];
}) {
  return (
    <PageScrollView style={styles.page} contentContainerStyle={styles.content}>
      <PoolLengthsTable poolSwim={poolSwim} />
    </PageScrollView>
  );
}

const styles = StyleSheet.create({
  record: {
    marginBottom: spacing.sm,
  },
  recordText: {
    flexShrink: 1,
  },
  page: {
    flex: 1,
    paddingHorizontal: spacing.md,
  },
  content: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl + BOTTOM_BAR_HEIGHT,
  },
});
