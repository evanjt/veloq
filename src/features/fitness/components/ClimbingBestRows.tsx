import React from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { themePalette } from '@/theme';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { formatClimbValue } from '../lib/bestEfforts';
import type { ClimbBest } from '@/features/stats';
import { ValueRow } from '@/shared/ui/ValueRow';
import { ValueRowGroup } from '@/shared/ui/ValueRowGroup';

interface ClimbingBestRowsProps {
  bests: ClimbBest[];
}

/** One climbing best per window: vertical power for the short ones, climbing rate for the long. */
export function ClimbingBestRows({ bests }: ClimbingBestRowsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const valueInk = themePalette(isDark).textPrimary;
  const units = {
    wattsPerKg: t('units.wattsPerKg'),
    metresPerHour: t('units.metresPerHour'),
    feetPerHour: t('units.feetPerHour'),
  };

  return (
    <ValueRowGroup>
      {bests.map((best, index) => {
        return (
          <ValueRow
            key={best.windowS}
            testID={`season-bests-climbing-${best.windowS}`}
            label={best.label}
            value={formatClimbValue(best, isMetric, units)}
            valueColor={valueInk}
            isLast={index === bests.length - 1}
            isNew={best.isNew}
            activity={
              best.activity && best.activityId
                ? {
                    id: best.activityId,
                    ...best.activity,
                    dateTone: best.isNew ? 'record' : undefined,
                  }
                : undefined
            }
          />
        );
      })}
    </ValueRowGroup>
  );
}
