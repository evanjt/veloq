import fs from 'fs';
import path from 'path';
import React from 'react';
import { render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { GALLERY_ENTRIES, galleryEnabled, findVariant } from '../registry';

// The native engine does not run under Jest: the feed read answers a card in
// the shape the demo library's first activity reads as.
jest.mock('veloqrs', () => {
  const stub = require('../../../__tests__/__shared__/veloqrsStub');
  const { feedCard } = require('../../../__tests__/__shared__/feedCard');
  return stub.withOverrides({
    activities: {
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
      getActivityDetailData: () => undefined,
    },
  });
});
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('react-i18next', () =>
  require('../../../__tests__/__shared__/i18nMock').keysWithValues()
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));

// The app root mounts the network provider the status pills read; a render here has none.
jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ offlineIndicator: 'none', isOnline: true }),
}));

const KEBAB = /^[a-z0-9-]+$/;
const ROOT = path.resolve(__dirname, '../../../..');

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

  vaultIt(
    'has a typical and a sparse variant for every feature surface, sourced from its file',
    () => {
      for (const [id, source] of Object.entries(FEATURE_SURFACES)) {
        const found = GALLERY_ENTRIES.find((e) => e.id === id);
        expect(found?.source).toBe(source);
        const names = found?.variants.map((v) => v.name) ?? [];
        expect(names).toEqual(expect.arrayContaining(['typical', 'sparse']));
      }
    }
  );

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
