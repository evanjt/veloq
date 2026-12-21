/**
 * Scenario: the Routes tab sentence for where this attempt sits on the route.
 * Expected behaviour: nothing at all when the activity is not on the route or
 * it is the only attempt, a rank and a gap, and the percentile as well
 * whenever the engine states one; the attempt minimum is the engine's. A record states how much it beat the
 * previous best by, since the page is the one place the screen says it.
 */

import { formatRouteStanding } from '@/features/routes/lib/routeStanding';

const t = ((key: string, vars?: Record<string, unknown>) =>
  `${key}|${JSON.stringify(vars ?? {})}`) as never;

describe('formatRouteStanding', () => {
  it('never states an improvement for an attempt that is not the best', () => {
    expect(
      formatRouteStanding(
        {
          currentRank: 2,
          attemptCount: 4,
          percentileRank: null,
          gapToBestSeconds: 14,
          improvementSeconds: 14,
        },
        t
      )
    ).toBe('routes.standingRank|{"rank":2,"total":4,"gap":"14 s"}');
  });

  it('shows whatever percentile the engine states without a count gate of its own', () => {
    expect(
      formatRouteStanding(
        {
          currentRank: 2,
          attemptCount: 3,
          percentileRank: 50,
          gapToBestSeconds: 14,
          improvementSeconds: null,
        },
        t
      )
    ).toBe('routes.standingRankPercentile|{"rank":2,"total":3,"gap":"14 s","percent":"50%"}');
  });

  it('adds the percentile at five or more attempts', () => {
    expect(
      formatRouteStanding(
        {
          currentRank: 5,
          attemptCount: 20,
          percentileRank: 75.4,
          gapToBestSeconds: 95,
          improvementSeconds: null,
        },
        t
      )
    ).toBe('routes.standingRankPercentile|{"rank":5,"total":20,"gap":"1:35","percent":"75%"}');
  });

  it('says nothing when the rank cannot belong to the counted attempts', () => {
    expect(
      formatRouteStanding(
        {
          currentRank: 5,
          attemptCount: 4,
          percentileRank: null,
          gapToBestSeconds: 14,
          improvementSeconds: null,
        },
        t
      )
    ).toBeNull();
  });
});
