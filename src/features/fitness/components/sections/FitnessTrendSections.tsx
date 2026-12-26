import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card } from '@/shared/ui';
import { ZoneDistributionChart } from '@/features/stats';
import type { SportFamily } from '@/shared/activity/sportCategories';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import { opacity, spacing, stroke } from '@/theme';
import { type TimeRange } from '@/features/wellness';
import type { ZoneDistribution } from '@/types';
import type { RangeCoverage } from 'veloqrs';

interface FitnessTrendSectionsProps {
  /** The families the library holds. */
  heldFamilies: readonly SportFamily[];
  /** The families chosen on the page, none meaning every sport. */
  chosenFamilies: readonly SportFamily[];
  timeRange: TimeRange;
  powerZones: ZoneDistribution[] | undefined;
  hrZones: ZoneDistribution[] | undefined;
  /** Whether the period the zone charts are captioned with was downloaded. */
  periodCoverage: RangeCoverage;
}

/** The Trends page's zones card: an open card titled in the card title role. */
export const FitnessTrendSections = React.memo(function FitnessTrendSections({
  heldFamilies,
  chosenFamilies,
  timeRange,
  powerZones,
  hrZones,
  periodCoverage,
}: FitnessTrendSectionsProps) {
  const { t } = useTranslation();
  // A sport's own cards show for a sport the library holds, once it is chosen or nothing is.
  const shows = (family: SportFamily) =>
    heldFamilies.includes(family) &&
    (chosenFamilies.length === 0 || chosenFamilies.includes(family));
  const cycling = shows('Ride');

  return (
    <>
      {/* Training Zones Section */}
      <View style={styles.frame}>
        <Card variant="flat" testID="fitness-section-zones" title={t('statsScreen.trainingZones')}>
          {cycling && (
            <View style={styles.zoneSection}>
              <ZoneDistributionChart
                testID="fitness-zones-power"
                data={powerZones}
                type="power"
                periodLabel={t(PERIOD_LABEL_KEYS.short[timeRange] as never)}
                coverage={periodCoverage}
              />
            </View>
          )}
          <View style={cycling ? styles.zoneSectionDivided : undefined}>
            <ZoneDistributionChart
              testID="fitness-zones-hr"
              data={hrZones}
              type="hr"
              periodLabel={t(PERIOD_LABEL_KEYS.short[timeRange] as never)}
              coverage={periodCoverage}
            />
          </View>
        </Card>
      </View>
    </>
  );
});

const styles = StyleSheet.create({
  frame: {
    marginBottom: spacing.sm,
  },
  zoneSection: {
    marginBottom: spacing.md,
  },
  zoneSectionDivided: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: stroke.hairline,
    borderTopColor: opacity.overlay.medium,
  },
});
