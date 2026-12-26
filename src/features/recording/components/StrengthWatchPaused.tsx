import { useEffect } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { FfiWeightUnit, type FfiLiveStrengthSession } from 'veloqrs';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { formatDuration } from '@/shared/format/format';
import { Button } from '@/shared/ui/Button';
import { colors, darkColors, spacing, typography } from '@/theme';

/** How often the engine is asked again, so its offer to finish appears once the watch is quiet. */
const REREAD_MS = 30_000;

/**
 * A lift the watch's timer holds paused. The engine says it is paused and whether the watch has
 * been quiet long enough to offer finishing; this draws that answer. Finishing goes on to the
 * review, which ends the lift at the pause, and resuming hands the lift back to the phone.
 */
export function StrengthWatchPaused({
  session,
  offered,
  onFinish,
  onResume,
  onReread,
}: {
  session: FfiLiveStrengthSession;
  offered: boolean;
  onFinish: () => void;
  onResume: () => void;
  onReread: () => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;

  useEffect(() => {
    if (offered) return undefined;
    const timer = setInterval(onReread, REREAD_MS);
    return () => clearInterval(timer);
  }, [offered, onReread]);

  const pound = session.weightUnit === FfiWeightUnit.Pound;
  const elapsed = formatDuration(
    Math.max(0, (session.watchPausedAt ?? 0) - (session.startedAt ?? session.watchPausedAt ?? 0))
  );
  return (
    <View style={styles.container}>
      <View style={styles.banner}>
        <Text style={[styles.title, { color: palette.textPrimary }]}>
          {t('strength.recorder.pausedOnWatch')}
        </Text>
        <Text
          testID="strength-paused-time"
          style={[styles.caption, { color: palette.textSecondary }]}
        >
          {elapsed}
        </Text>
        {offered ? (
          <Text style={[styles.caption, { color: palette.textSecondary }]}>
            {t('strength.recorder.pausedOnWatchOffer')}
          </Text>
        ) : null}
      </View>
      <ScrollView style={styles.sets} contentContainerStyle={styles.setsBody}>
        {session.exercises.map((exercise, e) => (
          <View key={e}>
            <Text style={[styles.exercise, { color: palette.textPrimary }]}>
              {exercise.displayName}
            </Text>
            {exercise.sets.map((set, i) => (
              <Text
                key={i}
                testID={`strength-paused-set-${e}-${i}`}
                style={[
                  styles.caption,
                  { color: set.done ? palette.textPrimary : palette.textSecondary },
                ]}
              >
                {t('strength.focus.repsAt', {
                  reps: set.reps ?? '–',
                  weight:
                    set.displayWeight == null
                      ? '–'
                      : t(pound ? 'strength.recorder.weightLb' : 'strength.recorder.weightKg', {
                          value: set.displayWeight,
                        }),
                })}
              </Text>
            ))}
          </View>
        ))}
      </ScrollView>
      <Button
        testID="strength-paused-finish"
        label={t('strength.recorder.finishPaused')}
        onPress={onFinish}
      />
      <Button
        testID="strength-paused-resume"
        label={t('strength.recorder.resumePaused')}
        variant="secondary"
        onPress={onResume}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: spacing.lg, gap: spacing.md },
  banner: { gap: spacing.xs },
  sets: { flex: 1 },
  setsBody: { gap: spacing.sm },
  exercise: { ...typography.bodyCompactBold },
  title: { ...typography.bodyCompactBold },
  caption: { ...typography.caption },
});
