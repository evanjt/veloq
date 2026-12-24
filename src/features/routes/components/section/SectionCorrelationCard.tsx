/**
 * How each recorded wellness variable relates to attempt speed on one section, per direction.
 * The engine computes every figure, its order and which rows are movers, Holm-adjusted across the
 * direction's family; this draws them and states no cause.
 */

import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiCorrelation_Tags } from 'veloqrs';
import type { FfiSectionCorrelation } from 'veloqrs';
import { Badge, ChartCard, InfoButton, Stack, Switch, Txt } from '@/shared/ui';
import {
  hrvLabel,
  trendSourceKind,
  useHasWellnessSource,
  useWellnessSource,
  wellnessSourceKind,
  wellnessSourceLine,
} from '@/features/wellness';
import { spacing } from '@/theme';
import { formatDecimal } from '@/shared/format';

/** Label keys per variable token: the wellness and fitness labels where one exists. */
const VARIABLE_LABEL_KEYS: Record<string, string> = {
  ctl: 'fitnessScreen.ctl',
  atl: 'fitnessScreen.atl',
  hrv: 'metrics.hrv',
  resting_hr: 'wellness.restingHR',
  weight: 'metrics.weight',
  sleep_secs: 'wellness.sleep',
  sleep_score: 'wellness.sleepScore',
  soreness: 'sections.correlationVarSoreness',
  fatigue: 'sections.correlationVarFatigue',
  stress: 'sections.correlationVarStress',
  mood: 'sections.correlationVarMood',
  motivation: 'sections.correlationVarMotivation',
};

/** The engine's strength tokens, each to its wording. */
const STRENGTH_LABEL_KEYS: Record<string, string> = {
  none: 'sections.correlationNoClearLink',
  very_weak: 'sections.correlationStrengthVeryWeak',
  weak: 'sections.correlationStrengthWeak',
  moderate: 'sections.correlationStrengthModerate',
  strong: 'sections.correlationStrengthStrong',
  very_strong: 'sections.correlationStrengthVeryStrong',
};

/** A note or a row the engine could not read: the caption role in the secondary ink. */
const MUTED = { role: 'caption', tone: 'secondary' } as const;
/** A row the engine read a coefficient for. */
const PRIMARY = { role: 'bodySmall' } as const;

const DIRECTION_LABEL_KEYS: Record<string, string> = {
  same: 'sections.correlationDirectionSame',
  reverse: 'sections.correlationDirectionReverse',
};

interface SectionCorrelationCardProps {
  correlations: FfiSectionCorrelation[];
  /** Attempts with a value the engine required before it reported a coefficient. */
  floor: number;
  isDark: boolean;
}

function hasCoefficient(row: FfiSectionCorrelation): boolean {
  return (
    row.result.tag === FfiCorrelation_Tags.Mover ||
    row.result.tag === FfiCorrelation_Tags.Inconclusive
  );
}

/** Rows grouped by direction, each group in the order the engine sent its rows. */
function groupByDirection(rows: FfiSectionCorrelation[]): [string, FfiSectionCorrelation[]][] {
  const groups = new Map<string, FfiSectionCorrelation[]>();
  for (const row of rows) {
    const group = groups.get(row.direction);
    if (group) group.push(row);
    else groups.set(row.direction, [row]);
  }
  return [...groups.entries()];
}

export function SectionCorrelationCard({
  correlations,
  floor,
  isDark,
}: SectionCorrelationCardProps) {
  const { t } = useTranslation();
  const [showRaw, setShowRaw] = useState(false);
  const hasWellnessSource = useHasWellnessSource();
  const source = useWellnessSource();
  const libraryKind = wellnessSourceKind(source);
  const rows = correlations;
  if (rows.length === 0 || !hasWellnessSource) return null;
  // The HRV the rows read came from the sources of the days they used, which
  // need not be the library's first source. The engine names them on the HRV row.
  const hrvRow = rows.find((r) => r.variable === 'hrv');
  const sourceKind = trendSourceKind(hrvRow?.hrvSources, libraryKind);
  const sourceLine = wellnessSourceLine(sourceKind, t);

  const renderRow = (row: FfiSectionCorrelation) => {
    const labelKey = VARIABLE_LABEL_KEYS[row.variable];
    const label =
      row.variable === 'hrv'
        ? hrvLabel(sourceKind, t)
        : labelKey
          ? t(labelKey as never)
          : row.variable;
    const testID = `section-correlation-row-${row.direction}-${row.variable}`;
    const result = row.result;

    if (
      result.tag === FfiCorrelation_Tags.Mover ||
      result.tag === FfiCorrelation_Tags.Inconclusive
    ) {
      const { r, n, low, high } = result.inner;
      const inconclusive = result.tag === FfiCorrelation_Tags.Inconclusive;
      return (
        <View key={testID} style={styles.rowGroup}>
          <View testID={testID} style={styles.columns}>
            <Txt {...(inconclusive ? MUTED : PRIMARY)} style={styles.inputCell}>
              {label}
            </Txt>
            <Txt {...(inconclusive ? MUTED : PRIMARY)} style={styles.strengthCell}>
              {row.reading === 'too_few_to_tell' && row.attemptsNeeded !== undefined
                ? t('sections.correlationTooFewToTell', { n: row.attemptsNeeded })
                : t(STRENGTH_LABEL_KEYS[row.strength] as never)}
            </Txt>
            <Txt {...MUTED} style={styles.directionCell}>
              {row.fasterWhen === 'higher'
                ? t('sections.correlationFasterWhenHigher')
                : row.fasterWhen === 'lower'
                  ? t('sections.correlationFasterWhenLower')
                  : ''}
            </Txt>
            <Txt {...MUTED} style={styles.countCell}>
              {t('sections.correlationAttempts', { count: n })}
            </Txt>
          </View>
          {showRaw ? (
            <Txt {...MUTED} testID={`section-correlation-raw-${row.direction}-${row.variable}`}>
              {t('sections.correlationFigures', {
                r: formatDecimal(r, 2),
                n,
                low: formatDecimal(low, 2),
                high: formatDecimal(high, 2),
              })}
              {row.demoted ? `. ${t('sections.correlationNotHeldAfterAdjustment')}` : ''}
            </Txt>
          ) : null}
        </View>
      );
    }

    const notEnough =
      result.tag === FfiCorrelation_Tags.TooFew
        ? t('sections.correlationNotEnoughDataOfFloor', {
            n: result.inner.n,
            floor,
          })
        : t('sections.correlationNotEnoughData', { n: result.inner.n });
    return (
      <Txt {...MUTED} key={testID} testID={testID}>
        {label}: {notEnough}
      </Txt>
    );
  };

  const renderCollapsed = (direction: string, group: FfiSectionCorrelation[]) => {
    const largest = group[0]?.largestN ?? 0;
    return (
      <Txt
        {...MUTED}
        key={`collapsed-${direction}`}
        testID={`section-correlation-collapsed-${direction}`}
      >
        {t('sections.correlationCollapsed', { n: largest, floor })}
      </Txt>
    );
  };

  return (
    <ChartCard
      blockId="section-correlation-card"
      accessibilityRole="summary"
      title={t('sections.correlationTitle')}
      accessory={
        <Stack row gap="xs">
          <Badge
            testID="section-correlation-experimental"
            tone="neutral"
            size="sm"
            text={t('common.experimental')}
            isDark={isDark}
          />
          <InfoButton
            testID="section-correlation-info"
            title={t('sections.correlationTitle')}
            message={t('sections.correlationStatistics')}
          />
        </Stack>
      }
      style={{ gap: spacing.xs }}
    >
      <Txt {...MUTED}>{t('sections.correlationMethod', { floor })}</Txt>
      <Stack row justify="between">
        <Txt {...MUTED}>{t('sections.correlationShowRaw')}</Txt>
        <Switch
          testID="section-correlation-raw-switch"
          value={showRaw}
          onValueChange={setShowRaw}
          accessibilityLabel={t('sections.correlationShowRaw')}
        />
      </Stack>

      {groupByDirection(rows).map(([direction, group]) => (
        <View key={direction} style={styles.group}>
          <Txt role="label">
            {DIRECTION_LABEL_KEYS[direction]
              ? t(DIRECTION_LABEL_KEYS[direction] as never)
              : direction}
          </Txt>
          {group.some(hasCoefficient) ? (
            <>
              <Txt {...MUTED} testID={`section-correlation-family-${direction}`}>
                {t('sections.correlationFamily', { count: group[0]?.familySize ?? 0 })}
              </Txt>
              {group.map(renderRow)}
            </>
          ) : (
            renderCollapsed(direction, group)
          )}
        </View>
      ))}
      {sourceLine ? (
        <Txt {...MUTED} testID="section-correlation-source">
          {sourceLine}
        </Txt>
      ) : null}
    </ChartCard>
  );
}

const styles = StyleSheet.create({
  rowGroup: {
    gap: spacing.xxs,
  },
  columns: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  inputCell: {
    flex: 3,
  },
  strengthCell: {
    flex: 3,
  },
  directionCell: {
    flex: 4,
  },
  countCell: {
    flex: 3,
    textAlign: 'right',
  },
  group: {
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
});
