import React, { useRef } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { formatCrashLog, type CrashEntry } from '@/shared/debug/crashLog';
import type { ShareAnchor } from '@/shared/native/shareFile';
import { EmptyState, SheetActions, SheetHeader, SheetScrollView } from '@/shared/ui';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

export type CrashLogState = { status: 'ready'; entries: CrashEntry[] } | { status: 'unreadable' };

interface CrashLogSheetProps {
  /** The entries as the log gives them, newest first, or a log that could not be read. */
  state: CrashLogState;
  /** Shares the log from the sheet, with the sheet's anchor for the iPad share popover. */
  onShare: (anchor: ShareAnchor) => void;
  onClose: () => void;
}

/**
 * The crash log as text, under the same header the share sends, with Share in the sheet's
 * header. Only the log's own text is selectable: the header and the empty state are not.
 */
export function CrashLogSheet({ state, onShare, onClose }: CrashLogSheetProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const anchor = useRef<ViewInstance>(null);

  const hasEntries = state.status === 'ready' && state.entries.length > 0;
  const share = hasEntries
    ? {
        label: t('support.shareCrashLog'),
        onPress: () => onShare(anchor),
        testID: 'crash-log-share',
      }
    : undefined;

  return (
    <SheetScrollView contentContainerStyle={styles.sheet}>
      <View ref={anchor} testID="crash-log-sheet">
        <SheetHeader
          title={t('support.viewCrashLog')}
          onClose={onClose}
          closeTestID="crash-log-sheet-close"
          confirm={share}
        />
        <View style={styles.body}>
          {state.status === 'unreadable' ? (
            <EmptyState
              variant="inline"
              testID="crash-log-unreadable"
              title={t('support.crashLogUnreadable')}
            />
          ) : state.entries.length === 0 ? (
            <EmptyState variant="inline" testID="crash-log-empty" title={t('support.noCrashLog')} />
          ) : (
            <Text
              selectable
              testID="crash-log-text"
              style={[typography.code, styles.text, { color: palette.textPrimary }]}
            >
              {formatCrashLog(state.entries)}
            </Text>
          )}
        </View>
        <SheetActions confirm={share} />
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  sheet: {
    paddingBottom: layout.screenPadding,
  },
  body: {
    paddingHorizontal: layout.screenPadding,
    gap: spacing.sm,
  },
  text: {
    paddingVertical: spacing.xs,
  },
});
