import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { useSource } from '@/shared/app/source/useSource';
import { useTranslation } from 'react-i18next';
import { openExternal } from '@/shared/app/openExternal';
import { useDonation } from '@/shared/app/useDonation';
import { TipButtons } from '@/shared/ui/TipButtons';
import { RowGroup } from '@/shared/ui/RowGroup';
import {
  GITHUB_ISSUES_URL,
  openForum,
  openStorePage,
  outsideTipUrl,
} from '@/shared/app/supportLinks';
import { colors, darkColors, iconSize, spacing, typography, themePalette } from '@/theme';
import { ExternalLinkRow, Row, SectionTitle } from '@/shared/ui';
import { Icon, type IconName } from '@/shared/ui/Icon';
import { SettingsCard } from './SettingsCard';
import { settingsStyles } from './settingsStyles';

interface ActionLinkRowProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID?: string;
}

/** A row that leaves the app for a page the app opens itself, rather than through a URL. */
function ActionLinkRow({ icon, label, onPress, testID }: ActionLinkRowProps) {
  const { isDark } = useTheme();
  return (
    <Row
      testID={testID}
      behaviour="external"
      accessibilityLabel={label}
      icon={icon}
      onPress={onPress}
    >
      <Text
        style={[styles.rowText, { color: isDark ? darkColors.textPrimary : colors.textPrimary }]}
      >
        {label}
      </Text>
    </Row>
  );
}

export function SupportSection() {
  const { isDark } = useTheme();
  const links = useSource()?.links ?? null;
  const palette = themePalette(isDark);
  const { t } = useTranslation();
  const { products, isAvailable, isPurchasing, purchaseSuccess, purchase } = useDonation();

  const sponsorUrl = outsideTipUrl();
  // The thank-you stays in the row a store tip just opened.
  const offersTip = isAvailable || purchaseSuccess || sponsorUrl !== null;

  const textColor = isDark ? darkColors.textPrimary : colors.textPrimary;
  const mutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <>
      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('settings.support')}
      </SectionTitle>

      <SettingsCard testID="support-section">
        <RowGroup>
          <ActionLinkRow
            testID="support-review"
            icon="star"
            label={t('support.review')}
            onPress={() => {
              void openStorePage({ review: true });
            }}
          />
          <ActionLinkRow
            testID="support-idea"
            icon="lightbulb-outline"
            label={t('support.idea')}
            onPress={() => {
              void openExternal(`${GITHUB_ISSUES_URL}?labels=enhancement`);
            }}
          />
          <ActionLinkRow
            testID="support-forum"
            icon="forum-outline"
            label={t('support.forum')}
            onPress={() => {
              void openForum();
            }}
          />

          {offersTip && !isAvailable && !purchaseSuccess ? (
            <ActionLinkRow
              testID="support-sponsor-button"
              icon="wrench-outline"
              label={t('support.tipTitle')}
              onPress={() => {
                if (sponsorUrl) void openExternal(sponsorUrl);
              }}
            />
          ) : null}

          {offersTip && (isAvailable || purchaseSuccess) ? (
            // The tip title and its choices are one block, so the divider falls between blocks.
            <View style={styles.tipBlock}>
              <Row>
                <Icon name="wrench-outline" size={iconSize.md} color={palette.actionPrimary} />
                <Text style={[styles.rowText, { color: textColor }]}>
                  {purchaseSuccess ? t('support.thankYou') : t('support.tipTitle')}
                </Text>
              </Row>
              {!purchaseSuccess ? (
                <View testID="support-tip-buttons" style={styles.tipContent}>
                  <TipButtons
                    products={products}
                    isPurchasing={isPurchasing}
                    onTip={(id) => purchase(id)}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          {links ? (
            <ExternalLinkRow url={links.subscription} label={t('settings.subscribe')}>
              <Icon name="heart" size={iconSize.md} color={colors.chartPink} />
              <View style={styles.rowTextGroup}>
                <Text style={[styles.rowText, { color: textColor }]}>intervals.icu</Text>
                <Text style={[styles.rowSubtext, { color: mutedColor }]}>
                  {t('settings.subscribe')}
                </Text>
              </View>
            </ExternalLinkRow>
          ) : null}
        </RowGroup>
      </SettingsCard>
    </>
  );
}

const styles = StyleSheet.create({
  rowText: {
    ...typography.body,
    flex: 1,
  },
  rowTextGroup: {
    flex: 1,
  },
  rowSubtext: {
    ...typography.caption,
  },
  tipBlock: {
    gap: spacing.xs,
  },
  tipContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
});
