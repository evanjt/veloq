import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiSectionWaiting } from 'veloqrs';
import { useMetricSystem, useTheme } from '@/shared/app';
import { Button, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { colors, darkColors, iconSize, spacing } from '@/theme';
import { sectionWaitingLines } from '../../lib/sectionWaitingCopy';

interface SectionWaitingNoticeProps {
  waiting: readonly FfiSectionWaiting[] | undefined;
  /** Lets go of the pin. Absent while it cannot be let go, which hides the button. */
  onUnpin?: (() => void) | undefined;
}

/**
 * What the section's line is waiting on, one line each: a redraw its pin holds back, with the
 * button that lets go of the pin, or a change still being confirmed. Nothing when nothing waits.
 */
export function SectionWaitingNotice({ waiting, onUnpin }: SectionWaitingNoticeProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const lines = sectionWaitingLines(waiting ?? [], t, isMetric);
  if (lines.length === 0) return null;
  const tint = isDark ? darkColors.textSecondary : colors.textSecondary;
  const offersUnpin = onUnpin !== undefined && lines.some((line) => line.held);
  return (
    <View style={styles.notice} testID="section-waiting">
      {lines.map((line) => (
        <View key={line.key} style={styles.line} testID={`section-waiting-${line.key}`}>
          <Icon name={line.held ? 'pin-outline' : 'timer-sand'} size={iconSize.xs} color={tint} />
          <Txt role="caption" tone="secondary" style={styles.text}>
            {line.text}
          </Txt>
        </View>
      ))}
      {offersUnpin ? (
        <Button
          testID="section-waiting-unpin"
          label={t('sectionHistory.unpin')}
          variant="ghost"
          size="sm"
          onPress={onUnpin}
          style={styles.unpin}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: spacing.md, gap: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  text: { flex: 1 },
  unpin: { alignSelf: 'flex-start' },
});
