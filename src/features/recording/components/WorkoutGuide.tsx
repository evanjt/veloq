import React, { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { Divider, IconButton, WorkoutStepBar } from '@/shared/ui';
import { formatDistance, formatDuration } from '@/shared/format/format';
import { iconSize, spacing, typography } from '@/theme';
import { useWorkoutView } from '@/features/recording/hooks/useWorkoutView';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import {
  formatLineDuration,
  formatTarget,
  type PlanLine,
  type StepTarget,
} from '@/features/recording/lib/planFollow';
import { Stack } from '@/shared/ui/Stack';
import { FitText } from '@/shared/ui/FitText';

interface WorkoutGuideProps {
  isMetric: boolean;
  isLocked: boolean;
  textPrimary: string;
  textSecondary: string;
  accent: string;
}

/** The tallest the strip grows, whatever the font scale. */
const STRIP_MAX_HEIGHT = 88;

function formatTargets(targets: readonly StepTarget[]): string {
  return targets.map(formatTarget).join(' · ');
}

function lineSummary(line: PlanLine, isMetric: boolean): string {
  const amount =
    line.distanceMetres != null
      ? formatDistance(line.distanceMetres, isMetric)
      : line.durationSeconds != null
        ? formatLineDuration(line.durationSeconds)
        : null;
  return [amount, formatTargets(line.targets ?? [])].filter(Boolean).join('  ');
}

/**
 * The planned workout a ride or run follows, as a strip above the map or
 * indoor display: the engine's step bar with the current step marked, the
 * step's remaining time or distance and its target, and Next. It reads the
 * plan and its progress from the recording store and forwards the athlete's
 * Next, so a pause freezes it with the moving clock and the step it shows is
 * the one the store moves on from. With no stored bar the row shows the
 * countdown alone.
 */
function WorkoutGuideInner({
  isMetric,
  isLocked,
  textPrimary,
  textSecondary,
  accent,
}: WorkoutGuideProps) {
  const { t } = useTranslation();
  const view = useWorkoutView();
  const next = useCallback(() => useRecordingStore.getState().advanceWorkout(), []);
  if (!view) return null;

  const { follow } = view;
  const finished = follow.finishedAt != null;
  const line = follow.lines[follow.index];
  // A step with neither time nor distance waits for the athlete, so the guide says what it waits for.
  const waits = line != null && line.durationSeconds == null && line.distanceMetres == null;
  const detail = [
    line ? formatTargets(view.targets) : '',
    waits ? t('recording.workoutPressNext', 'Press Next when you are ready') : '',
  ]
    .filter(Boolean)
    .join('  ');
  const countdown =
    view.remainingSeconds != null
      ? formatDuration(view.remainingSeconds)
      : view.remainingMetres != null
        ? formatDistance(view.remainingMetres, isMetric)
        : null;
  const countdownId = view.remainingSeconds != null ? 'workout-countdown' : 'workout-distance';

  return (
    <View testID="workout-guide" style={styles.strip}>
      <Divider />
      {finished ? (
        <Text testID="workout-complete" style={[styles.target, { color: textPrimary }]}>
          {t('recording.workoutComplete', 'Plan complete')}
        </Text>
      ) : (
        <Stack row gap="sm">
          <View style={styles.main}>
            <WorkoutStepBar
              blocks={view.bar}
              height={spacing.md + spacing.xs}
              current={follow.index}
            />
            <Stack row gap="sm" align="baseline">
              {countdown != null && (
                <Text testID={countdownId} style={[styles.amount, { color: accent }]}>
                  {countdown}
                </Text>
              )}
              <FitText
                testID="workout-current-step"
                style={[styles.target, { color: textPrimary }]}
              >
                {line ? line.text || lineSummary(line, isMetric) : ''}
              </FitText>
            </Stack>
            {detail !== '' && (
              <FitText
                testID="workout-current-target"
                style={[styles.caption, { color: textSecondary }]}
              >
                {detail}
              </FitText>
            )}
          </View>
          <IconButton
            testID="workout-next"
            accessibilityLabel={t('recording.workoutNext', 'Next step')}
            variant="secondary"
            onPress={next}
            disabled={isLocked}
          >
            <IconButton.Glyph name="skip-next" size={iconSize.md} />
          </IconButton>
        </Stack>
      )}
    </View>
  );
}

export const WorkoutGuide = React.memo(WorkoutGuideInner);

const styles = StyleSheet.create({
  strip: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    maxHeight: STRIP_MAX_HEIGHT,
    overflow: 'hidden',
  },
  main: {
    flex: 1,
  },
  caption: {
    ...typography.caption,
  },
  amount: {
    ...typography.headlineNumber,
  },
  target: {
    ...typography.bodyBold,
    flexShrink: 1,
  },
});
