/**
 * The narrowing controls both lists share: nearness, then Faster or Slower and
 * Last done on Sections, and Length, Usual time and Months on Routes. Length,
 * time, months and last done open one at a time, so the panel stays short.
 */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { i18n } from '@/i18n';
import { useMetricSystem } from '@/shared/app';
import { Txt, ToggleButton } from '@/shared/ui';
import { spacing } from '@/theme';
import {
  narrowingBands,
  CLIMB_BANDS,
  CLIMB_PER_KM_BANDS,
  GRADE_BANDS,
  WITHIN_KM_STEPS,
  type Narrowing,
  type Range,
} from '@/features/routes/lib/routesScreenQuery';
import { monthName, rangeLabel } from '@/features/routes/lib/narrowingLabels';
import {
  formatClimbRate,
  formatDistance,
  formatDuration,
  formatElevation,
} from '@/shared/format/format';

/** The bounds the library holds, which the range controls offer bands over. */
export interface NarrowingBounds {
  lengthMinM?: number | undefined;
  lengthMaxM?: number | undefined;
  usualTimeMinS?: number | undefined;
  usualTimeMaxS?: number | undefined;
}

/** The days since last done the panel offers. */
const LAST_DONE_DAYS = [7, 30, 90, 365] as const;

type Opened = 'length' | 'usualTime' | 'months' | 'lastDone' | 'climb' | null;

type ClimbMeasure = 'climbM' | 'gradePercent' | 'climbPerKm';

interface NarrowingPanelProps {
  list: 'sections' | 'routes';
  narrowing: Narrowing;
  onChange: (next: Narrowing) => void;
  /** Whether a position is held, which Within needs. */
  hasPosition: boolean;
  /** Asks for the position; called with the step chosen when Within is pressed without one. */
  onNeedPosition: (km: number) => void;
  bounds: NarrowingBounds;
}

function sameRange(a: Range, b: Range): boolean {
  return a.min === b.min && a.max === b.max;
}

export function NarrowingPanel({
  list,
  narrowing,
  onChange,
  hasPosition,
  onNeedPosition,
  bounds,
}: NarrowingPanelProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const [opened, setOpened] = useState<Opened>(null);
  const second: ClimbMeasure = list === 'sections' ? 'gradePercent' : 'climbPerKm';
  const [measure, setMeasure] = useState<ClimbMeasure>(
    narrowing[second].min !== undefined || narrowing[second].max !== undefined ? second : 'climbM'
  );
  const climbBands =
    measure === 'climbM'
      ? CLIMB_BANDS
      : measure === 'gradePercent'
        ? GRADE_BANDS
        : CLIMB_PER_KM_BANDS;
  const climbFormat = (value: number) =>
    measure === 'climbM'
      ? formatElevation(value, isMetric)
      : measure === 'gradePercent'
        ? `${value}%`
        : formatClimbRate(value, isMetric);
  const toggleOpen = (next: Exclude<Opened, null>) =>
    setOpened((current) => (current === next ? null : next));

  const lengthBands = narrowingBands(bounds.lengthMinM, bounds.lengthMaxM);
  const timeBands = narrowingBands(bounds.usualTimeMinS, bounds.usualTimeMaxS);

  const rangeOptions = (
    key: 'lengthM' | 'usualTimeS',
    bands: Range[],
    format: (value: number) => string
  ) =>
    bands.map((band) => (
      <ToggleButton
        key={`${band.min ?? ''}-${band.max ?? ''}`}
        testID={`narrow-${key}-${band.min ?? 'min'}-${band.max ?? 'max'}`}
        size="sm"
        label={rangeLabel(t, band, format)}
        selected={sameRange(narrowing[key], band)}
        onPress={() =>
          onChange({ ...narrowing, [key]: sameRange(narrowing[key], band) ? {} : band })
        }
      />
    ));

  return (
    <View style={styles.panel} testID={`${list}-narrowing`}>
      <View style={styles.row}>
        {WITHIN_KM_STEPS.map((km) => (
          <ToggleButton
            key={km}
            testID={`narrow-within-${km}`}
            size="sm"
            label={t('narrow.within', { km })}
            selected={narrowing.withinKm === km}
            onPress={() => {
              if (narrowing.withinKm === km) {
                const { withinKm: _off, ...rest } = narrowing;
                onChange(rest);
              } else if (hasPosition) {
                onChange({ ...narrowing, withinKm: km });
              } else {
                onNeedPosition(km);
              }
            }}
          />
        ))}
      </View>
      {hasPosition ? null : (
        <Txt role="caption" tone="secondary" testID="narrow-needs-position" style={styles.note}>
          {t('narrow.needsPosition')}
        </Txt>
      )}

      {list === 'sections' ? (
        <>
          <View style={styles.row}>
            <ToggleButton
              testID="narrow-faster"
              size="sm"
              label={t('narrow.faster')}
              selected={narrowing.trend === 1}
              onPress={() => onChange({ ...narrowing, trend: narrowing.trend === 1 ? 0 : 1 })}
            />
            <ToggleButton
              testID="narrow-slower"
              size="sm"
              label={t('narrow.slower')}
              selected={narrowing.trend === -1}
              onPress={() => onChange({ ...narrowing, trend: narrowing.trend === -1 ? 0 : -1 })}
            />
          </View>
          <Txt role="caption" tone="secondary" style={styles.note}>
            {t('narrow.trendNote')}
          </Txt>
          <View style={styles.row}>
            {(
              [
                [undefined, 'narrow.kindAll'],
                ['climb', 'narrow.kindClimbs'],
                ['descent', 'narrow.kindDescents'],
              ] as const
            ).map(([kindValue, label]) => (
              <ToggleButton
                key={label}
                testID={`narrow-kind-${kindValue ?? 'all'}`}
                size="sm"
                label={t(label)}
                selected={narrowing.kind === kindValue}
                onPress={() => {
                  const { kind: _off, ...rest } = narrowing;
                  onChange(kindValue === undefined ? rest : { ...rest, kind: kindValue });
                }}
              />
            ))}
          </View>
        </>
      ) : null}

      <View style={styles.row}>
        <ToggleButton
          testID="narrow-climb"
          size="sm"
          icon={opened === 'climb' ? 'chevron-up' : 'chevron-down'}
          label={t('narrow.climb')}
          selected={opened === 'climb'}
          onPress={() => toggleOpen('climb')}
        />
        {lengthBands.length > 0 ||
        narrowing.lengthM.min !== undefined ||
        narrowing.lengthM.max !== undefined ? (
          <ToggleButton
            testID="narrow-length"
            size="sm"
            icon={opened === 'length' ? 'chevron-up' : 'chevron-down'}
            label={t('narrow.length')}
            selected={opened === 'length'}
            onPress={() => toggleOpen('length')}
          />
        ) : null}
        {list === 'routes' && timeBands.length > 0 ? (
          <ToggleButton
            testID="narrow-usual-time"
            size="sm"
            icon={opened === 'usualTime' ? 'chevron-up' : 'chevron-down'}
            label={t('narrow.usualTime')}
            selected={opened === 'usualTime'}
            onPress={() => toggleOpen('usualTime')}
          />
        ) : null}
        {list === 'routes' ? (
          <ToggleButton
            testID="narrow-months"
            size="sm"
            icon={opened === 'months' ? 'chevron-up' : 'chevron-down'}
            label={t('narrow.months')}
            selected={opened === 'months'}
            onPress={() => toggleOpen('months')}
          />
        ) : (
          <ToggleButton
            testID="narrow-last-done"
            size="sm"
            icon={opened === 'lastDone' ? 'chevron-up' : 'chevron-down'}
            label={t('narrow.lastDone')}
            selected={opened === 'lastDone'}
            onPress={() => toggleOpen('lastDone')}
          />
        )}
      </View>

      {opened === 'climb' ? (
        <>
          <View style={styles.row}>
            {(['climbM', second] as const).map((choice) => (
              <ToggleButton
                key={choice}
                testID={`narrow-climb-measure-${choice}`}
                size="sm"
                label={t(
                  choice === 'climbM'
                    ? 'narrow.climbTotal'
                    : choice === 'gradePercent'
                      ? 'narrow.climbGrade'
                      : 'narrow.climbPerKm'
                )}
                selected={measure === choice}
                onPress={() => {
                  setMeasure(choice);
                  onChange({ ...narrowing, climbM: {}, gradePercent: {}, climbPerKm: {} });
                }}
              />
            ))}
          </View>
          <View style={styles.row}>
            {climbBands.map((band) => (
              <ToggleButton
                key={`${band.min ?? ''}-${band.max ?? ''}`}
                testID={`narrow-${measure}-${band.min ?? 'min'}-${band.max ?? 'max'}`}
                size="sm"
                label={rangeLabel(t, band, climbFormat)}
                selected={sameRange(narrowing[measure], band)}
                onPress={() =>
                  onChange({
                    ...narrowing,
                    [measure]: sameRange(narrowing[measure], band) ? {} : band,
                  })
                }
              />
            ))}
          </View>
        </>
      ) : null}
      {opened === 'length' ? (
        <View style={styles.row}>
          {rangeOptions('lengthM', lengthBands, (m) => formatDistance(m, isMetric))}
        </View>
      ) : null}
      {opened === 'usualTime' ? (
        <View style={styles.row}>{rangeOptions('usualTimeS', timeBands, formatDuration)}</View>
      ) : null}
      {opened === 'months' ? (
        <View style={styles.row}>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((month) => {
            const on = narrowing.months.includes(month);
            return (
              <ToggleButton
                key={month}
                testID={`narrow-month-${month}`}
                size="sm"
                label={monthName(month, i18n.language)}
                selected={on}
                onPress={() =>
                  onChange({
                    ...narrowing,
                    months: on
                      ? narrowing.months.filter((m) => m !== month)
                      : [...narrowing.months, month],
                  })
                }
              />
            );
          })}
        </View>
      ) : null}
      {opened === 'lastDone' ? (
        <View style={styles.row}>
          {LAST_DONE_DAYS.map((days) => (
            <ToggleButton
              key={days}
              testID={`narrow-last-done-${days}`}
              size="sm"
              label={t('narrow.lastDoneDays', { count: days })}
              selected={narrowing.lastDoneDays === days}
              onPress={() => {
                if (narrowing.lastDoneDays === days) {
                  const { lastDoneDays: _off, ...rest } = narrowing;
                  onChange(rest);
                } else {
                  onChange({ ...narrowing, lastDoneDays: days });
                }
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  note: {
    marginBottom: spacing.xxs,
  },
});
