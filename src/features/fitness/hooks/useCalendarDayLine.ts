import { useTranslation } from 'react-i18next';

import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { formatFullDate } from '@/shared/format/format';
import { formatDecimal } from '@/shared/format/number';
import { formatWeight } from '@/shared/format/weight';
import { useWellnessDays } from '@/features/wellness';

import { calendarDayReadout, type LoggedMetric } from '../lib/calendarDayReadout';

/**
 * The line a calendar grid states for its selected day: the date, fitness,
 * fatigue and form, then each wellness value logged that day. Null while no day
 * is selected. Only the grid's own window is read, so selecting days within it
 * reads the engine once.
 */
export function useCalendarDayLine(
  date: string | null,
  firstDay: string,
  lastDay: string
): string | null {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const days = useWellnessDays(firstDay, lastDay);

  if (!date) return null;

  const readout = days ? calendarDayReadout(days.get(date)) : null;
  const labels: Record<LoggedMetric, string> = {
    hrv: t('metrics.hrv'),
    restingHR: t('wellness.restingHR'),
    sleepSecs: t('wellness.sleep'),
    sleepScore: t('wellness.sleepScore'),
    weight: t('metrics.weight'),
  };
  const format = (metric: LoggedMetric, value: number): string => {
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
      default:
        return formatDecimal(value, 0);
    }
  };
  const parts: string[] = [];
  if (readout) {
    if (readout.fitness !== null) parts.push(`${t('metrics.fitness')} ${readout.fitness}`);
    if (readout.fatigue !== null) parts.push(`${t('metrics.fatigue')} ${readout.fatigue}`);
    if (readout.form !== null) parts.push(`${t('metrics.form')} ${readout.form}`);
    for (const l of readout.logged) parts.push(`${labels[l.metric]} ${format(l.metric, l.value)}`);
  }
  if (days && (!readout || readout.logged.length === 0)) parts.push(t('stats.noWellnessLogged'));

  return [formatFullDate(date), ...parts].join(' · ');
}
