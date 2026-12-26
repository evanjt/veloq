import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useAuthStore } from '@/shared/app/AuthStore';
import { navigateTo } from '@/shared/app/navigation';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';

import { GrantAccessButton } from './GrantAccessButton';
import { UseApiKeyButton } from './UseApiKeyButton';
import { Button } from '@/shared/ui/Button';
import { SectionTitle } from '@/shared/ui/SectionTitle';
import { Icon } from '@/shared/ui/Icon';

interface RecordingGateProps {
  /** Why recording is blocked. `ok` never reaches here. */
  reason: 'no_permission' | 'not_signed_in';
  onGrantAccess: () => void;
  /**
   * Signs out to use an API key beside Grant Access. Set when the sign-in
   * service could not be reached, the only case where Grant Access cannot finish.
   */
  onUseApiKey?: (() => void) | undefined;
  /**
   * Record anyway, keeping the ride on the device. Missing scope only: absent
   * while the scope answer is still on its way, where there is nothing to warn
   * about yet.
   */
  onContinue?: (() => void) | undefined;
  isUpgrading?: boolean;
  error?: string | null;
}

/**
 * Why a ride cannot start, and the one thing that would fix it.
 *
 * Lives in the feature rather than on the picker because every one-tap surface
 * deep-links to the recording screen, so both screens have to answer this and
 * they have to answer it the same way. A missing account and a missing scope are
 * different problems with different fixes, which is why they are different
 * reasons rather than one.
 *
 * Only the missing account is a refusal. A missing scope stops the upload, not
 * the ride, so it warns and lets the athlete through: the grant action is there
 * for when the network is, and continuing keeps the ride on the device.
 */
export function RecordingGate({
  reason,
  onGrantAccess,
  onUseApiKey,
  onContinue,
  isUpgrading,
  error,
}: RecordingGateProps): React.JSX.Element {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const errorText = isDark ? darkColors.errorText : colors.errorText;
  const signedOut = reason === 'not_signed_in';
  const enterFilesMode = useAuthStore((state) => state.enterFilesMode);

  return (
    <View style={styles.gate} testID={signedOut ? 'recording-gate-signin' : 'recording-gate-scope'}>
      <Icon
        name={signedOut ? 'account-lock-outline' : 'shield-lock-outline'}
        size={iconSize.xxl}
        color={isDark ? darkColors.warningText : colors.warningText}
      />
      <SectionTitle align="center" style={styles.title}>
        {signedOut
          ? t('recording.signInRequired')
          : t('recording.writePermissionRequired', 'Recordings stay on this phone')}
      </SectionTitle>
      <Text style={[styles.description, { color: textSecondary }]}>
        {signedOut ? t('recording.signInDescription') : t('recording.writePermissionLocalOnly')}
      </Text>
      {signedOut ? (
        <>
          <Button
            testID="recording-gate-start-without-account"
            onPress={enterFilesMode}
            label={t('login.startWithoutAccount')}
            variant="secondary"
          />
          <Button
            testID="recording-gate-signin-action"
            onPress={() => navigateTo('/login')}
            label={t('recording.signInAction')}
            variant="ghost"
          />
        </>
      ) : (
        <>
          <GrantAccessButton
            testID="record-grant-access"
            onPress={onGrantAccess}
            loading={isUpgrading === true}
          />
          {onUseApiKey ? (
            <UseApiKeyButton testID="record-use-api-key" onPress={onUseApiKey} />
          ) : null}
          {onContinue ? (
            <Button
              testID="recording-gate-continue"
              onPress={onContinue}
              label={t('recording.recordAnyway')}
              variant="ghost"
            />
          ) : null}
        </>
      )}
      {error ? (
        <Text style={[styles.error, { color: errorText }]} numberOfLines={2}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gate: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  title: {
    marginTop: spacing.sm,
  },
  description: {
    ...typography.bodyMedium,
    textAlign: 'center',
  },
  error: {
    ...typography.bodyCompact,
    textAlign: 'center',
  },
});
