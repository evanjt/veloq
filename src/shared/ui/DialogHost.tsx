/**
 * Draws the dialog `dialog.ts` has raised, in the app's own style, over every screen. Mounted
 * once in the root layout. On Android a dialog is a window of its own. On iOS a modal is presented
 * from the root controller, which refuses while a native sheet is up, so the dialog is drawn in a
 * window overlay that sits over the sheet, mounted only while one is raised. Back and a scrim tap take it as the cancel unless the decision is required.
 *
 * The primary action leads and the cancel closes the column, so the action the athlete came for is
 * the first thing under the message and a destructive one is drawn as such.
 */

import React, { useEffect } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { WindowInsets, useWindowInsets } from '@/shared/app/TopSafeAreaContext';
import { useTheme } from '@/shared/app/useTheme';
import { layout, opacity, spacing, themePalette, typography } from '@/theme';

import { Button, type ButtonVariant } from './Button';
import { FullWindowModal } from './FullWindowModal';
import { popupMaxHeight } from './popupMaxHeight';
import {
  dismissDialog,
  reportDialogShown,
  settleDialog,
  useDialogs,
  type DialogButton,
  type DialogSpec,
} from './dialog';

const VARIANT: Record<DialogButton['role'], ButtonVariant> = {
  default: 'primary',
  destructive: 'destructive',
  cancel: 'ghost',
};

/** The overlay is on screen as soon as it mounts, so it reports itself. */
function OverlayWindow({ spec, children }: { spec: DialogSpec; children: React.ReactNode }) {
  useEffect(() => reportDialogShown(spec), [spec]);
  return (
    <FullWindowOverlay>
      <View style={StyleSheet.absoluteFill}>
        <WindowInsets>{children}</WindowInsets>
      </View>
    </FullWindowOverlay>
  );
}

export function DialogHost() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const window = useWindowDimensions();
  const insets = useWindowInsets();
  const spec = useDialogs((s) => s.current);
  if (!spec) return null;

  const buttons: DialogButton[] =
    spec.buttons.length > 0
      ? spec.buttons
      : [{ text: t('common.close'), role: 'cancel', onPress: undefined }];
  // The cancel closes the column, the rest lead in the order given, the primary first.
  const ordered = [
    ...buttons.filter((b) => b.role !== 'cancel').reverse(),
    ...buttons.filter((b) => b.role === 'cancel'),
  ];

  const content = (
    <View style={styles.root}>
      {/* press-feedback: none, the scrim is the way out and not a control */}
      <Pressable
        testID="dialog-scrim"
        accessibilityRole="button"
        accessibilityLabel={t('common.close')}
        style={[StyleSheet.absoluteFill, { backgroundColor: opacity.overlay.scrim }]}
        onPress={() => dismissDialog(spec)}
      />
      <View
        accessibilityViewIsModal
        testID="dialog-card"
        style={[
          styles.card,
          {
            backgroundColor: palette.surfaceRaised,
            maxHeight: popupMaxHeight(window.height, insets.top, insets.bottom),
          },
        ]}
      >
        {/* A long message scrolls, so the buttons below it stay on screen at any text size. */}
        <ScrollView
          testID="dialog-scroll"
          style={styles.scroll}
          contentContainerStyle={styles.body}
        >
          <Text accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>
            {spec.title}
          </Text>
          {spec.message ? (
            <Text style={[styles.message, { color: palette.textSecondary }]}>{spec.message}</Text>
          ) : null}
        </ScrollView>
        <View style={styles.actions}>
          {ordered.map((button, index) => (
            <Button
              key={`${index}-${button.text}`}
              {...buttonId(button, index)}
              label={button.text}
              variant={VARIANT[button.role]}
              opensConfirm={button.role === 'destructive'}
              onPress={() => void settleDialog(spec, button.onPress)}
            />
          ))}
        </View>
      </View>
    </View>
  );

  if (Platform.OS === 'ios') return <OverlayWindow spec={spec}>{content}</OverlayWindow>;

  return (
    <FullWindowModal
      transparent
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onShow={() => reportDialogShown(spec)}
      onRequestClose={() => dismissDialog(spec)}
    >
      {content}
    </FullWindowModal>
  );
}

/** Ids a flow can tap whatever the language: the first non-cancel button accepts. */
function buttonId(button: DialogButton, index: number): { testID?: string } {
  if (button.role === 'cancel') return { testID: 'dialog-cancel' };
  return index === 0 ? { testID: 'dialog-accept' } : {};
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    // The card's cap leaves a margin of `spacing.md` at each end, so the root matches it.
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  card: {
    // A width of its own, not a stretch: a stretched card with a maximum width sits at the
    // left edge of a wide window instead of centred.
    width: '100%',
    maxWidth: layout.maxContentWidth,
    borderRadius: layout.borderRadiusXl,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  scroll: {
    flexShrink: 1,
  },
  body: {
    gap: spacing.sm,
  },
  title: {
    ...typography.cardTitle,
  },
  message: {
    ...typography.body,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.md,
  },
});
