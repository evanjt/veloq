/**
 * What intervals.icu adds to a library that is not connected to it. The list is the
 * engine's start comparison for intervals.icu, so it names the same kinds the first
 * screen does.
 */

import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiStart } from 'veloqrs';
import { readStartRows } from '@/features/auth/lib/startComparison';
import { openAddSource } from '@/shared/app/openAddSource';
import { Button, SheetHeader } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { layout, spacing, themedStyles } from '@/theme';

interface IntervalsAddsSheetProps {
  isDark: boolean;
  onClose: () => void;
}

export function IntervalsAddsSheet({ isDark, onClose }: IntervalsAddsSheetProps) {
  const { t } = useTranslation();
  const styles = themedStyles(makeStyles, isDark);
  // The comparison follows the phone's health store, not the library: one read per mount holds.
  const [kinds] = useState(
    () => readStartRows().find((row) => row.start === FfiStart.Intervals)?.kindKeys ?? []
  );

  return (
    <View testID="intervals-adds-sheet" style={styles.sheet}>
      <SheetHeader title={t('activity.stats.intervalsAddsTitle')} onClose={onClose} />
      <View style={styles.body}>
        <Txt role="bodyCompact" tone="secondary">
          {t('activity.stats.intervalsAddsBody')}
        </Txt>
        <View style={styles.kinds}>
          {kinds.map((key) => (
            <Txt key={key} testID="intervals-adds-kind" role="bodyCompact" style={styles.kind}>
              {t(key)}
            </Txt>
          ))}
        </View>
        <Button label={t('activity.stats.intervalsAddsAction')} onPress={openAddSource} />
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    sheet: {
      paddingBottom: layout.screenPadding,
    },
    body: {
      paddingHorizontal: layout.screenPadding,
      gap: spacing.md,
    },
    kinds: {
      gap: spacing.xs,
    },
    kind: {
      marginLeft: spacing.sm,
    },
  });
