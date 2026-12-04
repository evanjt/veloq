/**
 * The lines under a card's stats: each direction's best beside its average, in the basis the
 * chart plots, forward first, each with its direction cue. The engine answers one line per
 * direction; a direction with no attempts draws nothing, and with neither the lines are left out.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiDirectionLine } from 'veloqrs';

import { useMetricSystem, useTheme } from '@/shared/app';
import { FitText } from '@/shared/ui/FitText';
import { Button } from '@/shared/ui/Button';
import type { AttemptBasis } from '@/features/routes/lib/attemptBasis';
import { directionColour } from '@/features/routes/lib/directionColour';
import { directionLineParts, directionLineWords } from '@/features/routes/lib/directionLine';
import { iconSize, spacing, themePalette, typography } from '@/theme';
import { DirectionArrow, directionWord, type SectionDirection } from './DirectionCue';

interface DirectionLinesProps {
  forwardLine: FfiDirectionLine | null | undefined;
  reverseLine: FfiDirectionLine | null | undefined;
  /** What the figures read as, the basis the chart plots on. */
  basis: AttemptBasis;
  /** Called with the record's activity when its PR is pressed. Absent leaves the PR plain text. */
  onShowRecord?: ((activityId: string) => void) | undefined;
}

export function DirectionLines({
  forwardLine,
  reverseLine,
  basis,
  onShowRecord,
}: DirectionLinesProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);

  const entries = (
    [
      ['forward', forwardLine],
      ['reverse', reverseLine],
    ] as const
  ).flatMap(([direction, line]) =>
    line
      ? [
          {
            direction: direction as SectionDirection,
            parts: directionLineParts(line, basis, isMetric, t),
          },
        ]
      : []
  );
  if (entries.length === 0) return null;

  return (
    <View testID="section-direction-lines" style={styles.lines}>
      {entries.map(({ direction, parts }) => {
        const text = directionLineWords(parts);
        const record = parts.record;
        const pressable = record !== null && onShowRecord !== undefined;
        return (
          <View
            key={direction}
            style={styles.entry}
            accessible={!pressable}
            accessibilityLabel={`${directionWord(t, direction)}: ${text}`}
          >
            <View testID={`section-direction-line-${direction}-cue`}>
              <DirectionArrow
                direction={direction}
                color={directionColour(direction, isDark)}
                size={iconSize.xs}
              />
            </View>
            {pressable ? (
              <>
                {parts.bestIsRecord ? null : (
                  <FitText
                    testID={`section-direction-line-${direction}`}
                    style={[styles.text, { color: palette.textPrimary }]}
                  >
                    {parts.best}
                  </FitText>
                )}
                <Button
                  testID={`section-direction-record-${direction}`}
                  label={record.text}
                  accessibilityLabel={t('routes.prShowRide', { pr: record.text })}
                  variant="ghost"
                  size="sm"
                  onPress={() => onShowRecord(record.activityId)}
                />
                {parts.avg ? (
                  <FitText style={[styles.text, { color: palette.textPrimary }]}>
                    {parts.avg}
                  </FitText>
                ) : null}
              </>
            ) : (
              <FitText
                testID={`section-direction-line-${direction}`}
                style={[styles.text, { color: palette.textPrimary }]}
              >
                {text}
              </FitText>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  lines: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.md,
  },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  text: {
    ...typography.bodyBold,
  },
});
