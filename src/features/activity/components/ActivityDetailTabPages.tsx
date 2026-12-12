/** The activity card's pages that wrap one table: the exercises of a strength session and the pool lengths. */
import React from 'react';
import { StyleSheet } from 'react-native';

import { PageScrollView } from '@/shared/ui/PageScrollView';
import { ExerciseTable } from '@/features/strength';
import { spacing } from '@/theme';
import { PoolLengthsTable } from './PoolLengthsTable';

const BOTTOM_BAR_HEIGHT = 80;

type ExerciseTableProps = React.ComponentProps<typeof ExerciseTable>;

export function ActivityExercisesPage(props: ExerciseTableProps) {
  return (
    <PageScrollView style={styles.page} contentContainerStyle={styles.content}>
      <ExerciseTable {...props} />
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
  page: {
    flex: 1,
    paddingHorizontal: spacing.md,
  },
  content: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl + BOTTOM_BAR_HEIGHT,
  },
});
