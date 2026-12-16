import type { TFunction } from 'i18next';

import type { Explanation, ExplanationLink, ExplanationRow } from '@/shared/ui/explanation';

interface FitnessExplanationInput {
  /** The fitness and fatigue days in effect today, null when the read gave none. */
  fitnessDays: number | null;
  fatigueDays: number | null;
  /** The rides of the screen's window that Veloq scored. */
  veloqScoredRides: number;
  /** The rides of the screen's window intervals.icu served the figures of. */
  servedRides: number;
  /** The source's own pages, null when it has none. */
  links: { fitnessPage: string } | null;
  colors: { fitness: string; fatigue: string; formLine: string };
}

/** Who worked out the loads, none in a window with no scored or served ride. */
function methodRows(t: TFunction, veloqScored: number, served: number): ExplanationRow[] {
  if (veloqScored + served === 0) return [];
  const text =
    veloqScored === 0
      ? t('fitnessScreen.methodIntervals')
      : served === 0
        ? t('fitnessScreen.methodVeloq')
        : t('fitnessScreen.methodBoth');
  return [{ key: 'method', text }];
}

/**
 * What fitness, fatigue and form are, with the time constants in effect. A read that gave no
 * days leaves fitness and fatigue undefined rather than state time constants the athlete may not
 * have. The method row names who worked out the loads of the window's rides, and the source's
 * fitness page is listed first when the source has one.
 */
export function fitnessExplanation(
  t: TFunction,
  {
    fitnessDays,
    fatigueDays,
    veloqScoredRides,
    servedRides,
    links,
    colors,
  }: FitnessExplanationInput
): Explanation {
  const rows: ExplanationRow[] = [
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
    ...methodRows(t, veloqScoredRides, servedRides),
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
