import React, { useState, useCallback, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { runWhenIdle } from '@/shared/async/runWhenIdle';
import { navigateTo } from '@/shared/app/navigation';
import { useTheme } from '@/shared/app';
import {
  Dot,
  Shimmer,
  SkeletonGroup,
  SkeletonLine,
  Stack,
  TextSeparator,
  PressTarget,
} from '@/shared/ui';
import {
  colors,
  controlHeight,
  darkColors,
  iconSize,
  layers,
  layout,
  spacing,
  typography,
} from '@/theme';
import {
  EDGE_INSET,
  fitnessSparklineHeight,
  SummaryCardSparkline,
  SPARKLINE_MIN_DAYS,
  type ScrubValues,
} from './SummaryCardSparkline';
import { SummaryCardPeriodButton, PERIOD_CAPTION_LINE } from './SummaryCardPeriodButton';

import { drawsRhr, hrvSparklineHeight, SummaryCardHRVSparkline } from './SummaryCardHRVSparkline';
import { Card } from '@/shared/ui/Card';
import { StatTile, statValueRole } from '@/shared/ui/StatTile';
import { useMeasuredWidth } from '@/shared/charts';
import { useTranslation } from 'react-i18next';
import { BestEffortsHeaderButton, type FormZone } from '@/features/fitness';
import { BEST_EFFORTS_DEFAULT_PERIOD } from '@/features/stats';
import type { SpanPeriod } from '@/shared/app/period';
import { summaryFormZoneColor, summarySeriesColor } from '@/features/home/lib/summaryMetricColour';
import type { TrendGlyph } from '@/shared/format/trend';
import type { SupportingMetric as HookSupportingMetric } from '@/features/home/hooks/useSummaryCardData';
import { changeWords, formatSignedChange, isLongPeriod } from '../lib/fitnessChange';
import type { PlotScale } from '../lib/plotScale';
import { ABSENT, absentLabel } from '@/shared/format/absent';

// The fitness plot reserves its top caption line for the button, in line with its ends.
const FITNESS_BUTTON_AT = { top: 0, right: EDGE_INSET };
// The HRV rows have no caption line, so the button sits on the line above them.
const HRV_BUTTON_AT = { top: -PERIOD_CAPTION_LINE, right: spacing.xxs };

const SKELETON_HERO_WIDTH = 38;
const SKELETON_LABEL_WIDTH = 56;
const SKELETON_SUBLINE_WIDTH = 120;
const SKELETON_METRIC_WIDTH = 64;

/**
 * Supporting metric displayed in the bottom row of SummaryCard. The card takes the hook's
 * declaration with its name and accessibility label optional: the skeleton, the settings
 * preview and the tests pass partial data.
 */
type SupportingMetric = Omit<HookSupportingMetric, 'name' | 'accessibilityLabel'> &
  Partial<Pick<HookSupportingMetric, 'name' | 'accessibilityLabel'>>;

/**
 * The last day of a series, as the absent mark when that day carries an earlier day's value
 * rather than a reading of its own. Each series is indexed by its own length.
 */
function latestReading(
  series: number[] | undefined,
  read: boolean[] | undefined
): number | typeof ABSENT | undefined {
  if (!series || series.length === 0) return undefined;
  const last = series.length - 1;
  return read?.[last] === false ? ABSENT : series[last];
}

/**
 * Props for the SummaryCard component
 */
export interface SummaryCardProps {
  // Hero metric data
  heroMetric?: string | undefined;
  heroValue: number | string;
  heroLabel: string;
  /** The colour of the key dot beside the hero value; no dot without one. */
  heroKeyColor?: string | undefined;
  heroZone?: string | undefined;
  heroTrend?: TrendGlyph | undefined;
  /** The same for the hero, read when it draws its number and arrow alone. */
  heroAccessibilityLabel?: string | undefined;
  onHeroPress?: (() => void) | undefined;

  // Sparkline data (30 days) - fitness line + fatigue line + form zone bar
  fitnessData?: number[] | undefined;
  /** Last plotted fitness minus the first, from the engine. */
  fitnessDelta?: number | null | undefined;
  /** Indices into `fitnessData` of the days fitness rose, from the engine. */
  fitnessRiseDays?: number[] | undefined;
  fatigueData?: number[] | undefined;
  /** Beside `fitnessData` and `fatigueData`, to one decimal, for drawing the lines. */
  fitnessLine?: number[] | undefined;
  fatigueLine?: number[] | undefined;
  /** The engine's limits for each plot. */
  fitnessScale?: PlotScale | undefined;
  fatigueScale?: PlotScale | undefined;
  /** Draws fatigue in a lane of its own under fitness, from the athlete's setting. */
  showFatigueLine?: boolean | undefined;
  /** The period the plot covers, which names its change. A month when absent. */
  period?: SpanPeriod | undefined;
  /** A press on the period button steps the period. Absent, the period is a label. */
  onPeriodPress?: (() => void) | undefined;
  formData?: number[] | undefined;
  /** Beside `formData`: the engine's zone and printed text for each day's form. */
  formZoneData?: (FormZone | null)[] | undefined;
  formTextData?: (string | null)[] | undefined;
  // HRV sparkline data - HRV line + RHR line
  hrvData?: number[] | undefined;
  rhrData?: number[] | undefined;
  /** Whether each HRV and RHR day had a reading of its own, beside the series. */
  hrvRead?: boolean[] | undefined;
  rhrRead?: boolean[] | undefined;
  showSparkline: boolean;
  /** The settings preview: the sparklines take no scrub or tap. */
  settingsPreview?: boolean | undefined;
  /** Whether a best effort is new, from the engine: the trophy draws gold and shining. */
  hasNewBestEfforts?: boolean | undefined;

  // Supporting metrics (max 4)
  supportingMetrics: SupportingMetric[];
}

/**
 * Summary card for the home screen hero section.
 *
 * Layout:
 * ┌──────────────────────────────────────────────────────────┐
 * │  +13  Form · Fresh                                       │
 * │                                                          │
 * │  ▁▂▃▅▇▆▅▃▂▁▂▃▅▆▇▅▃▂▁▃▅▆▇▆▅▃▂▁  30d                   │
 * │  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━                   │
 * │                                                          │
 * │  Fitness 26↓  ·  FTP 155  ·  Week 1.6h  ·  Weight 72kg │
 * └──────────────────────────────────────────────────────────┘
 */
export const SummaryCard = React.memo(function SummaryCard({
  heroMetric = 'fitness',
  heroValue,
  heroLabel,
  heroKeyColor,
  heroZone,
  heroTrend,
  heroAccessibilityLabel,
  onHeroPress,
  fitnessData,
  fitnessDelta,
  fitnessRiseDays,
  fatigueData,
  fitnessLine,
  fatigueLine,
  fitnessScale,
  fatigueScale,
  showFatigueLine = false,
  period = '1m',
  onPeriodPress,
  formData,
  formZoneData,
  formTextData,
  hrvData,
  rhrData,
  hrvRead,
  rhrRead,
  showSparkline,
  settingsPreview = false,
  hasNewBestEfforts = false,
  supportingMetrics,
}: SummaryCardProps) {
  const { t } = useTranslation();
  // The sparkline row fills the card, so its width is the card's inner width.
  const { width: sparklineWidth, onLayout: onSparklineLayout } = useMeasuredWidth();
  const { isDark } = useTheme();
  const [scrubValues, setScrubValues] = useState<ScrubValues | null>(null);
  const [sparklinesReady, setSparklinesReady] = useState(false);
  useEffect(() => {
    return runWhenIdle(() => setSparklinesReady(true));
  }, []);

  const handleScrub = useCallback((values: ScrubValues | null) => {
    setScrubValues(values);
  }, []);

  // Which sparkline the card holds. Its row and the hero's layout are settled
  // from the first frame, and only the plot waits for the first idle moment,
  // so drawing it moves nothing. The series a sparkline needs are carried on
  // the flag rather than checked again at the call site, so the plot cannot be
  // reached without them.
  const isHrvMode = heroMetric === 'hrv';
  const isFormMode = heroMetric === 'form';
  const fitnessSparkline =
    showSparkline &&
    !isHrvMode &&
    fitnessData &&
    formData &&
    fitnessData.length >= SPARKLINE_MIN_DAYS &&
    formData.length >= SPARKLINE_MIN_DAYS
      ? {
          fitness: fitnessData,
          form: formData,
          // A read that stated no zones or texts draws the lines and no bar.
          zones: formZoneData ?? [],
          texts: formTextData ?? [],
        }
      : null;
  const hrvSparkline =
    showSparkline && isHrvMode && hrvData && hrvData.length >= SPARKLINE_MIN_DAYS ? hrvData : null;

  const fitnessChange = formatSignedChange(fitnessDelta);
  const longPeriod = isLongPeriod(period);
  const periodButton = (at: { top: number; right: number }) => (
    <SummaryCardPeriodButton
      period={period}
      onPress={settingsPreview ? undefined : onPeriodPress}
      style={at}
    />
  );

  // Text is never set in a series colour: a value is primary ink, a label
  // secondary, and a series value carries a key dot in the colour of its line.
  const valueInk = isDark ? darkColors.textPrimary : colors.textPrimary;
  const labelInk = isDark ? darkColors.textSecondary : colors.textSecondary;
  const fitnessKey = summarySeriesColor('fitness', isDark);
  const fatigueKey = summarySeriesColor('fatigue', isDark);
  const hrvKey = summarySeriesColor('hrv', isDark);
  const rhrKey = summarySeriesColor('rhr', isDark);

  // Current fitness sparkline values (latest or scrubbed)
  const lastIdx = fitnessData ? fitnessData.length - 1 : 0;
  const currentFitness = scrubValues ? scrubValues.fitness : (fitnessData?.[lastIdx] ?? 0);
  const currentFatigue = scrubValues ? scrubValues.fatigue : (fatigueData?.[lastIdx] ?? null);
  const currentFormZone = scrubValues ? scrubValues.formZone : (formZoneData?.[lastIdx] ?? null);
  const currentFormText = scrubValues ? scrubValues.formText : (formTextData?.[lastIdx] ?? null);
  const currentFormKey = currentFormZone
    ? summaryFormZoneColor(currentFormZone, isDark)
    : undefined;
  const displayValue =
    scrubValues !== null
      ? isHrvMode
        ? (scrubValues.hrv ?? heroValue)
        : isFormMode
          ? (scrubValues.formText ?? ABSENT)
          : scrubValues.fitness
      : heroValue;
  const displayKey =
    scrubValues !== null
      ? isHrvMode
        ? hrvKey
        : isFormMode
          ? currentFormKey
          : fitnessKey
      : heroKeyColor;
  const formattedHeroValue = String(displayValue);

  // Current HRV sparkline values (latest or scrubbed). A day with no reading of its own,
  // scrubbed or today, reads the absent mark, not the value the line carries over it from
  // an earlier day.
  const latestHrv = latestReading(hrvData, hrvRead);
  const latestRhr = latestReading(rhrData, rhrRead);
  const currentHrv = scrubValues
    ? scrubValues.hrv === null
      ? ABSENT
      : (scrubValues.hrv ?? latestHrv ?? 0)
    : (latestHrv ?? 0);
  const currentRhr = scrubValues
    ? scrubValues.rhr === null
      ? ABSENT
      : (scrubValues.rhr ?? null)
    : (latestRhr ?? null);

  return (
    <View>
      <Card variant="raised" padding="none">
        <View style={styles.cardContent}>
          {/* Scrub date label - top right of card */}
          {scrubValues ? (
            <Text style={[styles.scrubDate, { color: labelInk }]}>{scrubValues.dateLabel}</Text>
          ) : null}

          {/* Top row: Hero value + zone */}
          <Stack row gap="sm">
            {/* Hero metric - tappable */}
            {/* press-area: the hero metric, a number and its sparkline */}
            <PressTarget
              accessibilityRole={onHeroPress ? 'button' : undefined}
              // Only the plain hero is one number and its arrow; a sparkline
              // hero reads several numbers, each its own text.
              accessibilityLabel={
                fitnessSparkline || hrvSparkline ? undefined : heroAccessibilityLabel
              }
              testID="summary-card-hero"
              style={styles.heroSection}
              onPress={onHeroPress}
              disabled={!onHeroPress}
            >
              {fitnessSparkline ? (
                <View>
                  <View style={styles.heroValueRow}>
                    {isFormMode ? (
                      currentFormKey ? (
                        <Dot testID="summary-card-key-form" color={currentFormKey} />
                      ) : null
                    ) : (
                      <Dot testID="summary-card-key-fitness" color={fitnessKey} />
                    )}
                    <Text style={[styles.heroValueFixed, { color: valueInk }]}>
                      {isFormMode ? (currentFormText ?? ABSENT) : currentFitness}
                    </Text>
                    <Text style={[styles.heroLabel, { color: labelInk }]}>
                      {t(isFormMode ? 'metrics.form' : 'metrics.fitness')}
                    </Text>
                    {!isFormMode && !scrubValues && fitnessChange !== null && (
                      <Text
                        testID="summary-card-fitness-change"
                        accessibilityHint={t('summaryCardChange.rule')}
                        style={[styles.heroSubText, { color: labelInk }]}
                      >
                        {changeWords(t, fitnessChange, fitnessSparkline.fitness.length, period)}
                      </Text>
                    )}
                  </View>
                  <View style={styles.heroSubLine}>
                    {isFormMode ? (
                      <Text style={[styles.heroSubText, { color: labelInk }]}>
                        {currentFormZone ? t(`formZones.${currentFormZone}`) : ''}
                      </Text>
                    ) : null}
                    {!isFormMode && currentFatigue !== null && (
                      <View style={styles.keyedValue}>
                        <Dot testID="summary-card-key-fatigue" color={fatigueKey} />
                        <Text style={[styles.heroSubText, { color: labelInk }]}>
                          <Text style={[styles.figure, { color: valueInk }]}>{currentFatigue}</Text>{' '}
                          {t('metrics.fatigue')}
                        </Text>
                      </View>
                    )}
                    {!isFormMode && (
                      <View style={styles.keyedValue}>
                        {currentFormKey ? (
                          <Dot testID="summary-card-key-form" color={currentFormKey} />
                        ) : null}
                        <Text style={[styles.heroSubText, { color: labelInk }]}>
                          <Text style={[styles.figure, { color: valueInk }]}>
                            {currentFormText ?? ''}
                          </Text>{' '}
                          {currentFormZone ? t(`formZones.${currentFormZone}`) : ''}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              ) : hrvSparkline ? (
                <View style={styles.heroValueRow}>
                  <Dot testID="summary-card-key-hrv" color={hrvKey} />
                  <Text
                    testID="summary-card-hrv-value"
                    style={[styles.heroValueFixed, { color: valueInk }]}
                    accessibilityLabel={absentLabel(String(currentHrv), t)}
                  >
                    {currentHrv}
                    {typeof currentHrv === 'number' ? (
                      <Text style={styles.heroUnit}> {t('units.ms')}</Text>
                    ) : null}
                  </Text>
                  <Text style={[styles.heroLabel, { color: labelInk }]}>{heroLabel}</Text>
                  {currentRhr !== null && (
                    <>
                      <Dot testID="summary-card-key-rhr" color={rhrKey} />
                      <Text
                        testID="summary-card-rhr-value"
                        style={[styles.secondaryValueFixed, { color: valueInk }]}
                        accessibilityLabel={absentLabel(String(currentRhr), t)}
                      >
                        {currentRhr}
                        {typeof currentRhr === 'number' ? (
                          <Text style={styles.secondaryUnit}> {t('units.bpm')}</Text>
                        ) : null}
                      </Text>
                      <Text style={[styles.secondaryLabel, { color: labelInk }]}>
                        {t('metrics.rhr')}
                      </Text>
                    </>
                  )}
                </View>
              ) : (
                <View style={styles.heroValueRow}>
                  {displayKey ? <Dot testID="summary-card-key-hero" color={displayKey} /> : null}
                  <Text style={[styles.heroValue, { color: valueInk }]}>
                    {formattedHeroValue}
                    {isHrvMode && typeof displayValue === 'number' ? (
                      <Text style={styles.heroUnit}> {t('units.ms')}</Text>
                    ) : null}
                    {!scrubValues && heroTrend ? (
                      <Text style={styles.heroTrend}>{heroTrend}</Text>
                    ) : null}
                  </Text>
                  <Text style={[styles.heroLabel, { color: labelInk }]}>{heroLabel}</Text>
                  {isFormMode && heroZone ? (
                    <Text style={[styles.heroSubText, { color: labelInk }]}>{heroZone}</Text>
                  ) : null}
                </View>
              )}
            </PressTarget>
            {/* The trophy sits outside the hero's press target. The scrub date is drawn at the
                same corner, so the trophy is hidden, not removed, while a scrub is held. */}
            {settingsPreview ? null : (
              <View
                style={[
                  styles.bestEffortsSlot,
                  styles.bestEfforts,
                  scrubValues ? styles.bestEffortsHidden : null,
                ]}
                pointerEvents={scrubValues ? 'none' : 'auto'}
                importantForAccessibility={scrubValues ? 'no-hide-descendants' : 'auto'}
              >
                <BestEffortsHeaderButton
                  testID="summary-card-best-efforts-button"
                  period={BEST_EFFORTS_DEFAULT_PERIOD}
                  isNew={hasNewBestEfforts}
                  compact
                />
              </View>
            )}
          </Stack>

          {/* Sparkline row - fitness or HRV depending on hero metric */}
          {fitnessSparkline ? (
            <View
              testID="summary-card-sparkline"
              style={styles.sparklineRow}
              onLayout={onSparklineLayout}
            >
              {sparklinesReady ? (
                <SummaryCardSparkline
                  fitnessData={fitnessSparkline.fitness}
                  fatigueData={fatigueData}
                  fitnessLine={fitnessLine}
                  fatigueLine={fatigueLine}
                  fitnessScale={fitnessScale}
                  fatigueScale={fatigueScale}
                  showFatigueLane={showFatigueLine}
                  riseDays={longPeriod ? undefined : fitnessRiseDays}
                  joinZones={longPeriod}
                  formData={fitnessSparkline.form}
                  formZoneData={fitnessSparkline.zones}
                  formTextData={fitnessSparkline.texts}
                  width={sparklineWidth}
                  onScrub={settingsPreview ? undefined : handleScrub}
                  onTap={settingsPreview ? undefined : onHeroPress}
                />
              ) : (
                <View style={{ height: fitnessSparklineHeight(showFatigueLine) }} />
              )}
              {periodButton(FITNESS_BUTTON_AT)}
            </View>
          ) : null}
          {hrvSparkline ? (
            <View
              testID="summary-card-hrv-sparkline"
              style={styles.sparklineRow}
              onLayout={onSparklineLayout}
            >
              {sparklinesReady ? (
                <SummaryCardHRVSparkline
                  hrvData={hrvSparkline}
                  rhrData={rhrData}
                  hrvRead={hrvRead}
                  rhrRead={rhrRead}
                  period={period}
                  width={sparklineWidth}
                  onScrub={settingsPreview ? undefined : handleScrub}
                  onTap={settingsPreview ? undefined : onHeroPress}
                />
              ) : (
                <View style={{ height: hrvSparklineHeight(drawsRhr(hrvSparkline, rhrData)) }} />
              )}
              {periodButton(HRV_BUTTON_AT)}
            </View>
          ) : null}

          {/* Supporting metrics row - each metric tappable */}
          <View testID="summary-card-supporting" style={styles.supportingRow}>
            {supportingMetrics.slice(0, 4).map((metric, index) => (
              <React.Fragment key={metric.id}>
                {index > 0 && (
                  <TextSeparator
                    style={[styles.metricDivider, isDark && styles.metricDividerDark]}
                  />
                )}
                <StatTile
                  testID={`summary-card-metric-${index}`}
                  layout="row"
                  size="sm"
                  chartText
                  label={metric.label}
                  value={metric.value}
                  unit={metric.unit}
                  delta={
                    metric.trend ? { glyph: metric.trend, tone: 'neutral', spoken: '' } : undefined
                  }
                  accessibilityLabel={metric.accessibilityLabel}
                  minHeight={layout.minTapTarget}
                  onPress={() => navigateTo(metric.navigationTarget)}
                />
              </React.Fragment>
            ))}
          </View>
        </View>
      </Card>
    </View>
  );
});

interface SummaryCardSkeletonProps {
  heroMetric: string;
  /** Whether the card will hold a sparkline, from the athlete's setting. */
  showSparkline: boolean;
  /** Whether the sparkline row holds the fatigue lane. */
  showFatigueLine?: boolean | undefined;
  /** How many supporting metrics the card will show. */
  supportingCount: number;
}

/**
 * The summary card while the startup read is outstanding, in the card's own
 * containers: the hero line, and under a fitness or form hero with a sparkline
 * its second line, the sparkline's row and the supporting metrics, so the card
 * that replaces it lands in the same box.
 */
export function SummaryCardSkeleton({
  heroMetric,
  showSparkline,
  showFatigueLine = false,
  supportingCount,
}: SummaryCardSkeletonProps) {
  const { isDark } = useTheme();
  const isHrvMode = heroMetric === 'hrv';
  const sparklineHeight = !showSparkline
    ? null
    : isHrvMode
      ? hrvSparklineHeight(true)
      : fitnessSparklineHeight(showFatigueLine);
  const metricCount = Math.min(supportingCount, 4);
  return (
    <SkeletonGroup testID="summary-card-skeleton">
      <Card variant="raised" padding="none">
        <View style={styles.cardContent}>
          <Stack row gap="sm">
            <View style={styles.heroSection}>
              <View style={styles.heroValueRow}>
                <SkeletonLine text={styles.heroValueFixed} width={SKELETON_HERO_WIDTH} />
                <SkeletonLine text={styles.heroLabel} width={SKELETON_LABEL_WIDTH} />
              </View>
              {showSparkline && !isHrvMode ? (
                <View style={styles.heroSubLine}>
                  <SkeletonLine text={styles.heroSubText} width={SKELETON_SUBLINE_WIDTH} />
                </View>
              ) : null}
            </View>
            <View
              testID="summary-card-best-efforts-placeholder"
              style={[styles.bestEffortsSlot, styles.bestEffortsPlaceholder]}
            />
          </Stack>
          {sparklineHeight !== null ? (
            <View style={styles.sparklineRow}>
              <Shimmer height={sparklineHeight} />
            </View>
          ) : null}
          <View style={styles.supportingRow}>
            {Array.from({ length: metricCount }, (_, index) => (
              <React.Fragment key={index}>
                {index > 0 && (
                  <TextSeparator
                    style={[styles.metricDivider, isDark && styles.metricDividerDark]}
                  />
                )}
                <View style={styles.supportingMetric}>
                  <SkeletonLine text={styles.metricLine} width={SKELETON_METRIC_WIDTH} />
                </View>
              </React.Fragment>
            ))}
          </View>
        </View>
      </Card>
    </SkeletonGroup>
  );
}

const styles = StyleSheet.create({
  cardContent: {
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.md,
  },

  // Scrub date - top right corner
  scrubDate: {
    ...typography.caption,
    position: 'absolute',
    top: spacing.xs,
    right: spacing.md,
    zIndex: layers.raised,
  },

  // Top row - hero inline

  // The trophy's compact square, drawn in the hero's first line: its centre sits on the line's
  // centre, and its glyph ends on the content edge the sparkline ends on. The 48 dp target is
  // hit slop. The skeleton's placeholder takes the same slot, so loading does not move the hero.
  bestEffortsSlot: {
    marginTop: (typography.statsValueLarge.lineHeight - controlHeight.buttonSm) / 2,
    marginEnd: -(controlHeight.buttonSm - iconSize.sm) / 2,
  },
  bestEfforts: {
    alignSelf: 'flex-start',
  },
  bestEffortsPlaceholder: {
    width: controlHeight.buttonSm,
    height: controlHeight.buttonSm,
  },
  bestEffortsHidden: {
    opacity: 0,
  },

  // Hero section - inline horizontal
  // The hero takes the row's width, and its rows wrap so large
  // text drops the change line below the value rather than past the card.
  heroSection: {
    flex: 1,
    justifyContent: 'center',
  },
  heroValueRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  heroSubLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: 0,
  },
  // A key dot and the value it keys. The pair wraps and shrinks inside the
  // line, so large text drops the words below the dot rather than past the card.
  keyedValue: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    flexShrink: 1,
    alignItems: 'center',
    gap: spacing.xs,
  },
  heroSubText: {
    ...typography.caption,
  },
  heroValue: {
    ...typography.statsValueLarge,
  },
  heroValueFixed: {
    ...typography.statsValueLarge,
    // The width holds while scrubbing, and the slack falls after the digits, not before them.
    minWidth: 38,
    textAlign: 'left' as const,
  },
  figure: {
    ...typography.captionBold,
  },
  secondaryValueFixed: {
    ...typography.bodyBold,
    minWidth: 30,
    textAlign: 'left' as const,
    flexShrink: 1,
  },
  secondaryLabel: {
    ...typography.caption,
    flexShrink: 1,
  },
  heroUnit: {
    ...typography.caption,
    letterSpacing: 0,
  },
  secondaryUnit: {
    ...typography.caption,
    letterSpacing: 0,
  },
  heroTrend: {
    ...typography.bodyBold,
    marginLeft: spacing.xxs,
  },
  heroLabel: {
    ...typography.caption,
  },
  // Sparkline - own row, full width
  // The plot draws its newest day at the right in every layout direction, so the period button
  // that sits at that end is laid out left to right with it.
  sparklineRow: {
    marginTop: spacing.xs,
    direction: 'ltr',
  },
  // Supporting metrics row. The metrics fill the row's height rather than
  // reaching it through slop, which would take the sparkline's taps above them.
  supportingRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
  // The skeleton's stand-in for a supporting tile: its height and its value line.
  supportingMetric: {
    justifyContent: 'center',
    minHeight: layout.minTapTarget,
  },
  metricLine: {
    ...typography[statValueRole('sm')],
  },
  metricDivider: {
    ...typography.caption,
    color: colors.textSecondary,
    marginHorizontal: spacing.xs,
  },
  metricDividerDark: {
    color: darkColors.textSecondary,
  },
});
