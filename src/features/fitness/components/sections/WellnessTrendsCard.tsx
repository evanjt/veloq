/**
 * The wellness trends card on the fitness tab: HRV, resting heart rate, sleep
 * and weight over the screen's own range, which the range selector above the
 * fitness chart sets for every chart on the screen. The smoothing window
 * drives only this chart, so its control is the card's header accessory, which
 * names the window once.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RangeCoverage } from 'veloqrs';

import { Button, ChartCard, ChartSkeleton, ErrorState, selectLabel } from '@/shared/ui';
import {
  WellnessTrendsChart,
  WELLNESS_ROW_MIN_HEIGHT,
  useWellnessSource,
  type TimeRange,
} from '@/features/wellness';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import type { WellnessData } from '@/types';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { subscribeToRestore } from '@/shared/storage/restoreSignal';
import { getSmoothingChipLabel, type SmoothingWindow } from '@/shared/math/smoothing';
import {
  readWellnessSmoothing,
  writeWellnessSmoothing,
} from '@/features/fitness/lib/wellnessSmoothingPreference';

/** The four rows a typical library draws. */
const SKELETON_ROWS = 4;
const CHART_HEIGHT = SKELETON_ROWS * WELLNESS_ROW_MIN_HEIGHT;

interface WellnessTrendsCardProps {
  wellness: WellnessData[] | undefined;
  coverage: RangeCoverage;
  timeRange: TimeRange;
  /** False until the screen's stage for this canvas, so the card paints its frame first. */
  drawn: boolean;
  isLoading: boolean;
  held: boolean;
  /** The failed wellness read, which this card names and leaves the others standing. */
  readError: unknown;
  onRetry: () => void;
  /** The day pinned on the screen. The header date follows it. */
  selectedDate?: string | null | undefined;
  onDateSelect?: ((date: string | null) => void) | undefined;
  onInteractionChange?: ((isActive: boolean) => void) | undefined;
}

export function WellnessTrendsCard({
  wellness,
  coverage,
  timeRange,
  drawn,
  isLoading,
  held,
  readError,
  onRetry,
  selectedDate,
  onDateSelect,
  onInteractionChange,
}: WellnessTrendsCardProps) {
  const { t } = useTranslation();
  const source = useWellnessSource();
  const [readoutDate, setReadoutDate] = useState<string | null>(null);
  // Null until the stored choice is read, so neither the chip nor the chart names a window the athlete did not pick.
  const [smoothingWindow, setSmoothingWindow] = useState<SmoothingWindow | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => {
      void readWellnessSmoothing().then((stored) => {
        if (live) setSmoothingWindow(stored);
      });
    };
    load();
    const stopListening = subscribeToRestore(load);
    return () => {
      live = false;
      stopListening();
    };
  }, []);
  const openSheet = useSheetOpener();
  const pickSmoothing = useCallback(async () => {
    if (smoothingWindow === null) return;
    const result = await openSheet('sheets/smoothing', {
      window: smoothingWindow,
      timeRange,
    });
    if (result.kind === 'selected') {
      setSmoothingWindow(result.value);
      if ((await writeWellnessSmoothing(result.value)) === false) {
        setSmoothingWindow(smoothingWindow);
      }
    }
  }, [openSheet, smoothingWindow, timeRange]);

  const chipLabel =
    smoothingWindow === null ? null : getSmoothingChipLabel(smoothingWindow, timeRange, t as never);

  return (
    <ChartCard
      blockId="wellness-trends"
      title={t('wellnessScreen.trends')}
      subtitle={readoutDate ? formatShortDateWithWeekday(readoutDate) : undefined}
      accessory={
        chipLabel === null ? undefined : (
          <Button
            variant="secondary"
            size="sm"
            opensMenu
            label={chipLabel}
            accessibilityLabel={selectLabel(t('wellness.smoothingTitle' as never), chipLabel)}
            onPress={pickSmoothing}
            testID="wellness-smoothing-button"
          />
        )
      }
    >
      {readError ? (
        <ErrorState
          variant="inline"
          error={readError}
          onRetry={onRetry}
          testID="wellness-trends-failed"
        />
      ) : !drawn || smoothingWindow === null || (isLoading && !wellness) ? (
        <ChartSkeleton height={CHART_HEIGHT} header={false} />
      ) : (
        <WellnessTrendsChart
          data={wellness}
          coverage={coverage}
          timeRange={timeRange}
          smoothingWindow={smoothingWindow}
          held={held}
          source={source}
          onReadoutDate={setReadoutDate}
          selectedDate={selectedDate}
          onDateSelect={onDateSelect}
          onInteractionChange={onInteractionChange}
        />
      )}
    </ChartCard>
  );
}
