import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { ABSENT } from '@/shared/format/absent';
import { formatDecimal } from '@/shared/format/number';
import { formatWeight } from '@/shared/format/weight';
import { useWellnessDays } from '@/features/wellness';

import {
  calendarDayCells,
  calendarDayReadout,
  calendarPanelMetrics,
  latestStoredDay,
  type PanelMetric,
} from '../lib/calendarDayReadout';

/** One cell of the calendar's day panel as drawn: its label and its printed value. */
export interface CalendarPanelCell {
  metric: PanelMetric;
  label: string;
  value: string;
}

/** The day the panel shows and its cells, which are the same for every day of the window. */
interface CalendarDayPanel {
  date: string;
  cells: CalendarPanelCell[];
}

/**
 * What the panel under a calendar grid states for a day. With no day selected it
 * shows the latest day the window holds, so the panel is never empty and the first
 * press moves nothing. Which cells exist is settled from the whole window, so every
 * day draws the same ones and a missing value is the absent mark. Until the window is
 * read, or where it holds no stored day, the panel names its date and has no cells.
 */
export function useCalendarDayPanel(
  date: string | null,
  firstDay: string,
  lastDay: string
): CalendarDayPanel {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const days = useWellnessDays(firstDay, lastDay);
  const metrics = useMemo(() => (days ? calendarPanelMetrics(days.values()) : []), [days]);

  const shown = date ?? (days ? latestStoredDay(days) : null) ?? lastDay;
  if (!days) return { date: shown, cells: [] };

  const labels: Record<PanelMetric, string> = {
    fitness: t('metrics.fitness'),
    fatigue: t('metrics.fatigue'),
    form: t('metrics.form'),
    hrv: t('metrics.hrv'),
    restingHR: t('wellness.restingHR'),
    sleepSecs: t('wellness.sleep'),
    sleepScore: t('wellness.sleepScore'),
    weight: t('metrics.weight'),
    steps: t('wellness.steps'),
    vo2max: t('wellness.vo2max'),
    bodyFat: t('wellness.bodyFat'),
    bodyBattery: t('wellness.bodyBattery'),
    garminStress: t('wellness.garminStress'),
    respiration: t('wellness.respiration'),
    pulseOx: t('wellness.pulseOx'),
  };
  const print = (metric: PanelMetric, value: string | number): string => {
    if (typeof value === 'string') return value;
    switch (metric) {
      case 'weight':
        return formatWeight(value, isMetric);
      case 'sleepSecs': {
        const minutes = Math.round(value / 60);
        return t('wellness.sleepDuration', {
          hours: Math.floor(minutes / 60),
          minutes: minutes % 60,
        });
      }
      case 'vo2max':
      case 'bodyFat':
      case 'respiration':
        return formatDecimal(value, 1);
      case 'steps':
        return String(Math.round(value));
      default:
        return formatDecimal(value, 0);
    }
  };
  const cells = calendarDayCells(metrics, calendarDayReadout(days.get(shown))).map((cell) => ({
    metric: cell.metric,
    label: labels[cell.metric],
    value: cell.value === null ? ABSENT : print(cell.metric, cell.value),
  }));
  return { date: shown, cells };
}
