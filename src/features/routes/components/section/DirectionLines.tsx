/**
 * The lines under a card's stats: each direction's best beside its average, in the basis the
 * chart plots, forward first, each with its direction cue. The engine answers one line per
 * direction; a direction with no attempts draws nothing, and with neither the lines are left out.
 */

import React, { useCallback, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiDirectionLine } from 'veloqrs';

import { useMetricSystem, useTheme } from '@/shared/app';
import { FitText } from '@/shared/ui/FitText';
import { Button } from '@/shared/ui/Button';
import { Stack } from '@/shared/ui';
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
  onShowRecord?: ((activityId: string, direction: SectionDirection) => void) | undefined;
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
  const [leadWidths, setLeadWidths] = useState<Partial<Record<SectionDirection, number>>>({});
  const measureLead = useCallback(
    (direction: SectionDirection) => (event: LayoutChangeEvent) => {
      const width = event.nativeEvent.layout.width;
      setLeadWidths((prev) => (prev[direction] === width ? prev : { ...prev, [direction]: width }));
    },
    []
  );
  // The widest leading content sets every row's slot, so the average starts at one x.
  const leadSlot = Math.max(0, ...Object.values(leadWidths));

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
          <Stack
            row
            gap="xxs"
            key={direction}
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
                <Stack
                  row
                  gap="xxs"
                  testID={`section-direction-lead-${direction}`}
                  onLayout={measureLead(direction)}
                  style={{ minWidth: leadSlot }}
                >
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
                    size="md"
                    onPress={() => onShowRecord(record.activityId, direction)}
                  />
                </Stack>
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
          </Stack>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  lines: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    rowGap: spacing.xxs,
  },
  text: {
    ...typography.bodyBold,
  },
});
