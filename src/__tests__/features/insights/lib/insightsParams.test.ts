import { buildInsightsParams } from '@/features/insights/lib/insightsParams';
import { startDateLocalToEpochSeconds } from '@/shared/time/startDate';
import { installUtcOffset } from '@/__tests__/__shared__/fixedOffsetDate';
import { INSIGHTS_CONFIG, maxAgeDaysFor } from '@/features/insights/lib/config';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => ({
        isRouteMatchingEnabled: () => false,
      }),
      () => ({
        isRouteMatchingEnabled: () => true,
      }),
    ]
  )
);

afterAll(settleVariants);

describe('insightsParams', () => {
  beforeAll(() => {
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
  });

  describe.each([
    ['UTC+10', 10, '2026-09-15T22:00:00'],
    ['UTC-7', -7, '2026-09-15T05:00:00'],
  ])('the insights week input at %s', (_zone, offset, localTime) => {
    let restoreClock: () => void;

    beforeEach(() => {
      restoreClock = installUtcOffset(offset, Date.parse('2026-09-15T12:00:00Z'));
    });

    afterEach(() => restoreClock());

    it('hands wall-clock now to the engine for the week comparison', () => {
      expect(buildInsightsParams().currentEnd).toBe(startDateLocalToEpochSeconds(localTime));
    });
  });
});

vaultDescribe('insightsPrWindow', () => {
  beforeAll(() => {
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
  });

  /**
   * Scenario: the recent record window and outing floor sent to the engine.
   * Expected behaviour: both come from the insights config, so changing the
   * section_pr bound changes what the engine returns.
   */

  describe('recent record params', () => {
    it('carries the section_pr window and the outing floor', () => {
      const params = buildInsightsParams();
      expect(params.recentPrWindowDays).toBe(maxAgeDaysFor('section_pr'));
      expect(params.recentPrWindowDays).toBeGreaterThan(7);
      expect(params.recentPrMinOutings).toBe(INSIGHTS_CONFIG.repetition.section_pr_min_outings);
    });
  });
});

vaultDescribe('staleOpportunityLimit', () => {
  beforeAll(() => {
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
  });

  /**
   * Scenario: the panel cap for stale_pr cards and the number of opportunities
   * the engine returns were one value. Expected behaviour: the engine limit has
   * its own knob, and the panel cap for stale_pr is not overridden because the
   * generator only ever emits one card.
   */

  describe('stale_pr opportunity limit', () => {
    it('reads its own threshold, not the panel cap', () => {
      const { surface, thresholds } = INSIGHTS_CONFIG;
      expect(surface.maxPerCategoryOverride.stale_pr).toBeUndefined();
      expect(buildInsightsParams().staleMaxOpportunities).toBe(thresholds.staleMaxOpportunities);
      expect(thresholds.staleMaxOpportunities).toBeGreaterThan(surface.maxPerCategory);
    });

    it('keeps the engine limit when the panel cap changes', () => {
      const original = INSIGHTS_CONFIG.surface.maxPerCategory;
      const before = buildInsightsParams().staleMaxOpportunities;
      INSIGHTS_CONFIG.surface.maxPerCategory = 1;
      try {
        expect(buildInsightsParams().staleMaxOpportunities).toBe(before);
      } finally {
        INSIGHTS_CONFIG.surface.maxPerCategory = original;
      }
    });
  });
});
