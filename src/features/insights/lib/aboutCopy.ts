/**
 * What the insights header's information button says on each sub-tab. No list
 * ends in an explanation card, so each explanation lives only behind the button.
 *
 * There is one button and it sits above the tab strip, so it opens on all five
 * sub-tabs. The disclaimer belongs on every one of them. The ranking
 * explanation does not: Routes and Sections are ordered by their own engine
 * ranking and Strength by muscle group, so an explanation of the insight
 * ranking is simply wrong there.
 *
 * The copy names the signals and never the weights. The weights are tuned, and
 * a sentence that quotes one becomes a lie the first time it moves.
 */

import type { ParseKeys, TFunction } from 'i18next';

import type { Explanation, ExplanationRow } from '@/shared/ui/ExplanationCard';
import { routesExplanation, sectionsExplanation } from '@/features/routes/light';
import type { InsightCategory } from '../types';
import type { WellnessSourceKind } from '@/features/wellness';

/** The sub-tabs the header sits above. */
type InsightsTab = 'insights' | 'strength' | 'routes' | 'sections';

/**
 * What the header's button opens for the active sub-tab: the generic body with its disclaimer,
 * then the explanation that sub-tab owns. `wellness` is the source that serves the library's
 * wellness, which the sources line names as the source of HRV. `rides` counts the rides by who
 * worked their figures out, null until the insights read answers.
 */
export function aboutInsights(
  t: TFunction,
  tab: InsightsTab,
  wellness: WellnessSourceKind = null,
  intervalsServed = true,
  rides: ScoredRides | null = null
): Explanation {
  const lead: ExplanationRow[] = [{ key: 'about', text: t('insights.aboutBody') as string }];
  let own: readonly ExplanationRow[];
  switch (tab) {
    case 'insights':
      lead.push({ key: 'ranking', text: t('insights.aboutRanking') as string });
      own = insightsExplanation(t, wellness, figureOriginsOf(rides, intervalsServed)).rows;
      break;
    case 'strength':
      own = strengthExplanation(t).rows;
      break;
    case 'routes':
      own = routesExplanation(t).rows;
      break;
    case 'sections':
      own = sectionsExplanation(t).rows;
      break;
  }
  return { title: t('insights.aboutTitle') as string, rows: [...lead, ...own] };
}

/** The kinds the Insights card explains, each covering one or more categories. */
type InsightKind = 'sectionsAndRoutes' | 'fitness' | 'week' | 'hrv' | 'strength' | 'sectionChanges';

/** The kind each category is explained under, so no category goes unexplained. */
export const INSIGHT_KIND: Record<InsightCategory, InsightKind> = {
  section_pr: 'sectionsAndRoutes',
  section_trend: 'sectionsAndRoutes',
  route: 'sectionsAndRoutes',
  efficiency_trend: 'sectionsAndRoutes',
  fitness_milestone: 'fitness',
  stale_pr: 'fitness',
  period_comparison: 'week',
  hrv_trend: 'hrv',
  strength_progression: 'strength',
  strength_balance: 'strength',
  section_changed: 'sectionChanges',
};

/** The kinds in the order the card lists them, each with its keys written out in full. */
const KIND_COPY: readonly { kind: InsightKind; label: ParseKeys; text: ParseKeys }[] = [
  {
    kind: 'sectionsAndRoutes',
    label: 'insights.explanation.kinds.sectionsAndRoutes.label',
    text: 'insights.explanation.kinds.sectionsAndRoutes.text',
  },
  {
    kind: 'fitness',
    label: 'insights.explanation.kinds.fitness.label',
    text: 'insights.explanation.kinds.fitness.text',
  },
  {
    kind: 'week',
    label: 'insights.explanation.kinds.week.label',
    text: 'insights.explanation.kinds.week.text',
  },
  {
    kind: 'hrv',
    label: 'insights.explanation.kinds.hrv.label',
    text: 'insights.explanation.kinds.hrv.text',
  },
  {
    kind: 'strength',
    label: 'insights.explanation.kinds.strength.label',
    text: 'insights.explanation.kinds.strength.text',
  },
  {
    kind: 'sectionChanges',
    label: 'insights.explanation.kinds.sectionChanges.label',
    text: 'insights.explanation.kinds.sectionChanges.text',
  },
];

/** How many recent rides Veloq scored and how many intervals.icu served. */
export interface ScoredRides {
  scored: number;
  served: number;
}

/** Whose eFTP and critical speed the library holds. */
export interface FigureOrigins {
  intervals: boolean;
  veloq: boolean;
}

/**
 * The origins the recent rides name. With no ride counted, a library with intervals.icu
 * is its, and one without is Veloq's.
 */
function figureOriginsOf(rides: ScoredRides | null, intervalsServed: boolean): FigureOrigins {
  if (rides && rides.scored + rides.served > 0) {
    return { intervals: rides.served > 0, veloq: rides.scored > 0 };
  }
  return { intervals: intervalsServed, veloq: !intervalsServed };
}

/** The sentence naming where HRV comes from, none in a library with no wellness source. */
function hrvSentence(t: TFunction, wellness: WellnessSourceKind): string | null {
  if (wellness === null) return null;
  if (wellness === 'intervals') return t('insights.explanation.sourcesHrvIntervals') as string;
  if (wellness === 'garmin') return t('insights.explanation.sourcesHrvGarmin') as string;
  const source = wellness === 'healthConnect' ? 'Health Connect' : 'Apple Health';
  return t('insights.explanation.sourcesHrvHealth', { source }) as string;
}

/** The sources line, one sentence for each thing it names a source for. */
function sourcesText(t: TFunction, wellness: WellnessSourceKind, origins: FigureOrigins): string {
  const figures: ParseKeys =
    origins.intervals && origins.veloq
      ? 'insights.explanation.sourcesFiguresBoth'
      : origins.veloq
        ? 'insights.explanation.sourcesFiguresVeloq'
        : 'insights.explanation.sourcesFiguresIntervals';
  const sentences = [
    t('insights.explanation.sourcesActivities') as string,
    t(figures) as string,
    hrvSentence(t, wellness),
    t('insights.explanation.sourcesDetail', {
      howCalculated: t('insights.howCalculated') as string,
    }) as string,
  ].filter((sentence) => sentence != null);
  return sentences.reduce((first, second) => t('common.sentencePair', { first, second }) as string);
}

/**
 * The Insights explanation, which the header's information button reads out. It
 * leaves out how the cards are ordered, because the button says that already.
 */
export function insightsExplanation(
  t: TFunction,
  wellness: WellnessSourceKind = null,
  origins: FigureOrigins = { intervals: true, veloq: false }
): Explanation {
  const kinds: ExplanationRow[] = KIND_COPY.map(({ kind, label, text }) => ({
    key: `kind:${kind}`,
    label: t(label) as string,
    text: t(text) as string,
  }));
  return {
    title: t('insights.explanation.title') as string,
    rows: [
      {
        key: 'found',
        label: t('insights.explanation.foundLabel') as string,
        text: t('insights.explanation.found') as string,
      },
      ...kinds,
      {
        key: 'sources',
        label: t('insights.explanation.sourcesLabel') as string,
        text: sourcesText(t, wellness, origins),
      },
    ],
  };
}

/** What the Strength sub-tab's explanation says. */
export function strengthExplanation(t: TFunction): Explanation {
  return {
    title: t('insights.explanation.strengthTitle') as string,
    rows: [
      { key: 'weighting', text: t('strength.infoWeighting') as string },
      {
        key: 'sources',
        label: t('insights.explanation.sourcesLabel') as string,
        text: t('strength.disclaimer') as string,
      },
    ],
  };
}
