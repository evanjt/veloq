import type { TFunction } from 'i18next';

import type { Explanation, ExplanationLink, ExplanationRow } from '@/shared/ui/explanation';

interface FitnessExplanationInput {
  /** The fitness and fatigue days in effect today, null when the read gave none. */
  fitnessDays: number | null;
  fatigueDays: number | null;
  /** The rides of the screen's window intervals.icu served the figures of. */
  servedRides: number;
  /** The source's own pages, null when it has none. */
  links: { fitnessPage: string } | null;
  colors: { fitness: string; fatigue: string; formLine: string };
}

/** What a load is leads the sheet, shown only where intervals.icu served a ride to explain. */
function loadRows(t: TFunction, served: number): ExplanationRow[] {
  return served === 0 ? [] : [{ key: 'load', text: t('fitnessScreen.trainingLoadDescription') }];
}

/** Who worked out the loads, none in a window with no served ride. */
function methodRows(t: TFunction, served: number): ExplanationRow[] {
  return served === 0 ? [] : [{ key: 'method', text: t('fitnessScreen.methodIntervals') }];
}

/**
 * What fitness, fatigue and form are, with the time constants in effect. A read that gave no
 * days leaves fitness and fatigue undefined rather than state time constants the athlete may not
 * have. The load row defines a load and the method row names intervals.icu as the source of the
 * window's loads, and the source's fitness page is listed first when the source has one.
 */
export function fitnessExplanation(
  t: TFunction,
  { fitnessDays, fatigueDays, servedRides, links, colors }: FitnessExplanationInput
): Explanation {
  const rows: ExplanationRow[] = [
    ...loadRows(t, servedRides),
    ...(fitnessDays != null
      ? [
          {
            key: 'fitness',
            label: t('activity.stats.fitnessCTL'),
            text: t('fitnessScreen.fitnessDescription', { days: fitnessDays }),
            dotColor: colors.fitness,
          },
        ]
      : []),
    ...(fatigueDays != null
      ? [
          {
            key: 'fatigue',
            label: t('activity.stats.fatigueATL'),
            text: t('fitnessScreen.fatigueDescription', { days: fatigueDays }),
            dotColor: colors.fatigue,
          },
        ]
      : []),
    {
      key: 'form',
      label: t('activity.stats.formTSB'),
      text: t('fitnessScreen.formDescription'),
      dotColor: colors.formLine,
    },
    ...methodRows(t, servedRides),
  ];
  const items: ExplanationLink[] = [
    ...(links
      ? [
          {
            key: 'fitnessPage',
            label: t('fitnessScreen.linkFitnessPage'),
            url: links.fitnessPage,
          },
        ]
      : []),
    {
      key: 'trainingLoad',
      label: t('fitnessScreen.linkTrainingLoad'),
      url: 'https://www.sciencetosport.com/monitoring-training-load/',
    },
    {
      key: 'tsbManagement',
      label: t('fitnessScreen.linkTSBManagement'),
      url: 'https://www.joefrielsblog.com/2015/12/managing-training-using-tsb.html',
    },
  ];
  return {
    title: t('fitnessScreen.understandingMetrics'),
    rows,
    links: { heading: t('fitnessScreen.learnMore'), items },
  };
}
