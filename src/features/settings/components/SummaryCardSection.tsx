import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import {
  useDashboardPreferences,
  getMetricDefinition,
  HERO_METRICS,
  isHeroMetricId,
  shownSupportingMetrics,
  supportingMetricChoices,
  type HeroMetricId,
} from '../stores/summaryCardPreferences';
import { useSummaryCardData, SummaryCard } from '@/features/home';
import { colors, spacing, themedStyles, typography } from '@/theme';
import { SwitchRow, ToggleButton, ToggleButtonRow } from '@/shared/ui';
import { RowDivider } from '@/shared/ui/RowGroup';
import { SubsectionHeader } from './SubsectionHeader';
import { settingsStyles } from './settingsStyles';
import { SettingsCard } from './SettingsCard';

const HERO_LABEL_KEYS = {
  fitness: 'metrics.fitness',
  form: 'metrics.form',
  hrv: 'metrics.hrv',
} as const satisfies Record<HeroMetricId, string>;

export function SummaryCardSection() {
  const { isDark } = useTheme();
  const styles = themedStyles(makeStyles, isDark);
  const { t } = useTranslation();
  const { summaryCard, supportingMax, setSummaryCardPreferences } = useDashboardPreferences();
  const summaryCardData = useSummaryCardData();
  const supporting = shownSupportingMetrics(summaryCard);

  return (
    <>
      <SettingsCard key={isDark ? 'dark' : 'light'} testID="settings-summary-card">
        <SwitchRow
          title={t('settings.showSummaryCard')}
          value={summaryCard.enabled}
          onValueChange={(value) => setSummaryCardPreferences({ enabled: value })}
          testID="settings-summary-card-enabled-toggle"
        />

        {/* Live Preview using actual SummaryCard with real data */}
        <View style={styles.summaryCardPreview}>
          <SummaryCard
            heroMetric={summaryCardData.heroMetric}
            heroValue={summaryCardData.heroValue}
            heroLabel={summaryCardData.heroLabel}
            heroKeyColor={summaryCardData.heroKeyColor}
            heroZone={summaryCardData.heroZone}
            heroTrend={summaryCardData.heroTrend}
            heroAccessibilityLabel={summaryCardData.heroAccessibilityLabel}
            fitnessData={summaryCardData.fitnessData}
            fitnessDelta={summaryCardData.fitnessDelta}
            fitnessRiseDays={summaryCardData.fitnessRiseDays}
            fatigueData={summaryCardData.fatigueData}
            formData={summaryCardData.formData}
            formZoneData={summaryCardData.formZoneData}
            formTextData={summaryCardData.formTextData}
            hrvData={summaryCardData.hrvData}
            rhrData={summaryCardData.rhrData}
            hrvRead={summaryCardData.hrvRead}
            rhrRead={summaryCardData.rhrRead}
            showSparkline={summaryCardData.showSparkline}
            settingsPreview
            supportingMetrics={summaryCardData.supportingMetrics}
          />
        </View>

        {/* Supporting Metrics */}
        <SubsectionHeader
          icon="tune-variant"
          label={t('settings.supportingMetricsCount', {
            chosen: supporting.length,
            max: supportingMax,
          })}
        />

        <View style={[styles.summaryCardContainer, styles.chipSet]}>
          {supportingMetricChoices(summaryCard, supportingMax).map(({ id, selected, disabled }) => (
            <ToggleButton
              key={id}
              label={t(getMetricDefinition(id)?.labelKey as never)}
              selected={selected}
              disabled={disabled}
              onPress={() =>
                setSummaryCardPreferences({
                  supportingMetrics: selected
                    ? supporting.filter((metric) => metric !== id)
                    : [...supporting, id],
                })
              }
              testID={`settings-summary-card-metric-${id}`}
            />
          ))}
        </View>

        <RowDivider />
        {/* Hero Metric Picker - always visible */}
        <View style={styles.summaryCardContainer}>
          <SwitchRow
            inset="none"
            title={t('settings.showSparkline')}
            value={summaryCard.showSparkline}
            onValueChange={(value) => setSummaryCardPreferences({ showSparkline: value })}
            testID="settings-summary-card-sparkline-toggle"
          />
          <Text style={[styles.summaryCardLabel, isDark && settingsStyles.textLight]}>
            {t('settings.heroMetric')}
          </Text>
          <ToggleButtonRow
            value={summaryCard.heroMetric}
            onValueChange={(value) => {
              if (isHeroMetricId(value)) setSummaryCardPreferences({ heroMetric: value });
            }}
            options={HERO_METRICS.map((hero) => ({ value: hero, label: t(HERO_LABEL_KEYS[hero]) }))}
          />
        </View>
      </SettingsCard>
    </>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    // No horizontal inset: the card's own padding is the only space between the settings card's
    // edge and the plot, so the plot takes the settings card's width less that padding.
    summaryCardPreview: {
      paddingTop: spacing.sm,
    },
    chipSet: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      columnGap: spacing.sm,
      rowGap: spacing.md,
      paddingTop: spacing.sm,
    },
    summaryCardContainer: {
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.md,
    },
    summaryCardLabel: {
      ...typography.bodySmallBold,
      marginTop: spacing.sm,
      marginBottom: spacing.sm,
      color: colors.textPrimary,
    },
  });
