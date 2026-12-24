// The fitness and insights pages. Each draws its own pane: fitness is one
// page over one range, insights is the grid of cards.

import { fitnessChoices, fitnessQuery } from '../dashboard';
import { useFitness } from '../fitnessReads';
import { useInsights, usePlannedEvents } from '../insightsReads';
import { SavedViews } from '../ViewsControl';
import { go, queryValue, withQuery } from '../router';
import { FitnessPane } from './FitnessPane';
import { InsightsPane } from './InsightsPane';
import type { PageProps } from './types';

export function FitnessPage({ route }: PageProps) {
  const choices = fitnessChoices(route);
  const panels = useFitness(choices.period, choices.lastYear);
  return (
    <FitnessPane
      panels={panels}
      choices={choices}
      onChoose={(next) => go(fitnessQuery(route, next))}
      views={<SavedViews route={route} />}
    />
  );
}

export function InsightsPage({ route }: PageProps) {
  const insights = useInsights();
  const planned = usePlannedEvents();
  return (
    <InsightsPane
      parts={insights.parts}
      error={insights.error}
      loading={insights.loading}
      onRetry={insights.retry}
      openCard={queryValue(route, 'card')}
      onOpenCard={(id) => go(withQuery(route, { card: id }))}
      planned={planned.events}
      plannedError={planned.error}
      onRetryPlanned={planned.retry}
      views={<SavedViews route={route} />}
    />
  );
}
