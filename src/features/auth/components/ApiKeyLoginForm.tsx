import React, { useState, useCallback, useEffect, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import { useTheme } from '@/shared/app';
import { Button, InlineNotice, TextField, TextLink, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';

interface ApiKeyLoginFormProps {
  onLogin: (apiKey: string) => Promise<void>;
  isLoading: boolean;
  disabled: boolean;
  onOpenDeveloperSettings: () => void;
  /** The key a rejected session left behind, or null for a first sign-in. */
  prefillApiKey?: string | null;
  /** A refusal of this key, shown beside the field it concerns. */
  error?: string | null;
}

export const ApiKeyLoginForm = React.memo(function ApiKeyLoginForm({
  onLogin,
  isLoading,
  disabled,
  onOpenDeveloperSettings,
  prefillApiKey = null,
  error = null,
}: ApiKeyLoginFormProps) {
  const { t } = useTranslation();
  const { isDark, colors: themeColors } = useTheme();

  const [apiKey, setApiKey] = useState('');

  // The prefill arrives a keychain read after the first paint. Once only: a
  // second pass would type over whatever the athlete has since pasted.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !prefillApiKey) return;
    seeded.current = true;
    setApiKey(prefillApiKey);
  }, [prefillApiKey]);

  const handleSubmit = useCallback(() => {
    onLogin(apiKey);
  }, [onLogin, apiKey]);

  // Return connects like the button does, and is inert where the button is
  // disabled.
  const handleReturn = useCallback(() => {
    if (apiKey.trim()) handleSubmit();
  }, [apiKey, handleSubmit]);

  return (
    <View testID="login-apikey-section" style={styles.apiKeySection}>
      <View style={styles.apiKeyContent}>
        <Txt role="bodyBold" style={styles.formTitle}>
          {t('login.useApiKey')}
        </Txt>
        <Text style={[styles.apiKeyDescription, isDark && styles.textDark]}>
          {t('login.apiKeyDescription')}
        </Text>

        <TextLink
          label={t('login.getApiKey')}
          onPress={onOpenDeveloperSettings}
          icon="open-in-new"
          iconPosition="trailing"
          style={styles.getApiKeyLink}
        />

        <TextField
          testID="login-apikey-input"
          label={t('settings.authApiKey')}
          value={apiKey}
          onChangeText={setApiKey}
          placeholder={t('login.apiKeyPlaceholder')}
          secureTextEntry
          textContentType="password"
          autoComplete="password"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={handleReturn}
          style={styles.apiKeyInput}
          editable={!(isLoading || disabled)}
        />

        {error ? (
          <InlineNotice
            testID="login-apikey-error"
            tone="error"
            icon="alert-circle-outline"
            title={error}
            style={styles.error}
          />
        ) : null}

        <Button
          testID="login-apikey-button"
          label={isLoading ? t('login.connecting') : t('login.apiKeyConnect')}
          onPress={handleSubmit}
          loading={isLoading}
          disabled={!apiKey.trim()}
          icon="login"
        />

        <View style={styles.localModeNote}>
          <Icon name="bell-off-outline" size={iconSize.sm} color={themeColors.textSecondary} />
          <Text style={[styles.localModeText, isDark && styles.textSecondary]}>
            {t('login.apiKeyNoNotifications')}
          </Text>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  apiKeySection: {
    marginTop: spacing.lg,
  },
  apiKeyContent: {
    paddingBottom: spacing.md,
  },
  formTitle: {
    marginBottom: spacing.xs,
  },
  error: {
    marginBottom: spacing.md,
  },
  apiKeyDescription: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  getApiKeyLink: {
    marginBottom: spacing.md,
  },
  apiKeyInput: {
    marginBottom: spacing.md,
  },
  localModeNote: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.md,
  },
  localModeText: {
    ...typography.caption,
    flexShrink: 1,
    color: colors.textSecondary,
  },
  textDark: {
    color: darkColors.textSecondary,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
});
