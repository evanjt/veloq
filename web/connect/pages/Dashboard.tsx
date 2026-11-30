// The fitness and insights pages. Each draws its own pane: fitness is the
// tabbed page over one range and sport, insights is the grid of cards.

import { fitnessChoices, fitnessQuery } from '../dashboard';
import { useFitness } from '../fitnessReads';
import { useInsights, usePlannedEvents } from '../insightsReads';
import { go, queryValue, withQuery } from '../router';
import { FitnessPane } from './FitnessPane';
import { InsightsPane } from './InsightsPane';
import type { PageProps } from './types';

export function FitnessPage({ route }: PageProps) {
  const choices = fitnessChoices(route);
  const panels = useFitness(choices.range, choices.sport, choices.best);
  return (
    <FitnessPane
      panels={panels}
      bestEffortDays={choices.best}
      route={route}
      choices={choices}
      onChoose={(next) => go(fitnessQuery(route, next))}
      onBestPeriod={(best) => go(fitnessQuery(route, { ...choices, best }))}
    />
  );
}

export function InsightsPage({ route }: PageProps) {
  const insights = useInsights();
  const { events } = usePlannedEvents();
  return (
    <InsightsPane
      parts={insights.parts}
      error={insights.error}
      loading={insights.loading}
      onRetry={insights.retry}
      openCard={queryValue(route, 'card')}
      onOpenCard={(id) => go(withQuery(route, { card: id }))}
      planned={events}
    />
  );
}
