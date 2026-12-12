import type { TFunction } from 'i18next';

import type { Explanation, ExplanationLink, ExplanationRow } from '@/shared/ui/explanation';

interface FitnessExplanationInput {
  /** The fitness and fatigue days in effect today, null when the read gave none. */
  fitnessDays: number | null;
  fatigueDays: number | null;
  /** The signed-in source's id, null when there is none. */
  sourceId: string | null;
  /** The source's own pages, null when it has none. */
  links: { fitnessPage: string } | null;
  colors: { fitness: string; fatigue: string; formLine: string };
}

/**
 * What fitness, fatigue and form are, with the time constants in effect. A read that gave no
 * days leaves fitness and fatigue undefined rather than state time constants the athlete may not
 * have. The method row shows on a Garmin library, and the source's fitness page is listed first
 * when the source has one.
 */
export function fitnessExplanation(
  t: TFunction,
  { fitnessDays, fatigueDays, sourceId, links, colors }: FitnessExplanationInput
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
    ...(sourceId === 'garmin' ? [{ key: 'method', text: t('fitnessScreen.methodGarmin') }] : []),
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
