import { fireEvent, render } from '@testing-library/react-native';
import '@/composition/gallery';
import { findVariant, GALLERY_ENTRIES, galleryEnabled } from '@/shared/gallery/registry';
import committedCatalogue from '../../../../scripts/lib/galleryCatalogue.json';
import fs from 'fs';
import path from 'path';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { TopSafeAreaProvider } from '@/shared/app/TopSafeAreaContext';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}),
    () => {
      const stub = require('@/__tests__/__shared__/veloqrsStub');
      const { feedCard } = require('@/__tests__/__shared__/feedCard');
      return stub.withOverrides({
        activities: {
          ...stub.activities,
          getFeedCards: () => [
            feedCard({
              id: 'demo-test-0',
              name: 'Morning ride',
              sportType: 'Ride',
              startDateLocal: '2026-12-05T07:12:00',
              distance: 42_200,
              movingTime: 5530,
              elevationGain: 640,
              hasGps: true,
            }),
          ],
        },
      });
    },
  ])
);

jest.mock('react-i18next', () => {
  const { t } = require('@/__tests__/__shared__/i18nMock').keysWithValues().useTranslation();
  return {
    ...jest.requireActual('react-i18next'),
    useTranslation: () => ({ t, i18n: { language: 'en' } }),
  };
});

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => jest.requireActual('@/shared/app/NetworkContext'),
    () => ({
      ...jest.requireActual('@/shared/app/NetworkContext'),
      useNetwork: () => ({ offlineIndicator: 'none', isOnline: true }),
    }),
  ])
);

const STATES: Record<string, { job: string; label: string }> = {
  running: { job: 'streamBackfill', label: 'backgroundJobs.row.running' },
  'waiting-on-share': { job: 'streamBackfill', label: 'backgroundJobs.row.waiting' },
  paused: { job: 'elevationBackfill', label: 'backgroundJobs.row.paused' },
  failed: { job: 'partRepair', label: 'backgroundJobs.row.failed' },
  held: { job: 'garminPull', label: 'backgroundJobs.row.held' },
  done: { job: 'cutover', label: 'backgroundJobs.row.done' },
};

// Jobs that rest sit under All jobs, which starts folded.
const RESTING = new Set(['paused', 'done']);

const KEBAB = /^[a-z0-9-]+$/;

const ROOT = path.resolve(__dirname, '../../../..');

afterAll(settleVariants);

describe('backgroundJobsGallery', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/NetworkContext', 0);
  });

  // Scenario: the Background jobs list is reachable in every row state without a live engine.
  // Expected behaviour: each variant draws the tone label of the state it is named for.

  describe('background jobs gallery entry', () => {
    it.each(Object.entries(STATES))('draws the %s state', (name, { job, label }) => {
      const found = findVariant('background-jobs-list', name);
      expect(found).toBeDefined();
      const tree = render(found!.entry.render(found!.variant.props));
      if (RESTING.has(name)) fireEvent.press(tree.getByTestId('background-jobs-all'));
      expect(tree.getByTestId(`background-job-${job}`)).toBeTruthy();
      expect(tree.getAllByText(label).length).toBeGreaterThan(0);
      tree.unmount();
    });
  });

  describe('job error gallery entries', () => {
    beforeAll(() => {
      useVariant('@/shared/app/NetworkContext', 1);
    });

    it('draws a row for each error reason of a job page', () => {
      const found = findVariant('background-job-errors', 'three-reasons');
      expect(found).toBeDefined();
      const tree = render(found!.entry.render(found!.variant.props));
      expect(tree.getAllByTestId(/^background-job-error-/)).toHaveLength(3);
      tree.unmount();
    });

    it('lists the activities under a reason', () => {
      const found = findVariant('job-error-activities', 'activities');
      expect(found).toBeDefined();
      const tree = render(
        <TopSafeAreaProvider>{found!.entry.render(found!.variant.props)}</TopSafeAreaProvider>
      );
      expect(tree.getAllByTestId(/^job-error-activity-/)).toHaveLength(3);
      tree.unmount();
    });
  });
});

describe('strength gallery entries', () => {
  // Scenario: the docs show the strength start screen, the live workout and the focus view.
  // Expected behaviour: each variant draws from its own props, with no live engine.
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/NetworkContext', 1);
  });

  const drawn = (entry: string, variant: string) => {
    const found = findVariant(entry, variant);
    expect(found).toBeDefined();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <TopSafeAreaProvider>{found!.entry.render(found!.variant.props)}</TopSafeAreaProvider>
      </QueryClientProvider>
    );
  };

  it('draws the start screen with earlier sessions and saved workouts', () => {
    const tree = drawn('strength-start', 'history');
    expect(tree.getByTestId('strength-start-group-0')).toBeTruthy();
    expect(tree.getByTestId('strength-start-workout-0')).toBeTruthy();
    tree.unmount();
  });

  it('draws the live workout with its sets and the bar for the set in hand', () => {
    const tree = drawn('strength-live-workout', 'mid-set');
    expect(tree.getByTestId('strength-exercise-0')).toBeTruthy();
    expect(tree.getByTestId('strength-now-bar')).toBeTruthy();
    tree.unmount();
  });

  it.each(['set', 'rest'])('draws the focus view in the %s phase', (variant) => {
    const tree = drawn('strength-focus', variant);
    expect(tree.getByTestId('strength-focus-exercise')).toBeTruthy();
    tree.unmount();
  });
});

describe('library actions gallery entry', () => {
  // Scenario: the docs show the Sign out and Delete library rows, which a demo library hides.
  // Expected behaviour: the entry draws both rows with no signed-in session behind it.
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/NetworkContext', 1);
  });

  it('draws both rows although the app is in demo mode', () => {
    const found = findVariant('library-actions', 'signed-in');
    expect(found).toBeDefined();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = render(
      <QueryClientProvider client={client}>
        {found!.entry.render(found!.variant.props)}
      </QueryClientProvider>
    );
    expect(tree.getByTestId('settings-logout-button')).toBeTruthy();
    expect(tree.getByTestId('settings-logout-clear-button')).toBeTruthy();
    tree.unmount();
  });
});

describe('registry', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app/NetworkContext', 1);
  });

  // The native engine does not run under Jest: the feed read answers a card in
  // the shape the demo library's first activity reads as.

  // The app root mounts the network provider the status pills read; a render here has none.

  describe('gallery registry', () => {
    it('gives every entry a unique filename-safe id', () => {
      const ids = GALLERY_ENTRIES.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(KEBAB);
    });

    it('gives every id and variant pair a unique filename-safe name', () => {
      const pairs: string[] = [];
      for (const entry of GALLERY_ENTRIES) {
        expect(entry.variants.length).toBeGreaterThan(0);
        for (const variant of entry.variants) {
          expect(variant.name).toMatch(KEBAB);
          pairs.push(`${entry.id}/${variant.name}`);
        }
      }
      expect(new Set(pairs).size).toBe(pairs.length);
    });

    it('names a source file that exists for every entry', () => {
      for (const entry of GALLERY_ENTRIES) {
        expect(fs.existsSync(path.join(ROOT, entry.source))).toBe(true);
      }
    });

    it('seeds Button, StatTile and EmptyState', () => {
      expect(GALLERY_ENTRIES.map((e) => e.id)).toEqual(
        expect.arrayContaining(['button', 'stat-tile', 'empty-state'])
      );
    });

    it('finds a variant by entry and name, and nothing for an unknown pair', () => {
      expect(findVariant('button', 'primary-md')).toBeDefined();
      expect(findVariant('button', 'nope')).toBeUndefined();
      expect(findVariant('nope', 'primary-md')).toBeUndefined();
    });

    it('is off in a production build', () => {
      expect(galleryEnabled(false)).toBe(false);
      expect(galleryEnabled(true)).toBe(true);
    });

    const FEATURE_SURFACES: Record<string, string> = {
      'summary-card': 'src/features/home/components/SummaryCard.tsx',
      'activity-card': 'src/features/activity/components/ActivityCard.tsx',
      'activity-detail-card': 'src/features/activity/components/ActivityDetailCard.tsx',
      'section-row': 'src/features/routes/components/SectionRow.tsx',
      'route-row': 'src/features/routes/components/RouteRow.tsx',
      'fitness-chart': 'src/features/fitness/components/FitnessChart.tsx',
      'form-zone-chart': 'src/features/fitness/components/FormZoneChart.tsx',
      'insight-list-card': 'src/features/insights/components/InsightListCard.tsx',
      'detail-hero': 'src/shared/ui/DetailHero.tsx',
      'zone-time-card': 'src/features/activity/components/ZoneTimeCard.tsx',
      'hr-zones-chart': 'src/features/activity/components/HRZonesChart.tsx',
      'power-zones-chart': 'src/features/activity/components/PowerZonesChart.tsx',
    };

    describe('feature surfaces render from the demo library', () => {
      const cases = Object.keys(FEATURE_SURFACES).flatMap((id) => {
        const found = GALLERY_ENTRIES.find((e) => e.id === id);
        return (found?.variants ?? []).map((v) => [`${id}/${v.name}`, id, v.name] as const);
      });

      it('lists the variants to render', () => {
        expect(cases.length).toBeGreaterThanOrEqual(Object.keys(FEATURE_SURFACES).length * 2);
      });

      it.each(cases)('%s', (_label, id, name) => {
        const found = findVariant(id, name);
        expect(found).toBeDefined();
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const tree = render(
          React.createElement(
            QueryClientProvider,
            { client },
            React.createElement(
              MapPreferencesProvider,
              null,
              found!.entry.render(found!.variant.props)
            )
          )
        );
        tree.unmount();
      });
    });
    it('draws a chart card header value and trend from a chart-card variant', () => {
      const found = findVariant('chart-card', 'value-up');
      expect(found).toBeDefined();
      const tree = render(found!.entry.render(found!.variant.props));
      expect(tree.getByTestId('gallery-value-up-header-value', { hidden: true })).toBeTruthy();
      tree.unmount();
    });

    describe('the shared components render every variant', () => {
      const SHARED_IDS = [
        'floating-pill',
        'floating-pill-stack',
        'map-sheet-toggle-handle',
        'track-preview',
        'body-not-downloaded',
        'permission-notice',
        'open-settings-button',
        'device-attribution',
        'language-list',
        'tip-buttons',
        'hero-date-line',
        'hero-name-row',
        'hero-peek',
        'hero-stats-row',
        'chart-readout',
        'block-list-editor',
        'circle-option-row',
        'collapsible-section',
        'chrome-icon',
        'external-link-row',
        'fit-text',
        'inline-link',
        'progress-row',
        'sheet-actions',
        'stepper-control',
      ];
      const cases = SHARED_IDS.flatMap((id) => {
        const found = GALLERY_ENTRIES.find((e) => e.id === id);
        return (found?.variants ?? []).map((v) => [`${id}/${v.name}`, id, v.name] as const);
      });

      it('has an entry with variants for each', () => {
        for (const id of SHARED_IDS) {
          expect(GALLERY_ENTRIES.find((e) => e.id === id)?.variants.length).toBeGreaterThan(0);
        }
      });

      it.each(cases)('%s', (_label, id, name) => {
        const found = findVariant(id, name);
        expect(found).toBeDefined();
        const tree = render(found!.entry.render(found!.variant.props));
        tree.unmount();
      });
    });
  });
});

describe('the sources fixtures', () => {
  it('draws the list of two sources with the add row, and one added source', () => {
    const two = findVariant('sources-list', 'two-sources');
    expect(two).toBeDefined();
    const tree = render(two!.entry.render(two!.variant.props));
    expect(tree.getByTestId('source-row-intervals', { hidden: true })).toBeTruthy();
    expect(tree.getByTestId('source-row-garmin', { hidden: true })).toBeTruthy();
    expect(tree.getByTestId('sources-add', { hidden: true })).toBeTruthy();
    tree.unmount();

    const added = findVariant('sources-list', 'added-source');
    expect(added).toBeDefined();
    const addedTree = render(added!.entry.render(added!.variant.props));
    expect(addedTree.getByTestId('source-row-garmin', { hidden: true })).toBeTruthy();
    expect(addedTree.queryByTestId('source-row-intervals', { hidden: true })).toBeNull();
    addedTree.unmount();
  });

  it('draws the wellness order with two connectors', () => {
    const found = findVariant('wellness-connector-order', 'two-connectors');
    expect(found).toBeDefined();
    const tree = render(found!.entry.render(found!.variant.props));
    expect(tree.getByTestId('wellness-order-row-intervals', { hidden: true })).toBeTruthy();
    expect(tree.getByTestId('wellness-order-row-garmin', { hidden: true })).toBeTruthy();
    tree.unmount();
  });
});

describe('the committed gallery catalogue', () => {
  it('lists every entry and variant name the registry holds, so docs pages are checked against it', () => {
    const fromRegistry = Object.fromEntries(
      GALLERY_ENTRIES.map((e) => [e.id, e.variants.map((v) => v.name)])
    );

    expect(committedCatalogue).toEqual(fromRegistry);
  });
});
