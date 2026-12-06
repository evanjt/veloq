import React from 'react';
import { View, StyleSheet } from 'react-native';
import { spacing } from '@/theme';
import { ZoneHistogram, type ZoneBand } from '@/shared/charts';
import { ComponentErrorBoundary, ChartCard } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { formatDurationHuman } from '@/shared/format/format';

/** One zone as the engine resolved it, in the unit the card's formatter prints. */
interface ZoneTimeBand {
  zone: number;
  min: number;
  /** Absent for an open top zone */
  max?: number | undefined;
  seconds: number;
  /** The engine's whole-percent share, the bands' shares totalling 100 */
  share: number;
}

interface ZoneTimeCardProps {
  /** The card's stable identity, from which its test ids derive */
  blockId: string;
  title: string;
  /** The reference the bands are drawn against, already formatted with its unit */
  headerLabel?: string | undefined;
  /** Lines under the header that qualify the reference, such as an assumed default */
  notes?: readonly string[] | undefined;
  /** The totals line's label for the time spent in the zones */
  zoneTotalLabel: (duration: string) => string;
  bands: readonly ZoneTimeBand[];
  /** The range a zone covers with its unit once, the upper edge null for an open top zone */
  formatRange: (min: number, max: number | null) => string;
  chartName: string;
}

/** Time in each zone of one activity, with the range each zone covers. */
export function ZoneTimeCard({
  blockId,
  title,
  headerLabel,
  notes,
  zoneTotalLabel,
  bands,
  formatRange,
  chartName,
}: ZoneTimeCardProps) {
  if (bands.length === 0) return null;

  const zoneTotal = bands.reduce((total, band) => total + band.seconds, 0);
  const histogram: ZoneBand[] = bands.map((band) => ({
    key: `Z${band.zone}`,
    label: `Z${band.zone}`,
    zone: band.zone,
    seconds: band.seconds,
    share: band.share,
    primary: formatDurationHuman(band.seconds),
    secondary: formatRange(band.min, band.max ?? null),
  }));

  return (
    <ComponentErrorBoundary part="chart" height={200} debugName={chartName}>
      <View style={styles.container}>
        <ChartCard
          blockId={blockId}
          embedded
          title={title}
          accessory={
            headerLabel != null ? (
              <Txt role="caption" tone="secondary">
                {headerLabel}
              </Txt>
            ) : null
          }
        >
          {notes != null && notes.length > 0 && (
            <View style={styles.notes}>
              {notes.map((note) => (
                <Txt key={note} role="caption" tone="secondary">
                  {note}
                </Txt>
              ))}
            </View>
          )}
          <View style={styles.totalsRow}>
            <Txt role="caption" tone="secondary">
              {zoneTotalLabel(formatDurationHuman(zoneTotal))}
            </Txt>
          </View>
          <ZoneHistogram title={title} bands={histogram} />
        </ChartCard>
      </View>
    </ComponentErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: spacing.sm,
  },
  notes: {
    marginBottom: spacing.sm,
  },
  totalsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
});
