import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { Button, InlineNotice, TextField, TextLink, Txt } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';

interface GarminLoginFormProps {
  onLogin: (key: string) => Promise<void>;
  isLoading: boolean;
  disabled: boolean;
  onOpenKeyPage: () => void;
  /** Focuses the key field, for an athlete who chose Garmin. */
  startOpen?: boolean;
  /** A refusal of this key, shown beside the field it concerns. */
  error?: string | null;
}

/** Signing in with a Garmin Personal key and no intervals.icu account. */
export const GarminLoginForm = React.memo(function GarminLoginForm({
  onLogin,
  isLoading,
  disabled,
  onOpenKeyPage,
  startOpen = false,
  error = null,
}: GarminLoginFormProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [key, setKey] = useState('');

  const handleSubmit = useCallback(() => {
    void onLogin(key);
  }, [onLogin, key]);

  return (
    <View testID="login-garmin-section" style={styles.section}>
      <View style={styles.content}>
        <Txt role="bodyBold" style={styles.formTitle}>
          {t('login.useGarminOnly')}
        </Txt>
        <Text style={[styles.description, isDark && styles.textDark]}>
          {t('login.garminOnlyDescription')}
        </Text>
        <TextLink
          label={t('garmin.getKey')}
          onPress={onOpenKeyPage}
          icon="open-in-new"
          iconPosition="trailing"
          style={styles.link}
        />
        <TextField
          testID="login-garmin-input"
          label={t('garmin.keyLabel')}
          value={key}
          onChangeText={setKey}
          secureTextEntry
          autoFocus={startOpen}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => {
            if (key.trim()) handleSubmit();
          }}
          style={styles.input}
          editable={!(isLoading || disabled)}
        />
        {error ? (
          <InlineNotice
            testID="login-garmin-error"
            tone="error"
            icon="alert-circle-outline"
            title={error}
            style={styles.input}
          />
        ) : null}
        <Button
          testID="login-garmin-button"
          label={isLoading ? t('login.connecting') : t('login.garminOnlyConnect')}
          onPress={handleSubmit}
          loading={isLoading}
          disabled={!key.trim() || disabled}
          icon="login"
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  section: {
    marginTop: spacing.lg,
  },
  content: {
    paddingBottom: spacing.md,
  },
  formTitle: {
    marginBottom: spacing.xs,
  },
  description: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  link: {
    marginBottom: spacing.md,
  },
  input: {
    marginBottom: spacing.md,
  },
  textDark: {
    color: darkColors.textSecondary,
  },
});
