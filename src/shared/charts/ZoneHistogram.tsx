import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { colors, layout, spacing, typography, zoneColour } from '@/theme';
import { ABSENT, absentLabel } from '@/shared/format/absent';
import { formatPercent } from '@/shared/format';
import { denseExtent } from '@/shared/ui/DenseText';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';

import { ChartSurface } from './ChartSurface';
import { partsSummary, partsTable, withPeriod, type SummaryPart } from './chartSummary';

/** One bar of a zone histogram. */
export interface ZoneBand {
  key: string | number;
  label: string;
  /** The training zone, 1 to 7, which picks the bar's fill and the label's tone. */
  zone: number;
  /** Seconds in the zone, which set the bar's length against the longest zone. */
  seconds: number;
  /** The engine's whole-percent share of the time, printed as it is. */
  share: number;
  /** The time in zone as printed beside the bar. */
  primary?: string;
  /** The time in words, for the spoken summary, the table and the time's label; `primary` when absent. */
  full?: string;
  /** The zone's range, in secondary ink under the label. */
  secondary?: string;
}

interface ZoneHistogramProps {
  /** Names the chart in its spoken summary and its Show data sheet. */
  title: string;
  /** The period the bars cover, named under the title in the Show data sheet. */
  period?: string | undefined;
  bands: readonly ZoneBand[];
  testID?: string;
}

/** Column widths in ems of their own text: a zone and its range, a clock time, a share up to "100%". */
const NAME_EMS = 7.5;
const TIME_EMS = 4.2;
const PERCENT_EMS = 3;

/** A row's least height in dp. */
const ROW_MIN_HEIGHT = 24;

/** The shortest bar a zone with any time draws, so no time spent reads as none. */
const MIN_BAR_WIDTH = 2;

/** The header of the table's share column. */
const SHARE_HEADER = '%';

/**
 * One line a zone: its label and range, a bar, the time and the share. The longest zone fills the
 * bar's width and the rest are scaled to it, so short zones stay readable.
 */
export function ZoneHistogram({ title, period, bands, testID }: ZoneHistogramProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  // Each zone named in full with its time and share. A zone with no time is listed in the table
  // and left out of the sentence.
  const reading = useMemo(() => {
    const parts = bands.map((band): SummaryPart & { filled: boolean } => {
      const filled = band.seconds > 0;
      return {
        label: band.secondary != null ? `${band.label} ${band.secondary}` : band.label,
        value: filled ? (band.full ?? band.primary ?? ABSENT) : ABSENT,
        share: filled ? formatPercent(band.share) : undefined,
        filled,
      };
    });
    return {
      summary: partsSummary(
        title,
        parts.filter((part) => part.filled),
        t
      ),
      table: withPeriod(
        partsTable(title, t('charts.column.zone'), t('charts.column.time'), parts, SHARE_HEADER),
        period
      ),
    };
  }, [bands, title, period, t]);

  const longest = bands.reduce((most, band) => Math.max(most, band.seconds), 0);
  const barHeight = bands.length > 5 ? 14 : 16;

  return (
    <ChartSurface summary={reading.summary} table={reading.table} style={styles.plot}>
      <View testID={testID}>
        {bands.map((band) => {
          // Only a zone with no time reads as empty. One the engine rounds to a share of 0 still
          // prints that share and its time.
          const filled = band.seconds > 0;
          const share = filled ? formatPercent(band.share) : ABSENT;
          const length = longest > 0 ? (band.seconds / longest) * 100 : 0;
          const primary = filled ? (band.primary ?? ABSENT) : ABSENT;
          return (
            <Stack
              key={band.key}
              row
              align="center"
              style={styles.row}
              testID={`zone-row-${band.key}`}
            >
              <View testID={`zone-name-${band.key}`} style={styles.name}>
                <Txt role="captionBold" dense style={isDark ? styles.textOnDark : undefined}>
                  {band.label}
                </Txt>
                {band.secondary != null && (
                  <Txt role="caption" tone="secondary" dense style={styles.tabular}>
                    {band.secondary}
                  </Txt>
                )}
              </View>
              <View style={styles.barSlot}>
                <View
                  testID={`zone-bar-${band.key}`}
                  style={[
                    styles.bar,
                    {
                      height: barHeight,
                      width: `${Math.min(length, 100)}%`,
                      minWidth: filled ? MIN_BAR_WIDTH : 0,
                      backgroundColor: zoneColour(band.zone, isDark),
                    },
                  ]}
                />
              </View>
              <Txt
                role="metricValue"
                dense
                style={[styles.time, isDark && styles.textOnDark]}
                accessibilityLabel={absentLabel(filled ? (band.full ?? primary) : primary, t)}
              >
                {primary}
              </Txt>
              <Txt
                role="caption"
                tone="secondary"
                dense
                style={styles.percent}
                accessibilityLabel={absentLabel(share, t)}
              >
                {share}
              </Txt>
            </Stack>
          );
        })}
      </View>
    </ChartSurface>
  );
}

const styles = StyleSheet.create({
  // The rows set their own height, so the surface is sized by them rather than filling.
  plot: {
    flex: 0,
  },
  // One line a zone: it grows with large text rather than clipping, the range wrapping under the label.
  // The row carries no vertical padding, so its time line sits inside the minimum height and the
  // minimum sets the pitch.
  row: {
    minHeight: ROW_MIN_HEIGHT,
    gap: spacing.xsPlus,
  },
  // The zone's label and range share a line, the range wrapping under the label at large text.
  // The zone is named in text colour beside its fill, never in the fill's colour.
  name: {
    width: denseExtent(typography.caption.fontSize, NAME_EMS),
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  textOnDark: {
    color: colors.textOnFill,
  },
  barSlot: {
    flex: 1,
    justifyContent: 'center',
  },
  bar: {
    borderRadius: layout.borderRadiusXs,
  },
  time: {
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    width: denseExtent(typography.metricValue.fontSize, TIME_EMS),
  },
  percent: {
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    width: denseExtent(typography.caption.fontSize, PERCENT_EMS),
  },
});
