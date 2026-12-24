import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ApiKeyLoginForm, INTERVALS_URLS, busyTime, replaceApiKey } from '@/features/auth';
import { openExternal } from '@/shared/app/openExternal';
import { useTheme } from '@/shared/app';
import { Button, FullWindowModal, KeyboardLift } from '@/shared/ui';
import { colors, darkColors, layout, spacing } from '@/theme';

interface ApiKeySheetProps {
  visible: boolean;
  onDismiss: () => void;
}

/**
 * The intervals.icu API key form over a live session. The key is checked
 * before anything is stored, so a refused key leaves the athlete signed in
 * with the token they had; an accepted one replaces the token and closes the sheet.
 */
export function ApiKeySheet({ visible, onDismiss }: ApiKeySheetProps) {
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
        if (outcome.kind === 'replaced') onDismiss();
        else if (outcome.kind === 'rejected') setError(t('login.invalidApiKey'));
        else if (outcome.kind === 'busy') {
          setError(
            outcome.retryAtMs == null
              ? t('login.intervalsBusyShortly')
              : t('login.intervalsBusy', { time: busyTime(outcome.retryAtMs) })
          );
        } else setError(t('login.connectionFailed'));
      } catch {
        setError(t('login.connectionFailed'));
      } finally {
        setBusy(false);
      }
    },
    [onDismiss, t]
  );

  return (
    <FullWindowModal visible={visible} transparent animationType="slide" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <KeyboardLift testID="api-key-sheet-lift">
          <View
            testID="api-key-sheet"
            style={[styles.sheet, { backgroundColor: themeColors.surfacePage }]}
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
          </View>
        </KeyboardLift>
      </View>
    </FullWindowModal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', padding: spacing.md },
  sheet: { gap: spacing.sm, padding: spacing.md, borderRadius: layout.borderRadiusXxl },
});
