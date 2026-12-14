import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Button } from '@/shared/ui/Button';
import { chartHeight, spacing } from '@/theme';
import { ZoneHistogram, type ZoneBand } from '@/shared/charts';
import { ComponentErrorBoundary, ChartCard } from '@/shared/ui';
import { Txt } from '@/shared/ui/Txt';
import { formatDuration, formatDurationHuman } from '@/shared/format/format';

/**
 * A line under the header. One with `onPress` is a link to where the value is set,
 * and a plain string only qualifies the reference.
 */
export type ZoneTimeNote = string | { text: string; onPress: () => void };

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
  /** The seconds the engine totals across the bands; the time part of the subtitle is left out at zero */
  zoneSeconds?: number | undefined;
  /** Keep the end of the header clear of a map sheet's close control, for the card's first chart */
  leadsCard?: boolean | undefined;
  /** Lines under the header that qualify the reference, such as an assumed default */
  notes?: readonly ZoneTimeNote[] | undefined;
  /** The subtitle's label for the time spent in the zones */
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
  zoneSeconds = 0,
  leadsCard = false,
  notes,
  zoneTotalLabel,
  bands,
  formatRange,
  chartName,
}: ZoneTimeCardProps) {
  if (bands.length === 0) return null;

  const subtitle = [
    zoneSeconds > 0 ? zoneTotalLabel(formatDurationHuman(zoneSeconds)) : null,
    headerLabel,
  ]
    .filter((part): part is string => part != null && part !== '')
    .join(' · ');
  const histogram: ZoneBand[] = bands.map((band) => ({
    key: `Z${band.zone}`,
    label: `Z${band.zone}`,
    zone: band.zone,
    seconds: band.seconds,
    share: band.share,
    primary: formatDuration(band.seconds),
    full: formatDurationHuman(band.seconds),
    secondary: formatRange(band.min, band.max ?? null),
  }));

  return (
    <ComponentErrorBoundary part="chart" height={chartHeight.detail} debugName={chartName}>
      <View style={styles.container}>
        <ChartCard
          blockId={blockId}
          embedded
          title={title}
          subtitle={subtitle === '' ? undefined : subtitle}
          leadsSheet={leadsCard}
        >
          {notes != null && notes.length > 0 && (
            <View style={styles.notes}>
              {notes.map((note) =>
                typeof note === 'string' ? (
                  <Txt key={note} role="caption" tone="secondary">
                    {note}
                  </Txt>
                ) : (
                  <Button
                    key={note.text}
                    variant="ghost"
                    size="compact"
                    label={note.text}
                    onPress={note.onPress}
                  />
                )
              )}
            </View>
          )}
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
});
