import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useTranslation } from 'react-i18next';

import {
  Button,
  FullWindowModal,
  InlineNotice,
  KeyboardLift,
  TextField,
  TextLink,
  Txt,
} from '@/shared/ui';
import type { TextFieldHandle } from '@/shared/ui/TextField';
import { useTheme } from '@/shared/app';
import { colors, darkColors, layout, opacity, spacing, stroke } from '@/theme';

interface GarminKeySheetProps {
  visible: boolean;
  /** The sheet's heading: a Garmin-only start, the set-up-both step or the connector each word it. */
  title: string;
  /** A line under the heading, when the caller has one to add. */
  description?: string;
  /** The key is being checked with Garmin. */
  busy: boolean;
  /** Garmin's refusal of the last key, shown beside the field. */
  error: string | null;
  /** Called with the pasted key. */
  onSubmit: (key: string) => void;
  /** Closes the sheet without a key. Sign-in closes it; the connector's setup skips. */
  onDismiss: () => void;
  dismissLabel: string;
  /** The connect button's label; the sign-in and the connector word it differently. */
  submitLabel: string;
  onOpenKeyPage: () => void;
}

/**
 * The Garmin key sheet, in three steps: open Garmin's key page, create a key,
 * paste it here. It serves the Garmin sign-in and the connector, so which one a
 * key goes to is the caller's, never the sheet's.
 */
export function GarminKeySheet({
  visible,
  title,
  description,
  busy,
  error,
  onSubmit,
  onDismiss,
  dismissLabel,
  submitLabel,
  onOpenKeyPage,
}: GarminKeySheetProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const themeColors = isDark ? darkColors : colors;
  const [key, setKey] = useState('');
  const field = useRef<TextFieldHandle>(null);

  // A closed sheet keeps no key: the next opening starts with an empty field.
  const [wasVisible, setWasVisible] = useState(visible);
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (!visible) setKey('');
  }

  // The key page is another app, so the field takes focus again when the athlete returns.
  useEffect(() => {
    if (!visible) return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') field.current?.focus();
    });
    return () => subscription.remove();
  }, [visible]);

  // The clipboard is read on the athlete's tap, never on open.
  const paste = useCallback(async () => {
    const text = await Clipboard.getStringAsync();
    if (text) setKey(text.trim());
  }, []);

  return (
    <FullWindowModal visible={visible} transparent animationType="slide" onRequestClose={onDismiss}>
      <View testID="garmin-key-sheet-backdrop" style={styles.backdrop}>
        <KeyboardLift testID="garmin-key-sheet-lift" style={styles.lift}>
          <View
            testID="garmin-key-sheet"
            style={[
              styles.sheet,
              { backgroundColor: themeColors.surfaceRaised, borderColor: themeColors.border },
            ]}
          >
            <ScrollView
              testID="garmin-key-sheet-scroll"
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Txt role="bodyBold">{title}</Txt>
              {description ? (
                <Txt role="bodySmall" tone="secondary">
                  {description}
                </Txt>
              ) : null}
              <Txt role="bodySmall" tone="secondary">
                {t('login.garminSheetStep1')}
              </Txt>
              <TextLink
                label={t('garmin.getKey')}
                onPress={onOpenKeyPage}
                icon="open-in-new"
                iconPosition="trailing"
              />
              <Txt role="bodySmall" tone="secondary">
                {t('login.garminSheetStep2')}
              </Txt>
              <Txt role="bodySmall" tone="secondary">
                {t('login.garminSheetStep3')}
              </Txt>
              <Button
                testID="garmin-sheet-paste"
                label={t('login.garminSheetPaste')}
                variant="secondary"
                size="sm"
                onPress={() => void paste()}
                icon="content-paste"
              />
              <TextField
                ref={field}
                testID="garmin-sheet-input"
                label={t('garmin.keyLabel')}
                value={key}
                onChangeText={setKey}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
              />
              <Txt role="bodySmall" tone="secondary">
                {t('garmin.privacy')}
              </Txt>
              {error ? (
                <InlineNotice
                  testID="garmin-sheet-error"
                  tone="error"
                  icon="alert-circle-outline"
                  title={error}
                />
              ) : null}
              <Button
                testID="garmin-sheet-connect"
                label={submitLabel}
                onPress={() => onSubmit(key)}
                loading={busy}
                disabled={!key.trim() || busy}
              />
              <Button
                testID="garmin-sheet-dismiss"
                label={dismissLabel}
                variant="ghost"
                size="sm"
                onPress={onDismiss}
                disabled={busy}
              />
            </ScrollView>
          </View>
        </KeyboardLift>
      </View>
    </FullWindowModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: spacing.md,
    backgroundColor: opacity.overlay.scrim,
  },
  lift: { flexShrink: 1 },
  sheet: {
    flexShrink: 1,
    borderWidth: stroke.hairline,
    borderRadius: layout.borderRadiusXxl,
    overflow: 'hidden',
  },
  content: { gap: spacing.sm, padding: spacing.md },
});
