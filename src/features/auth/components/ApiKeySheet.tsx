import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { INTERVALS_URLS } from '../lib/oauth';
import { busyTime, replaceApiKey } from '../lib/replaceApiKey';
import { ApiKeyLoginForm } from './ApiKeyLoginForm';
import { openExternal } from '@/shared/app/openExternal';
import { useTheme } from '@/shared/app';
import { Button, FullWindowModal, KeyboardLift } from '@/shared/ui';
import { colors, darkColors, layout, opacity, spacing, stroke } from '@/theme';

interface ApiKeySheetProps {
  visible: boolean;
  onDismiss: () => void;
  /** Runs once a key has been accepted and has replaced the token. */
  onReplaced?: (() => void) | undefined;
}

/**
 * The intervals.icu API key form over a live session. The key is checked
 * before anything is stored, so a refused key leaves the athlete signed in
 * with the token they had; an accepted one replaces the token and closes the sheet.
 */
export function ApiKeySheet({ visible, onDismiss, onReplaced }: ApiKeySheetProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const themeColors = isDark ? darkColors : colors;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A closed sheet keeps no error, so the next opening starts clean.
  const [wasVisible, setWasVisible] = useState(visible);
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (!visible) setError(null);
  }

  const submit = useCallback(
    async (apiKey: string) => {
      if (!apiKey.trim()) {
        setError(t('login.apiKeyRequired'));
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const outcome = await replaceApiKey(apiKey);
        if (outcome.kind === 'replaced') {
          onReplaced?.();
          onDismiss();
        } else if (outcome.kind === 'rejected') setError(t('login.invalidApiKey'));
        else if (outcome.kind === 'busy') {
          setError(
            outcome.retryAtMs == null
              ? t('login.intervalsBusyShortly')
              : t('login.intervalsBusy', { time: busyTime(outcome.retryAtMs) })
          );
        } else setError(t('login.intervalsUnreachable'));
      } catch {
        setError(t('login.intervalsUnreachable'));
      } finally {
        setBusy(false);
      }
    },
    [onDismiss, onReplaced, t]
  );

  return (
    <FullWindowModal visible={visible} transparent animationType="slide" onRequestClose={onDismiss}>
      <View testID="api-key-sheet-backdrop" style={styles.backdrop}>
        <KeyboardLift testID="api-key-sheet-lift" style={styles.lift}>
          <View
            testID="api-key-sheet"
            style={[
              styles.sheet,
              { backgroundColor: themeColors.surfaceRaised, borderColor: themeColors.border },
            ]}
          >
            <ScrollView
              testID="api-key-sheet-scroll"
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <ApiKeyLoginForm
                onLogin={submit}
                isLoading={busy}
                disabled={false}
                onOpenDeveloperSettings={() => void openExternal(INTERVALS_URLS.developerSettings)}
                error={error}
              />
              <Button
                testID="api-key-sheet-cancel"
                label={t('common.cancel')}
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
