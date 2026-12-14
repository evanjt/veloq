import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { render } from '@testing-library/react-native';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import {
  WHATS_NEW_SLIDES,
  getAllSlides,
  getSlidesSince,
  getTutorialSlidesFor,
} from '@/features/settings/components/whatsNew/slides';
import { resolveShowMeRoute, type TourLibrary } from '@/features/settings/lib/tour/tourShowMe';
import {
  TOUR_DEMO_ATTEMPTS,
  demoHistogram,
  demoLineStretches,
  pearsonR,
} from '@/features/settings/lib/tour/tourSectionDemo';
import { SectionPerformanceSlide } from '@/features/settings/components/whatsNew/SectionPerformanceSlide';
import { RoutesSlide } from '@/features/settings/components/whatsNew/RoutesSlide';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { EXPERIMENTAL_FEATURES } from '@/features/settings/lib/experimentalFeatures';
import { InsightsSlide } from '@/features/settings/components/whatsNew/InsightsSlide';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () => require('@/__tests__/__shared__/veloqrsStub'),
    ],
    1
  )
);

const LOCALES_DIR = path.join(__dirname, '../../../../../i18n/locales');

const ENGLISH = /^en(-|$)/;

const SLIDE_KEYS = [
  'sectionPageTitle',
  'sectionPageBody',
  'sectionPageTrendR',
  'sectionPageLine',
  'routesTitle',
  'routesBody',
] as const;

function slideOf(titleKey: string) {
  const slide = getTutorialSlidesFor(null).find((s) => s.titleKey === titleKey);
  if (!slide) throw new Error(`no tour slide titled ${titleKey}`);
  return slide;
}

const EMPTY_LIBRARY: TourLibrary = {
  hasActivities: false,
  cutoverChanged: false,
  usesGarmin: false,
};

const FULL_LIBRARY: TourLibrary = {
  hasActivities: true,
  sectionId: 'col-du-test',
  routeId: 'harbour-loop',
  cutoverChanged: false,
  usesGarmin: false,
};

function lookup(bundle: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      bundle
    );
}

const LOCALES_DIRInsightsSlideStrings = path.join(process.cwd(), 'src/i18n/locales');

afterAll(settleVariants);

describe('slides', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  // Scenario: the tour describes sections, the app's central feature, and routes. The section page
  // charts every attempt over time with a trend, the spread of times, the seconds won or lost along
  // the section and the line coloured where they were won or lost; the tour offered only a slide
  // on trimming, no routes slide, and no way into either page.
  //
  // Expected behaviour: the 0.4.0 tour carries a sections slide drawing those four pictures on fixed
  // demo attempts, and a routes slide, each with a Show Me that opens the athlete's most visited
  // section or route, and none while there is no such section or route.

  describe('the tour', () => {
    vaultIt('carries a sections slide followed by a routes slide', () => {
      const titles = getTutorialSlidesFor(null).map((s) => s.titleKey);
      const at = titles.indexOf('whatsNew.v040.sectionPageTitle');
      expect(titles.slice(at, at + 2)).toEqual([
        'whatsNew.v040.sectionPageTitle',
        'whatsNew.v040.routesTitle',
      ]);
    });

    vaultIt('no longer gives section trimming a slide of its own', () => {
      const titles = getAllSlides().map((s) => s.titleKey);
      expect(titles).not.toContain('whatsNew.v030.sectionTrimTitle');
    });
  });

  describe('the sections and routes Show Me', () => {
    const sections = slideOf('whatsNew.v040.sectionPageTitle');
    const routes = slideOf('whatsNew.v040.routesTitle');
    const library = (places: { sectionId?: string; routeId?: string }): TourLibrary => ({
      hasActivities: true,
      cutoverChanged: false,
      usesGarmin: false,
      ...places,
    });

    it('opens the most visited section', () => {
      expect(
        resolveShowMeRoute(sections, library({ sectionId: 's-busy', routeId: 'r-busy' }))
      ).toBe('/section/s-busy');
    });

    it('opens the route with the most activities', () => {
      expect(resolveShowMeRoute(routes, library({ sectionId: 's-busy', routeId: 'r-busy' }))).toBe(
        '/route/r-busy'
      );
    });

    it('offers no Show Me when the library has none', () => {
      expect(resolveShowMeRoute(sections, library({}))).toBeUndefined();
      expect(resolveShowMeRoute(routes, library({}))).toBeUndefined();
    });

    it('offers no Show Me when only the other kind exists', () => {
      expect(resolveShowMeRoute(sections, library({ routeId: 'r-busy' }))).toBeUndefined();
      expect(resolveShowMeRoute(routes, library({ sectionId: 's-busy' }))).toBeUndefined();
    });

    vaultIt('leaves a slide with a fixed route on that route', () => {
      const settings = getTutorialSlidesFor(null).find((s) => s.showMeRoute === '/record');
      expect(settings).toBeDefined();
      expect(
        resolveShowMeRoute(settings!, library({ sectionId: 's-busy', routeId: 'r-busy' }))
      ).toBe('/record');
    });
  });

  describe('the demo attempts the sections slide draws', () => {
    vaultIt(
      'reads a perfect rise as 1, a perfect fall as -1, and a flat series as no coefficient',
      () => {
        expect(pearsonR([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 10);
        expect(pearsonR([1, 2, 3, 4], [40, 30, 20, 10])).toBeCloseTo(-1, 10);
        expect(pearsonR([1, 2, 3, 4], [5, 5, 5, 5])).toBeNull();
        expect(pearsonR([1], [5])).toBeNull();
      }
    );

    vaultIt('gets faster over time, so the trend coefficient is negative', () => {
      const r = pearsonR(
        TOUR_DEMO_ATTEMPTS.map((_, i) => i),
        TOUR_DEMO_ATTEMPTS.map((a) => a.timeSecs)
      );
      expect(r).not.toBeNull();
      expect(r!).toBeLessThan(-0.5);
    });

    vaultIt('puts every attempt in exactly one histogram bin', () => {
      const bins = demoHistogram(6);
      expect(bins).toHaveLength(6);
      expect(bins.reduce((sum, n) => sum + n, 0)).toBe(TOUR_DEMO_ATTEMPTS.length);
    });

    vaultIt('colours both a won and a lost stretch on the line', () => {
      const kinds = new Set(demoLineStretches().map((s) => s.kind));
      expect(kinds.has('won')).toBe(true);
      expect(kinds.has('lost')).toBe(true);
    });
  });

  describe('the sections and routes slides', () => {
    vaultIt(
      "captions the three chart pictures with the section panel's own view names",
      async () => {
        const tree = await render(<SectionPerformanceSlide />);
        await layoutViews(tree, 320, 300);
        const { getByText } = tree;
        for (const key of [
          'sections.viewOverTime',
          'sections.viewSpread',
          'sections.viewAheadOrBehind',
        ]) {
          expect(getByText(key)).toBeTruthy();
        }
        for (const key of ['sectionPageLine', 'sectionPageTrendR']) {
          expect(getByText(`whatsNew.v040.${key}`)).toBeTruthy();
        }
      }
    );

    vaultIt('renders the routes picture', async () => {
      const { getByTestId } = await render(<RoutesSlide />);
      expect(getByTestId('tour-routes-picture')).toBeTruthy();
    });

    vaultIt('has a value for every key in every locale', () => {
      for (const file of fs.readdirSync(LOCALES_DIR)) {
        const bundle = resolvedLocale(file.replace('.json', ''));
        for (const key of SLIDE_KEYS) {
          const value: unknown = bundle.whatsNew.v040[key];
          expect(`${file} ${key} ${typeof value}`).toBe(`${file} ${key} string`);
        }
        expect(bundle.whatsNew.v040.sectionPageTrendR).toContain('{{r}}');
      }
    });
  });

  // Scenario: an athlete signs in for the first time. The tour opens while the first load is still
  // running, over a library with no activities, sections or routes yet.
  //
  // Expected behaviour: the tour is its own list, opening on the two setup slides the athlete acts
  // on, the map style and the notifications, and carrying no first-load, feed or activity page and
  // no release-only slide such as the section preview. A slide whose Show Me would land on a screen
  // with nothing in it offers no Show Me until that screen holds data.

  describe('the first-run tour', () => {
    const tutorial = getTutorialSlidesFor(null);

    it('leaves out a held setup slide and keeps every other slide in order', () => {
      const held = getTutorialSlidesFor(null, ['notifications']);
      expect(held.map((slide) => slide.setup).filter(Boolean)).toEqual(['garmin', 'backup']);
      expect(held).toEqual(tutorial.filter((slide) => slide.setup !== 'notifications'));
      expect(getTutorialSlidesFor(['notifications', 'backup'], ['notifications'])).toEqual(
        tutorial.filter((slide) => slide.setup === 'backup')
      );
    });

    vaultIt('is its own list rather than every release slide in ship order', () => {
      expect(tutorial.map((s) => s.titleKey)).not.toEqual(getAllSlides().map((s) => s.titleKey));
    });

    vaultIt('opens on the map styles and the notifications setup, and ends on backup', () => {
      expect(tutorial.map((s) => s.titleKey)).toEqual([
        'whatsNew.v022.mapStylesTitle',
        'whatsNew.tutorial.notificationsTitle',
        'whatsNew.tutorial.garminTitle',
        'whatsNew.v040.recordingTitle',
        'whatsNew.v040.mapsWidgetsTitle',
        'whatsNew.v040.rebuiltTitle',
        'whatsNew.v040.sectionPageTitle',
        'whatsNew.v040.routesTitle',
        'whatsNew.v030.backupTitle',
      ]);
      expect(tutorial[1].setup).toBe('notifications');
    });

    vaultIt('holds no page about the first load, the feed or an activity', () => {
      const titles = tutorial.map((s) => s.titleKey);
      expect(titles).not.toContain('whatsNew.tutorial.firstLoadTitle');
      expect(titles).not.toContain('whatsNew.tutorial.feedTitle');
      expect(titles).not.toContain('whatsNew.tutorial.activityTitle');
    });

    vaultIt(
      'draws a picture under every slide, so none shows an empty field under its text',
      () => {
        // Reads the lazy getter's presence without loading the picture's module.
        const bare = tutorial.filter((s) => !Object.prototype.hasOwnProperty.call(s, 'Component'));
        expect(bare.map((s) => s.titleKey)).toEqual([]);
      }
    );

    vaultIt('holds no slide that opens the section preview', () => {
      expect(tutorial.map((s) => s.showMeRoute)).not.toContain('/detection-preview');
    });
  });

  describe("What's New 0.4.0", () => {
    const release = WHATS_NEW_SLIDES['0.4.0'];
    const LOOK = 'whatsNew.v040.lookTitle';
    const CHANGES = 'whatsNew.v040.changesTitle';

    vaultIt(
      'sells the release in six slides, opening on the notifications, then names the other changes',
      () => {
        expect(release.map((s) => s.titleKey)).toEqual([
          'whatsNew.tutorial.notificationsTitle',
          'whatsNew.tutorial.garminTitle',
          'whatsNew.v040.recordingTitle',
          LOOK,
          'whatsNew.v040.mapsWidgetsTitle',
          'whatsNew.v040.rebuiltTitle',
          CHANGES,
        ]);
        expect(release[0].setup).toBe('notifications');
      }
    );

    it('draws a picture under every slide', () => {
      const bare = release.filter((s) => !Object.prototype.hasOwnProperty.call(s, 'Component'));
      expect(bare.map((s) => s.titleKey)).toEqual([]);
    });

    vaultIt('shares every slide but the look and the changes with the tour', () => {
      const inTour = new Set(getTutorialSlidesFor(null).map((s) => s.titleKey));
      const releaseOnly = [LOOK, CHANGES];
      const missing = release.filter(
        (s) => !releaseOnly.includes(s.titleKey) && !inTour.has(s.titleKey)
      );
      expect(missing.map((s) => s.titleKey)).toEqual([]);
      for (const titleKey of releaseOnly) expect(inTour.has(titleKey)).toBe(false);
    });

    vaultIt('holds no slide that opens the section preview', () => {
      expect(release.map((s) => s.showMeRoute)).not.toContain('/detection-preview');
    });

    vaultIt('renders a picture for each new slide', async () => {
      const ids: Record<string, string> = {
        'whatsNew.v040.recordingTitle': 'tour-recording-picture',
        [LOOK]: 'tour-look-picture',
        'whatsNew.v040.mapsWidgetsTitle': 'tour-maps-widgets-picture',
        'whatsNew.v040.rebuiltTitle': 'tour-sections-rebuilt-picture',
        [CHANGES]: 'tour-changes-picture',
      };
      for (const slide of release.filter((s) => ids[s.titleKey])) {
        const { Component } = slide;
        const { getByTestId, unmount } = await render(React.createElement(Component));
        expect(getByTestId(ids[slide.titleKey])).toBeTruthy();
        unmount();
      }
    });
  });

  describe("What's New 0.5.0", () => {
    const TITLES = [
      'whatsNew.v050.garminSignInTitle',
      'whatsNew.v050.strengthTitle',
      'whatsNew.v050.libraryTitle',
      'whatsNew.v050.linkedBrowserTitle',
      'whatsNew.v050.pointSheetTitle',
      'whatsNew.v050.courseTitle',
    ];

    it('introduces the release to an athlete upgrading from 0.4.1, in release-note order', () => {
      expect(getSlidesSince('0.4.1').map((s) => s.titleKey)).toEqual(TITLES);
    });

    it('names no feature that is still behind the experimental switch', () => {
      const switched = EXPERIMENTAL_FEATURES.map((f) => f.key as string);
      for (const slide of WHATS_NEW_SLIDES['0.5.0']) {
        expect(switched).not.toContain(slide.experimental);
      }
    });

    it('draws a picture under every slide', () => {
      const bare = WHATS_NEW_SLIDES['0.5.0'].filter(
        (s) => !Object.prototype.hasOwnProperty.call(s, 'Component')
      );
      expect(bare.map((s) => s.titleKey)).toEqual([]);
    });

    it('offers no Show Me into a screen with nothing in it', () => {
      const offered = WHATS_NEW_SLIDES['0.5.0']
        .filter((slide) => resolveShowMeRoute(slide, EMPTY_LIBRARY) !== undefined)
        .map((slide) => slide.titleKey);
      expect(offered).toEqual([
        'whatsNew.v050.strengthTitle',
        'whatsNew.v050.libraryTitle',
        'whatsNew.v050.linkedBrowserTitle',
      ]);
    });

    vaultIt('renders a picture for each slide', async () => {
      for (const slide of WHATS_NEW_SLIDES['0.5.0']) {
        const { Component } = slide;
        const { getByTestId, unmount } = await render(React.createElement(Component));
        expect(getByTestId('tour-release-picture')).toBeTruthy();
        unmount();
      }
    });

    vaultIt.each(fs.readdirSync(LOCALES_DIR).map((file) => file.replace('.json', '')))(
      'is translated in %s',
      (locale) => {
        const bundle = resolvedLocale(locale);
        const reference = resolvedLocale('en-GB');
        const keys = WHATS_NEW_SLIDES['0.5.0'].flatMap((s) => [
          s.titleKey,
          s.bodyKey,
          ...(s.showMeTip ? [s.showMeTip] : []),
        ]);
        for (const key of keys) {
          const value = lookup(bundle, key);
          expect(`${locale} ${key} ${typeof value}`).toBe(`${locale} ${key} string`);
          if (!ENGLISH.test(locale)) {
            expect(`${locale} ${key} ${value as string}`).not.toBe(
              `${locale} ${key} ${lookup(reference, key) as string}`
            );
          }
        }
      }
    );
  });

  describe('Show Me over the library the first run sees', () => {
    const tutorial = getTutorialSlidesFor(null);

    it('offers no Show Me into a screen with nothing in it', () => {
      const offered = tutorial
        .filter((slide) => resolveShowMeRoute(slide, EMPTY_LIBRARY) !== undefined)
        .map((slide) => slide.showMeRoute);
      expect(offered).toEqual(['/record', '/map-settings', '/backup-settings']);
    });

    it('offers no Show Me into sections or routes while only activities have landed', () => {
      const library: TourLibrary = {
        hasActivities: true,
        cutoverChanged: false,
        usesGarmin: false,
      };
      const offered = tutorial
        .filter((slide) => resolveShowMeRoute(slide, library) !== undefined)
        .map((slide) => slide.titleKey);
      expect(offered).not.toContain('whatsNew.v040.sectionPageTitle');
      expect(offered).not.toContain('whatsNew.v040.routesTitle');
      expect(offered).toContain('whatsNew.v022.mapStylesTitle');
    });

    it('offers every Show Me once the library holds data', () => {
      const routes = tutorial.map((slide) => resolveShowMeRoute(slide, FULL_LIBRARY));
      expect(routes).toEqual([
        '/',
        undefined,
        undefined,
        '/record',
        '/map-settings',
        undefined,
        '/section/col-du-test',
        '/route/harbour-loop',
        '/backup-settings',
      ]);
    });

    it('gates the release slides the same way', () => {
      const offered = getAllSlides()
        .filter((slide) => resolveShowMeRoute(slide, EMPTY_LIBRARY) !== undefined)
        .map((slide) => slide.showMeRoute);
      expect(offered).not.toContain('/insights?tab=sections');
      expect(offered).not.toContain('/insights?tab=routes');
      expect(offered).not.toContain('/fitness');
    });
  });

  describe('the first-run tour copy', () => {
    const keys = [...getTutorialSlidesFor(null), ...WHATS_NEW_SLIDES['0.4.0']]
      .filter(
        (s) =>
          s.titleKey.startsWith('whatsNew.tutorial.') || s.titleKey.startsWith('whatsNew.v040.')
      )
      .flatMap((s) => [s.titleKey, s.bodyKey, ...(s.showMeTip ? [s.showMeTip] : [])]);

    vaultIt.each(fs.readdirSync(LOCALES_DIR).map((file) => file.replace('.json', '')))(
      'is translated in %s',
      (locale) => {
        const bundle = resolvedLocale(locale);
        const reference = resolvedLocale('en-GB');
        for (const key of keys) {
          const value = lookup(bundle, key);
          expect(`${locale} ${key} ${typeof value}`).toBe(`${locale} ${key} string`);
          if (!ENGLISH.test(locale)) {
            expect(`${locale} ${key} ${value as string}`).not.toBe(
              `${locale} ${key} ${lookup(reference, key) as string}`
            );
          }
        }
      }
    );
  });
});

vaultDescribe('insightsSlideStrings', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: the insights tour slide named four categories in generic words, with no picture of
   * what a card looks like and no word on where one comes from.
   *
   * Expected behaviour: the slide draws example cards through the list card the Insights tab uses,
   * built by the generators that build the real ones, and one line says how an insight is made.
   * Every locale has that line, and the body stays one sentence with no claim about the home screen.
   */

  describe('the insights tour slide', () => {
    it('draws a section record and a fitness step as the Insights tab draws them', async () => {
      const { getAllByTestId } = await render(<InsightsSlide />);

      const ids = getAllByTestId(/^insight-card-.*(?<!-body)$/).map(
        (card) => card.props.testID as string
      );
      expect(ids).toHaveLength(2);
      expect(ids[0]).toMatch(/^insight-card-section_pr-/);
      expect(ids[1]).toBe('insight-card-fitness_milestone-ftp');
    });

    it('writes each row in the generator copy, not a category label', async () => {
      const { getByText, queryByText } = await render(<InsightsSlide />);

      expect(getByText('insights.line.sectionPr')).toBeTruthy();
      expect(getByText('insights.line.eftp')).toBeTruthy();
      expect(queryByText('whatsNew.v030.insightsSectionPrs')).toBeNull();
    });

    it('ends each example row with the trend of its history', async () => {
      const { getAllByTestId } = await render(<InsightsSlide />);

      expect(getAllByTestId('insight-row-trend')).toHaveLength(2);
    });

    it('says how an insight is made, through the translator', async () => {
      const { getByText } = await render(<InsightsSlide />);

      expect(getByText('whatsNew.v030.insightsHow')).toBeTruthy();
    });

    it('has a value for that line in every locale', () => {
      for (const file of fs.readdirSync(LOCALES_DIRInsightsSlideStrings)) {
        const bundle = resolvedLocale(file.replace('.json', ''));
        expect(`${file} ${bundle.whatsNew.v030.insightsHow}`).not.toContain('undefined');
      }
    });
  });

  describe('the insights tour slide body', () => {
    it('is one sentence with no claim about the home screen, in every locale', () => {
      for (const file of fs.readdirSync(LOCALES_DIRInsightsSlideStrings)) {
        const bundle = resolvedLocale(file.replace('.json', ''));
        const body: string = bundle.whatsNew.v030.insightsBody;
        const sentences = body.split(/[.。]\s*/).filter((s) => s.length > 0);
        expect(`${file} ${sentences.length}`).toBe(`${file} 1`);
      }
    });
  });
});
