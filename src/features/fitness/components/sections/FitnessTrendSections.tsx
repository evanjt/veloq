import React, { useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card, ToggleButton } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { FfiTotalsBucket } from 'veloqrs';
import { ZoneDistributionChart } from '@/features/stats';
import type { SportFamily } from '@/shared/activity/sportCategories';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import { spacing } from '@/theme';
import { type TimeRange } from '@/features/wellness';
import type { ZoneRead, ZoneSeriesBar } from '../../hooks/useZoneDistribution';
import type { VolumeSpan } from '../../lib/volumeView';
import { ZoneTimeBars } from '../ZoneTimeBars';
import type { FfiSportHeld, RangeCoverage } from 'veloqrs';

interface FitnessTrendSectionsProps {
  /** The families the library holds. */
  heldFamilies: readonly SportFamily[];
  /** What the library has ever held, which decides the zones the card can offer. */
  sportHeld: readonly FfiSportHeld[];
  /** The families chosen on the page, none meaning every sport. */
  chosenFamilies: readonly SportFamily[];
  timeRange: TimeRange;
  powerRead: ZoneRead;
  hrRead: ZoneRead;
  /** The volume card's span, whose bars the zone bars sit under. */
  volumeSpan: VolumeSpan | undefined;
  /** Whether the period the zone charts are captioned with was downloaded. */
  periodCoverage: RangeCoverage;
  /** True while a scrub runs, which holds the page still. */
  onInteractionChange: (active: boolean) => void;
}

type ZoneBasis = 'power' | 'hr';

const NO_BARS: ZoneSeriesBar[] = [];

/**
 * The Trends page's zones card: time in each zone bar by bar under the volume bars, then the
 * range's rows, or the chosen bar's. Power or heart rate is a switch only when both were ever held.
 */
export const FitnessTrendSections = React.memo(function FitnessTrendSections({
  heldFamilies,
  sportHeld,
  chosenFamilies,
  timeRange,
  powerRead,
  hrRead,
  volumeSpan,
  periodCoverage,
  onInteractionChange,
}: FitnessTrendSectionsProps) {
  const { t } = useTranslation();
  // A sport's own cards show for a sport the library holds, once it is chosen or nothing is.
  const shows = (family: SportFamily) =>
    heldFamilies.includes(family) &&
    (chosenFamilies.length === 0 || chosenFamilies.includes(family));
  // Power zones need a meter that has been read, heart rate zones a strap.
  const powerHeld =
    shows('Ride') && sportHeld.some((sport) => sport.sport === 'Ride' && sport.power);
  const hrHeld = sportHeld.some((sport) => sport.heartRate);
  const both = powerHeld && hrHeld;
  const [chosenBasis, setBasis] = useState<ZoneBasis>('power');
  const basis: ZoneBasis = both ? chosenBasis : powerHeld ? 'power' : 'hr';
  const read = basis === 'power' ? powerRead : hrRead;
  const [selected, setSelected] = useState(-1);

  // One zone bar under each volume bar, a bar with no time kept as zeros.
  const bars = useMemo(() => {
    if (!volumeSpan) return NO_BARS;
    const zones = Math.max(0, ...read.series.map((bar) => bar.seconds.length));
    const byDay = new Map(read.series.map((bar) => [bar.startDay, bar]));
    return volumeSpan.bars.map(
      (bar) =>
        byDay.get(bar.startDay) ?? {
          startDay: bar.startDay,
          seconds: new Array<number>(zones).fill(0),
          shares: new Array<number>(zones).fill(0),
        }
    );
  }, [volumeSpan, read.series]);
  const bar = bars[selected];

  // A chosen bar keeps the range's rows, its figures in place of theirs.
  const rows = useMemo(() => {
    if (!bar || !read.rows) return read.rows;
    return read.rows.map((row, index) => ({
      ...row,
      seconds: bar.seconds[index] ?? 0,
      share: bar.shares[index] ?? 0,
    }));
  }, [bar, read.rows]);

  const title = t('statsScreen.trainingZones');
  const allSports = basis === 'hr' && chosenFamilies.length !== 1;

  return (
    <>
      {/* Training Zones Section */}
      <View style={styles.frame}>
        <Card
          variant="flat"
          testID="fitness-section-zones"
          title={title}
          {...(both
            ? {
                titleAccessory: (
                  <View style={styles.switch}>
                    {(['power', 'hr'] as const).map((value) => (
                      <ToggleButton
                        key={value}
                        testID={`fitness-zones-basis-${value}`}
                        label={t(value === 'power' ? 'stats.powerZones' : 'stats.heartRateZones')}
                        selected={basis === value}
                        onPress={() => {
                          setBasis(value);
                          setSelected(-1);
                        }}
                      />
                    ))}
                  </View>
                ),
              }
            : {})}
        >
          {bars.length > 0 && (
            <View style={styles.zoneSection}>
              <ZoneTimeBars
                testID="fitness-zones-bars"
                title={title}
                bars={bars}
                days={volumeSpan?.bucket === FfiTotalsBucket.Day}
                selected={selected}
                onSelect={setSelected}
                onInteractionChange={onInteractionChange}
              />
            </View>
          )}
          <ZoneDistributionChart
            testID={`fitness-zones-${basis}`}
            data={rows}
            type={basis}
            periodLabel={t(PERIOD_LABEL_KEYS.short[timeRange] as never)}
            coverage={periodCoverage}
          />
          {allSports ? (
            <Txt role="caption" tone="secondary" testID="fitness-zones-caption">
              {t('statsScreen.zonesAcrossSports')}
            </Txt>
          ) : null}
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
  switch: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
});
