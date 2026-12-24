import React, { useState, memo } from 'react';
import { View, StyleSheet, Image } from 'react-native';
import { useTheme } from '@/shared/app';
import { RowDivider } from '@/shared/ui/RowGroup';
import { canDrawProfilePhoto } from '@/shared/ui/profileAvatar';
import { colors, darkColors, iconSize, layout, spacing, typography, sizes } from '@/theme';
import { getStoredCredentials, useAuthStore } from '@/shared/app/AuthStore';
import { SCHEME_LABEL_KEY, sourceFor } from '@/shared/app/source';
import { useTranslation } from 'react-i18next';
import { settingsStyles } from './settingsStyles';
import { Row } from '@/shared/ui/Row';
import { Txt } from '@/shared/ui/Txt';
import { ExternalLinkRow } from '@/shared/ui/ExternalLinkRow';
import { useAccountScreen } from '../hooks/useAccountScreen';
import type { Athlete } from '@/types';
import { SettingsCard } from './SettingsCard';
import { AccountInitials } from './AccountInitials';
import { navigateTo } from '@/shared/app/navigation';

interface ProfileAccountSectionProps {
  athlete?: Athlete | undefined;
}

function ProfileAccountSectionComponent({ athlete }: ProfileAccountSectionProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const [profileImageError, setProfileImageError] = useState(false);
  const authMethod = useAuthStore((state) => state.authMethod);
  const { data: accountData } = useAccountScreen();

  const profileUrl = athlete?.profileMedium;
  const hasValidProfileUrl = canDrawProfilePhoto(profileUrl, profileImageError);

  const source = sourceFor({ authMethod });

  const isDemo = source?.id === 'demo';
  // A demo has no accounts of its own, so it is named for what it is. Any
  // other library is named by the providers feeding it, in the engine's order.
  const sourcesLine = isDemo
    ? t(SCHEME_LABEL_KEY.demo)
    : (accountData?.providers ?? []).map((provider) => t(provider.labelKey as never)).join(' · ');
  const profile = (
    <>
      <View style={[styles.profilePhoto, isDark && styles.profilePhotoDark]}>
        {hasValidProfileUrl ? (
          <Image
            accessibilityIgnoresInvertColors
            source={{ uri: profileUrl }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            onError={() => setProfileImageError(true)}
          />
        ) : (
          <AccountInitials name={athlete?.name} iconSize={iconSize.xl} />
        )}
      </View>
      <View style={styles.profileInfo}>
        <Txt role="bodyBold">{athlete?.name || t('settings.athleteFallback', 'Athlete')}</Txt>
        {sourcesLine ? (
          <Txt tone="secondary" style={styles.profileSources} testID="settings-profile-sources">
            {sourcesLine}
          </Txt>
        ) : null}
      </View>
    </>
  );

  return (
    <SettingsCard testID="settings-profile-section">
      {/* Profile row: the athlete's page at the source, which a source without pages has none of. */}
      {!source?.links ? (
        <Row>{profile}</Row>
      ) : (
        <ExternalLinkRow
          url={source.links.athletePage(getStoredCredentials().athleteId ?? '')}
          label={athlete?.name || t('settings.athleteFallback', 'Athlete')}
        >
          {profile}
        </ExternalLinkRow>
      )}

      <RowDivider />
      <Row
        testID="settings-edit-profile-button"
        behaviour="navigate"
        onPress={() => navigateTo('/athlete-thresholds')}
        accessibilityLabel={t('settings.editProfile')}
      >
        <Txt style={settingsStyles.actionRowFill}>{t('settings.editProfile')}</Txt>
      </Row>
    </SettingsCard>
  );
}

// Memoize to prevent re-renders when parent re-renders
export const ProfileAccountSection = memo(ProfileAccountSectionComponent);

const styles = StyleSheet.create({
  profilePhoto: {
    width: sizes.avatarLg,
    height: sizes.avatarLg,
    borderRadius: layout.borderRadiusFull,
    backgroundColor: colors.surfacePage,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  profilePhotoDark: {
    backgroundColor: darkColors.surfaceRaised,
  },
  profileInfo: {
    flex: 1,
  },
  profileSources: {
    ...typography.bodySmall,
    marginTop: spacing.xxs,
  },
});
