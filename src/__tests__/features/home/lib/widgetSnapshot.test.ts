import {
  gatherWidgetSnapshot,
  composeWidgetContext,
  type WidgetContextInput,
} from '@/features/home/lib/widgetSnapshot';
import { updateWidgetSnapshot } from '@/features/home/lib/widgetBridge';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import type {
  Insight as InsightWidgetSnapshotPlugin,
  InsightCategory as InsightCategoryWidgetSnapshotPlugin,
} from '@/features/insights/light';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => mockEngine,
      isEngineReady: () => mockEngineReady,
    }),
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      getEngine: () => mockEngineWidgetSnapshotPlugin,
      isEngineReady: () => true,
    }),
  ])
);

jest.mock('expo-modules-core', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-modules-core', [
    () => {
      const widget = {
        writeSnapshot: jest.fn(),
        reloadWidgets: jest.fn(),
        publishRecordShortcuts: jest.fn(),
      };
      return {
        ...jest.requireActual('expo-modules-core'),
        requireOptionalNativeModule: () => widget,
      };
    },
    () => jest.requireActual('expo-modules-core'),
  ])
);

jest.mock('@/features/insights/light', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/light',
    [
      () => jest.requireActual('@/features/insights/light'),
      () => ({
        ...jest.requireActual('@/features/insights/light'),
        fetchInsightsDataFromEngine: () => ({ insightsData: {} }),
        computeInsightsFromData: (...args: unknown[]) => mockCompute(...args),
      }),
    ],
    1
  )
);

const mockEngine = {
  composeWidgetSnapshot: jest.fn(),
  setWidgetContext: jest.fn(),
};

let mockEngineReady = true;

const mockWidget = (
  jest.requireMock('expo-modules-core') as {
    requireOptionalNativeModule: () => {
      writeSnapshot: jest.Mock;
      reloadWidgets: jest.Mock;
      publishRecordShortcuts: jest.Mock;
    };
  }
).requireOptionalNativeModule();

const answer = '{"schemaVersion":8,"metrics":{"fitness":{"value":70}}}';

const opts = { locale: 'en-AU', isMetric: true, translate: (key: string) => key };

const NO_DATES = {
  weekdays: [],
  monthDay: { parts: [], months: [] },
  monthDayYear: { parts: [], months: [] },
  months: [],
};

function raw(overrides: Partial<WidgetContextInput> = {}): WidgetContextInput {
  return { locale: 'en-AU', isMetric: true, dates: NO_DATES, ...overrides };
}

const mockEngineWidgetSnapshotPlugin = {
  composeWidgetSnapshot: jest.fn(),
  setWidgetContext: jest.fn(),
};

const mockCompute = jest.fn();

const insight = (
  id: string,
  category: InsightCategoryWidgetSnapshotPlugin
): InsightWidgetSnapshotPlugin => ({
  id,
  category,
  priority: 3,
  title: id,
  line: id,
  icon: 'trending-up',
  iconTone: 'info',
  navigationTarget: `/route/${id}`,
  timestamp: 0,
  isNew: false,
});

const t = (key: string) => `t:${key}`;

const optsWidgetSnapshotPlugin = {
  locale: 'en-AU',
  isMetric: true,
  translate: t,
  translateInsight: t,
};

function composedInsightIds(): string[] {
  const context = mockEngineWidgetSnapshotPlugin.composeWidgetSnapshot.mock.calls[0][0];
  return context.insights.map((i: { id: string }) => i.id);
}

afterAll(settleVariants);

describe('widgetSnapshot', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-modules-core', 0);
    useVariant('@/features/insights/light', 0);
  });

  describe('widgetSnapshot', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('expo-modules-core', 0);
    });

    /**
     * Scenario: something asks for a widget refresh before `initWithPath` has run.
     * A headless background task starts in exactly that state, and so does early
     * launch.
     *
     * Expected behaviour: the last good snapshot stands. The engine not being open
     * means the answer is unknown, not that the athlete has no fitness, no form and
     * no rides, and writing that over the home screen blanks the widget rather than
     * leaving it stale.
     *
     * The engine mock models production: `getEngine` hands back a singleton that
     * exists from the first require and is never null once the native module loads,
     * and readiness is a separate flag.
     */

    // The bridge reads the native module once at import, and Jest hoists that
    // import above every `const` here, so the widget mock has to live inside the
    // factory rather than beside the engine one.

    beforeEach(() => {
      mockEngineReady = true;
      mockEngine.composeWidgetSnapshot.mockReset().mockReturnValue(answer);
      mockEngine.setWidgetContext.mockReset().mockReturnValue(true);
      mockWidget.writeSnapshot.mockReset();
      mockWidget.reloadWidgets.mockReset();
      mockWidget.publishRecordShortcuts.mockReset();
    });

    describe('gatherWidgetSnapshot', () => {
      it('builds a snapshot when the engine is open and answers', () => {
        expect(gatherWidgetSnapshot(opts)).not.toBeNull();
      });

      it('returns null when the engine is not open', () => {
        mockEngineReady = false;
        expect(gatherWidgetSnapshot(opts)).toBeNull();
      });

      it('returns null when the read throws, rather than composing from nothing', () => {
        // The read answers `NotInitialized` before the database is opened.
        // Swallowing that and composing from undefined turns "unknown" into "zero".
        mockEngine.composeWidgetSnapshot.mockImplementation(() => {
          throw new Error('NotInitialized');
        });
        expect(gatherWidgetSnapshot(opts)).toBeNull();
      });
    });

    describe('the context the push worker composes from', () => {
      it('is stored with the one the snapshot was composed from', () => {
        gatherWidgetSnapshot(opts);
        expect(mockEngine.setWidgetContext).toHaveBeenCalledWith(
          mockEngine.composeWidgetSnapshot.mock.calls[0][0]
        );
      });

      it('is not stored when nothing could be composed', () => {
        // A context stored beside no snapshot would let the worker compose in
        // settings the app never wrote a file with.
        mockEngine.composeWidgetSnapshot.mockImplementation(() => {
          throw new Error('NotInitialized');
        });
        gatherWidgetSnapshot(opts);
        expect(mockEngine.setWidgetContext).not.toHaveBeenCalled();
      });
    });

    describe('updateWidgetSnapshot', () => {
      it('writes what the engine composed when the engine is open', () => {
        updateWidgetSnapshot();
        expect(mockWidget.writeSnapshot).toHaveBeenCalledWith(answer);
      });

      it('writes nothing when the engine is not open', () => {
        mockEngineReady = false;
        updateWidgetSnapshot();
        expect(mockWidget.writeSnapshot).not.toHaveBeenCalled();
        expect(mockWidget.reloadWidgets).not.toHaveBeenCalled();
      });

      it('does not clear the launcher shortcuts when the engine is not open', () => {
        // The shortcut list is emptied for a signed-out athlete. A closed engine
        // reads as signed out, so an unguarded refresh takes the one-tap surfaces
        // off the icon of someone who is signed in.
        mockEngineReady = false;
        updateWidgetSnapshot();
        expect(mockWidget.publishRecordShortcuts).not.toHaveBeenCalled();
      });
    });
  });
});

describe('widgetSnapshotPlugin', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/shared/native/engine', 2);
    useVariant('expo-modules-core', 1);
    useVariant('@/features/insights/light', 1);
  });

  describe('androidQuickStart', () => {
    /**
     * Scenario: an Android rider wants to start a ride without opening the app and
     * hunting for a sport, from a long press on the icon or from the shade with the
     * phone locked.
     *
     * Expected behaviour: the snapshot carries the recent sports as one pre-localised
     * list, `recordShortcuts`, which is the single source for every record surface.
     * `launcherShortcuts` is its head, capped at what a long press shows.
     * The single-sport surfaces (the widgets, the iOS control) take its head, the
     * launcher publishes it as dynamic shortcuts, and the Quick Settings tile draws
     * its head's label. Natives hold no i18n and no sport-to-label map, exactly as
     * they hold none for anything else the snapshot carries.
     */

    describe('the snapshot carries the recent sports as one pre-localised list', () => {
      it('labels each sport from the translations the app already has', () => {
        const context = composeWidgetContext(
          raw({
            recentRecordingTypes: ['Ride', 'OpenWaterSwim'],
            translate: (k) => (k === 'activityTypes.Ride' ? 'Vélo' : k),
          })
        );
        expect(context.recordShortcuts).toEqual([
          {
            type: 'Ride',
            label: 'Vélo',
            url: 'veloq://recording/Ride?from=quickstart',
            glyph: 'ride',
          },
          {
            type: 'OpenWaterSwim',
            label: 'OpenWaterSwim',
            url: 'veloq://recording/OpenWaterSwim?from=quickstart',
            glyph: 'water',
          },
        ]);
      });

      it('offers a sport that has left the recents to the pickers, not to the launcher', () => {
        const context = composeWidgetContext(
          raw({
            recentRecordingTypes: ['Run', 'Walk', 'Hike', 'Swim'],
            recordedRecordingTypes: ['Run', 'Walk', 'Hike', 'Swim', 'Ride'],
          })
        );
        expect(context.recordShortcuts.map((s) => s.type)).toEqual([
          'Run',
          'Walk',
          'Hike',
          'Swim',
          'Ride',
        ]);
        expect(context.launcherShortcuts.map((s) => s.type)).toEqual(['Run', 'Walk', 'Hike']);
      });

      it('drops blanks and duplicates, so no surface gets an empty path or a repeat', () => {
        const context = composeWidgetContext(
          raw({ recentRecordingTypes: ['Ride', '  ', 'Ride', ' Run '] })
        );
        expect(context.recordShortcuts.map((s) => s.type)).toEqual(['Ride', 'Run']);
        expect(context.launcherShortcuts.map((s) => s.type)).toEqual(['Ride', 'Run']);
      });
    });
  });

  describe('widgetInsightsGather', () => {
    /**
     * Scenario: the app composes the widget snapshot with the list the Insights tab
     * ranks.
     *
     * Expected behaviour: the context handed to the engine lists every kind in the
     * tab's order, because each placed widget filters the kinds for itself, and lists
     * none when the ranking cannot run.
     */

    beforeEach(() => {
      mockEngineWidgetSnapshotPlugin.composeWidgetSnapshot.mockReset().mockReturnValue('{}');
      mockEngineWidgetSnapshotPlugin.setWidgetContext.mockReset();
      mockCompute.mockReset().mockReturnValue({
        insights: [insight('a', 'route'), insight('b', 'hrv_trend'), insight('c', 'route')],
        failed: false,
      });
    });

    describe('the widget snapshot context', () => {
      it('still writes the snapshot when the ranking throws', () => {
        mockCompute.mockImplementation(() => {
          throw new Error('pipeline');
        });

        expect(gatherWidgetSnapshot(optsWidgetSnapshotPlugin)).not.toBeNull();
        expect(composedInsightIds()).toEqual([]);
      });
    });
  });

  describe('widgetRecordDeepLink', () => {
    /**
     * Scenario: a rider taps record on a home-screen widget and wants to be
     * recording, not looking at a picker.
     *
     * Expected behaviour: every record surface opens the deep link the snapshot
     * carries for the most recent sport, which starts the ride on mount, and falls
     * back to `veloq://record` only when the snapshot names none. The link is
     * composed in `widgetSnapshot.ts`, carried on the context the engine copies into
     * the snapshot, and read everywhere else, so a snapshot
     * written before the field, or before anything was recorded, opens the picker
     * rather than an empty path.
     */

    describe('the deep link is composed once, in the snapshot', () => {
      it('starts the ride for a known sport', () => {
        const context = composeWidgetContext(raw({ recentRecordingTypes: ['Ride'] }));
        expect(context.recordShortcuts[0].url).toBe('veloq://recording/Ride?from=quickstart');
      });

      it('escapes a sport whose name is not URL-safe', () => {
        const context = composeWidgetContext(raw({ recentRecordingTypes: ['Stand Up Paddling'] }));
        expect(context.recordShortcuts[0].url).toBe(
          'veloq://recording/Stand%20Up%20Paddling?from=quickstart'
        );
      });
    });

    describe('the recording preferences publish the sports for the widget path', () => {
      beforeEach(() => {
        jest.resetModules();
      });

      function store() {
        return require('@/features/recording/stores/RecordingPreferencesStore')
          .useRecordingPreferences;
      }

      it('publishes on hydration, so a restart does not lose them', async () => {
        jest.doMock('@/shared/storage', () => ({
          getSetting: jest.fn(async () =>
            JSON.stringify({ recentActivityTypes: ['Swim', 'Hike'] })
          ),
          setSetting: jest.fn(async () => {}),
        }));
        const { getRecentRecordingTypes } = require('@/features/recording/light');
        await store().getState().initialise();
        expect(getRecentRecordingTypes()).toEqual(['Swim', 'Hike']);
        jest.dontMock('@/shared/storage');
      });
    });
  });
});
