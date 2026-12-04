/**
 * The line a section's lap times carry while some of their time streams are
 * not downloaded: the efforts on screen are a partial set, so the best among
 * them may not be the best there is.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, InlineNotice } from '@/shared/ui';
import { spacing } from '@/theme';

interface SectionStreamsNoticeProps {
  /** Activities whose time streams are still missing. */
  outstanding: number;
  onRetry: () => void;
}

export function SectionStreamsNotice({ outstanding, onRetry }: SectionStreamsNoticeProps) {
  const { t } = useTranslation();
  return (
    <InlineNotice
      testID="section-streams-partial"
      tone="neutral"
      icon="cloud-off-outline"
      title={t('sections.effortsNotDownloaded', { count: outstanding })}
      action={<Button label={t('common.retry')} variant="ghost" size="sm" onPress={onRetry} />}
      style={styles.notice}
    />
  );
}

const styles = StyleSheet.create({
  notice: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
});
