import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { settings, type FfiFitnessSourceChange } from 'veloqrs';

import { InlineNotice } from '@/shared/ui';
import { formatShortDate } from '@/shared/format/format';
import { spacing } from '@/theme';

/**
 * Says once that the recent days' fitness now comes from intervals.icu, with
 * the window's first and last day. Dismissing it asks the engine to clear the
 * change, so no later read carries it, and hides it here at once. A window
 * recorded later shows again.
 */
export function FitnessSourceChangeNotice({
  change,
}: {
  change: FfiFitnessSourceChange | undefined;
}) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!change) return null;
  const window = `${change.first}/${change.last}`;
  if (dismissed === window) return null;

  return (
    <InlineNotice
      testID="fitness-source-change-notice"
      tone="info"
      icon="swap-horizontal"
      title={t('fitness.sourceChangeTitle')}
      detail={t('fitness.sourceChangeDetail', {
        first: formatShortDate(change.first),
        last: formatShortDate(change.last),
      })}
      style={styles.notice}
      onDismiss={() => {
        setDismissed(window);
        settings.acknowledgeFitnessSourceChange();
      }}
    />
  );
}

const styles = StyleSheet.create({
  notice: {
    marginBottom: spacing.md,
  },
});
