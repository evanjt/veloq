import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ErrorState, StatusLine } from '@/shared/ui';
import { engineErrorKey } from '@/shared/native/engineError';
import { spacing } from '@/theme';

interface ActivityDetailReadFailedProps {
  error: unknown;
  onRetry: () => void;
  /**
   * `inline` sits under the card's pinned text and owns the one Retry. `line` is a
   * tab page's stand-in: it says the read failed and offers no second Retry.
   */
  variant?: 'inline' | 'line';
  testID?: string;
}

/**
 * Says that the detail bundle read threw, so a failed read is not drawn as an
 * activity that matched nothing. The pinned text owns the retry on every activity.
 * The Routes and Sections pages say the same in one line, without a second button.
 */
export function ActivityDetailReadFailed({
  error,
  onRetry,
  variant = 'inline',
  testID,
}: ActivityDetailReadFailedProps) {
  const { t } = useTranslation();
  if (variant === 'line') {
    return (
      <StatusLine
        tone="error"
        message={t(engineErrorKey(error, 'activityDetail.failedToLoad'))}
        style={styles.line}
        {...(testID ? { testID } : {})}
      />
    );
  }
  return (
    <ErrorState
      error={error}
      fallbackKey="activityDetail.failedToLoad"
      onRetry={onRetry}
      variant="inline"
      {...(testID ? { testID } : {})}
    />
  );
}

const styles = StyleSheet.create({
  line: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
});
