import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { SectionPopup } from '@/features/maps/components/regional/SectionPopup';
import type { FrequentSection, Insight } from '@/types';
import { initialiseI18n } from '@/i18n';
import { loadableLocales } from '@/i18n/localeBundles';
import { RouteInsightContent } from '@/features/insights/components/content/RouteInsightContent';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => mockMetric,
    }),
    () => ({
      useMetricSystem: () => true,
      useTheme: () => ({ isDark: false }),
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => jest.requireActual('@/shared/app/navigation'),
    () => ({ navigateTo: jest.fn() }),
  ])
);

let mockMetric = true;

const SECTION = {
  id: 's1',
  sectionType: 'auto',
  name: 'Hill',
  sportTypes: ['Run'],
  polyline: [],
  distanceMeters: 4210,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
} as FrequentSection;

async function textOf(section: FrequentSection): Promise<string> {
  const { toJSON } = await render(
    <SectionPopup section={section} bottom={0} onClose={() => undefined} />
  );
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') texts.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') walk((node as { children?: unknown }).children);
  };
  walk(toJSON());
  return texts.join('');
}

const SECTIONSectionPopup = {
  id: 'orchard-drag',
  sectionType: 'auto',
  name: 'Orchard drag',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'],
  routeIds: ['r1'],
  visitCount: 26,
  createdAt: '2026-01-01T00:00:00Z',
} as FrequentSection;

const renderPopup = (section: FrequentSection) =>
  render(<SectionPopup section={section} bottom={0} onClose={jest.fn()} />);

afterAll(settleVariants);

describe('SectionPopup', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  beforeEach(() => {
    mockMetric = true;
  });

  // Scenario: an athlete on imperial units taps a 4210 m section on the map.
  // Expected behaviour: the popup shows miles, not metres.

  describe('SectionPopup distance', () => {
    it('shows miles under imperial units', async () => {
      mockMetric = false;
      expect(await textOf(SECTION)).toContain('2.6');
      expect(await textOf(SECTION)).not.toContain('4210');
    });

    it('shows kilometres under metric units', async () => {
      mockMetric = true;
      expect(await textOf(SECTION)).toContain('4.2');
    });
  });

  // Scenario: an athlete taps a section last ridden on 14 November 2023.
  // Expected behaviour: the popup subtitle reads distance, traversals, then that day.

  describe('SectionPopup last traversal', () => {
    vaultIt('shows the last traversal day after the traversals count', async () => {
      const text = await textOf({ ...SECTION, lastDate: Date.UTC(2023, 10, 14) / 1000 });
      expect(text).toMatch(/sections\.traversalsCount.*Nov/);
      expect(text).toContain('14');
    });

    vaultIt('shows no date for a section with no included traversal', async () => {
      const text = await textOf({ ...SECTION, lastDate: null });
      expect(text).not.toMatch(/Nov|Jan|Dec/);
      expect(text).toBe('Hill4.2 km · sections.traversalsCount');
    });
  });
});

vaultDescribe('SectionPopup', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  describe('SectionPopupRealI18n', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/app/navigation', 0);
    });

    // Mock split: react-i18next is the real instance
    /**
     * Scenario: an athlete taps a section that 26 traversals have taken, nine
     * activities among them, on the regional map.
     * Expected behaviour: the card reads the distance and the traversals once each,
     * with no activities count, and names the routes only when the section belongs
     * to one.
     */

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    describe('section popup counts', () => {
      it('reads the distance and the traversals once, with no activities count', async () => {
        await renderPopup(SECTIONSectionPopup);
        expect(screen.getByText('1.2 km · 26 traversals')).toBeTruthy();
        expect(screen.queryByText(/activit/i)).toBeNull();
      });

      it('names the routes once the section belongs to one', async () => {
        await renderPopup(SECTIONSectionPopup);
        expect(screen.getByText('1 route')).toBeTruthy();
      });

      it('names no routes when the section belongs to none', async () => {
        await renderPopup({ ...SECTIONSectionPopup, routeIds: [] });
        expect(screen.queryByText(/route/i)).toBeNull();
      });
    });
  });

  describe('passCountTerm', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/app/navigation', 1);
    });

    /**
     * Scenario: a section's pass count was printed as visits on some surfaces, as a bare '×'
     * on others and as traversals on the rest, and a route's activity count as attempts.
     *
     * Expected behaviour: every surface counts a section in traversals and a route in
     * activities, and no locale still carries the retired visit and attempt keys.
     */

    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    describe('section pass counts', () => {
      it('the map popup counts a section in traversals', async () => {
        const section = {
          id: 'quarry',
          sectionType: 'auto',
          name: 'Quarry climb',
          sportTypes: ['Run'],
          polyline: [],
          distanceMeters: 1200,
          activityIds: ['a1'],
          visitCount: 34,
          createdAt: '2026-01-01T00:00:00Z',
        } as FrequentSection;
        await render(<SectionPopup section={section} bottom={0} onClose={jest.fn()} />);
        expect(screen.getByText(/34 traversals/)).toBeTruthy();
        expect(screen.queryByText(/visits?\b/)).toBeNull();
      });

      it('counts one pass in the singular', async () => {
        const section = {
          id: 'ford',
          sectionType: 'auto',
          name: 'Ford lane',
          sportTypes: ['Ride'],
          polyline: [],
          distanceMeters: 400,
          activityIds: ['a1'],
          visitCount: 1,
          createdAt: '2026-01-01T00:00:00Z',
        } as FrequentSection;
        await render(<SectionPopup section={section} bottom={0} onClose={jest.fn()} />);
        expect(screen.getByText(/1 traversal\b/)).toBeTruthy();
      });
    });

    describe('route pass counts', () => {
      it('the route insight sheet counts a route in activities', async () => {
        const insight = {
          id: 'r1',
          category: 'route',
          priority: 1,
          title: 'Routes',
          icon: 'map-marker-path',
          iconTone: 'neutral',
          timestamp: 0,
          isNew: false,
          supportingData: {
            routes: [
              {
                rowKey: 'canal:Ride',
                routeId: 'canal',
                routeName: 'Canal loop',
                sportType: 'Ride',
                isRecentRecord: false,
                trend: 0,
                bestTime: 1800,
                daysSinceLast: 3,
                attemptCount: 7,
                recentEfforts: [],
                navigationTarget: '/route/canal',
              },
            ],
          },
        } as unknown as Insight;
        await render(<RouteInsightContent insight={insight} />);
        expect(screen.getByText(/7 activities/)).toBeTruthy();
        expect(screen.queryByText(/attempts?\b/)).toBeNull();
      });
    });

    describe('retired count keys', () => {
      it.each(loadableLocales())('%s carries no visit or attempt count', (locale) => {
        const bundle = resolvedLocale(locale) as unknown as Record<string, Record<string, unknown>>;
        const keys = (group: Record<string, unknown> | undefined) => Object.keys(group ?? {});
        expect(keys(bundle.sections).filter((k) => k.startsWith('visitsCount'))).toEqual([]);
        const route = (bundle.insights as Record<string, Record<string, unknown>> | undefined)
          ?.route;
        expect(keys(route).filter((k) => k.startsWith('attempts'))).toEqual([]);
      });
    });
  });
});
