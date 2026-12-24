/**
 * Draws the dialog `dialog.ts` has raised, in the app's own style, over every screen. Mounted
 * once in the root layout. A dialog is a window of its own, so it sits over a sheet and the tab
 * bar. Back and a scrim tap take it as the cancel unless the decision is required.
 *
 * The primary action leads and the cancel closes the column, so the action the athlete came for is
 * the first thing under the message and a destructive one is drawn as such.
 */

import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app/useTheme';
import { layout, opacity, spacing, themePalette, typography } from '@/theme';

import { Button, type ButtonVariant } from './Button';
import { FullWindowModal } from './FullWindowModal';
import { dismissDialog, settleDialog, useDialogs, type DialogButton } from './dialog';

const VARIANT: Record<DialogButton['role'], ButtonVariant> = {
  default: 'primary',
  destructive: 'destructive',
  cancel: 'ghost',
};

export function DialogHost() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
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

  return (
    <FullWindowModal
      transparent
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => dismissDialog(spec)}
    >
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
          style={[styles.card, { backgroundColor: palette.surfaceRaised }]}
        >
          <Text accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>
            {spec.title}
          </Text>
          {spec.message ? (
            <Text style={[styles.message, { color: palette.textSecondary }]}>{spec.message}</Text>
          ) : null}
          <View style={styles.actions}>
            {ordered.map((button, index) => (
              <Button
                key={`${index}-${button.text}`}
                label={button.text}
                variant={VARIANT[button.role]}
                opensConfirm={button.role === 'destructive'}
                onPress={() => void settleDialog(spec, button.onPress)}
              />
            ))}
          </View>
        </View>
      </View>
    </FullWindowModal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    alignSelf: 'stretch',
    maxWidth: layout.maxContentWidth,
    borderRadius: layout.borderRadiusXl,
    padding: spacing.lg,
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
