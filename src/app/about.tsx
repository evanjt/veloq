import React from 'react';
import { Image, View } from 'react-native';
import {
  ExternalLinkRow,
  Row,
  RowGroup,
  ScreenSafeAreaView,
  ScreenScrollView,
  SectionTitle,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { useTranslation } from 'react-i18next';
import { iconSize, layout, spacing, typography } from '@/theme';
import { createSharedStyles } from '@/styles';
import { useTheme } from '@/shared/app';
import { INTERVALS_URLS } from '@/features/auth';
import { DataAttribution, DeveloperRows, SettingsCard } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { navigateTo } from '@/shared/app/navigation';
import {
  LICENCE_URL,
  REPOSITORY_URL,
  TRACEMATCH_URL,
  VELOQ_PRIVACY_URL,
  VELOQ_TERMS_URL,
} from '@/shared/app/supportLinks';
import appIcon from '@/assets/icon.png';
import { Txt } from '@/shared/ui/Txt';

function AboutScreenContent() {
  const { t } = useTranslation();
  const { isDark, colors: themeColors } = useTheme();
  const shared = createSharedStyles(isDark);

  return (
    <ScreenSafeAreaView testID="about-screen">
      <ScreenScrollView contentContainerStyle={styles.content}>
        {/* App Info */}
        <SettingsCard testID="about-app-info">
          <View style={styles.appInfo}>
            <Image
              source={appIcon}
              style={styles.appIcon}
              accessibilityIgnoresInvertColors
              accessible={false}
            />
            <SectionTitle align="center" style={styles.appName}>
              Veloq
            </SectionTitle>
            <Txt style={[styles.appDescription, shared.textSecondary]}>
              {t('about.description')}
            </Txt>
            <Txt testID="about-disclaimer" style={[styles.disclaimer, shared.textSecondary]}>
              {t('about.disclaimer')}
            </Txt>
          </View>
        </SettingsCard>

        {/* intervals.icu Links */}
        <SectionTitle level="group">intervals.icu</SectionTitle>
        <SettingsCard>
          <RowGroup>
            <ExternalLinkRow
              testID="about-link-privacy"
              icon="shield-account"
              label={t('about.intervalsPrivacy')}
              url={INTERVALS_URLS.privacyPolicy}
            />
            <ExternalLinkRow
              testID="about-link-terms"
              icon="file-document"
              label={t('about.intervalsTerms')}
              url={INTERVALS_URLS.termsOfService}
            />
            <ExternalLinkRow
              testID="about-link-api-terms"
              icon="api"
              label={t('about.intervalsApiTerms')}
              url={INTERVALS_URLS.apiTerms}
            />
          </RowGroup>
        </SettingsCard>

        {/* Veloq Links */}
        <SectionTitle level="group">Veloq</SectionTitle>
        <SettingsCard>
          <RowGroup>
            <ExternalLinkRow
              testID="about-link-veloq-privacy"
              icon="shield-lock"
              label={t('about.veloqPrivacy')}
              url={VELOQ_PRIVACY_URL}
            />
            <ExternalLinkRow
              testID="about-link-veloq-terms"
              icon="gavel"
              label={t('about.veloqTerms')}
              url={VELOQ_TERMS_URL}
            />
            <ExternalLinkRow
              testID="about-link-license"
              icon="license"
              label={t('about.openSource')}
              url={LICENCE_URL}
            />
            <Row
              testID="about-link-licenses"
              behaviour="navigate"
              accessibilityLabel={t('about.thirdPartyLicenses')}
              onPress={() => navigateTo('/licenses')}
            >
              <Icon name="file-document-multiple" size={iconSize.lg} color={themeColors.primary} />
              <Txt style={[styles.linkText, shared.text]}>{t('about.thirdPartyLicenses')}</Txt>
            </Row>
            <ExternalLinkRow
              testID="about-link-source"
              icon="github"
              label={t('about.sourceCode')}
              url={REPOSITORY_URL}
            />
            <ExternalLinkRow
              testID="about-link-tracematch"
              icon="code-braces"
              label={t('about.tracematchSource')}
              url={TRACEMATCH_URL}
            />
          </RowGroup>
        </SettingsCard>

        {/* Data Attribution */}
        <SectionTitle level="group">{t('about.dataAttribution')}</SectionTitle>
        <SettingsCard>
          <DataAttribution />
        </SettingsCard>

        <SectionTitle level="group">{t('about.developer')}</SectionTitle>
        <SettingsCard>
          <DeveloperRows />
        </SettingsCard>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = {
  // Static styles
  content: {
    paddingBottom: spacing.xl,
  },
  appInfo: {
    alignItems: 'center' as const,
    padding: spacing.lg,
  },
  appName: {
    marginBottom: spacing.xs,
  },
  appDescription: {
    ...typography.bodySmall,
    textAlign: 'center' as const,
    lineHeight: 20,
  },
  disclaimer: {
    ...typography.bodySmall,
    lineHeight: 20,
    marginTop: spacing.md,
    textAlign: 'center' as const,
  },
  linkText: {
    flex: 1,
    ...typography.body,
  },
  appIcon: {
    width: layout.appIconSize,
    height: layout.appIconSize,
    borderRadius: layout.borderRadiusAppIcon,
    borderCurve: 'continuous' as const,
    marginBottom: spacing.md,
  },
};

export default withScreenBoundary(AboutScreenContent, 'About');
