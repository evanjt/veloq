import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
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
  offered,
  onFinish,
  onResume,
  onReread,
}: {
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

  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: palette.textPrimary }]}>
        {t('strength.recorder.pausedOnWatch')}
      </Text>
      {offered ? (
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {t('strength.recorder.pausedOnWatchOffer')}
        </Text>
      ) : null}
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
  container: { padding: spacing.lg, gap: spacing.md },
  title: { ...typography.bodyCompactBold },
  caption: { ...typography.caption },
});
