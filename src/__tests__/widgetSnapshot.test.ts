import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  composeWidgetContext,
  type WidgetContextInput,
  gatherWidgetSnapshot,
  RECORD_PICKER_URL,
} from '@/features/home/lib/widgetSnapshot';
import type { Insight, InsightCategory } from '@/features/insights/light';

jest.mock('veloqrs', () =>
  require('./__shared__/veloqrsStub').withOverrides(
    require('./__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  isEngineReady: () => true,
}));

jest.mock('@/features/insights', () => ({
  fetchInsightsDataFromEngine: () => ({ insightsData: {} }),
  computeInsightsFromData: (...args: unknown[]) => mockCompute(...args),
}));

const projectRoot = path.join(__dirname, '../..');

const readFile = (rel: string) => fs.readFileSync(path.join(projectRoot, rel), 'utf8');

const plugin = require('@/../src/plugins/with-android-widget.js');

const NO_DATES = {
  weekdays: [],
  monthDay: { parts: [], months: [] },
  monthDayYear: { parts: [], months: [] },
  months: [],
};

function raw(overrides: Partial<WidgetContextInput> = {}): WidgetContextInput {
  return { locale: 'en-AU', isMetric: true, dates: NO_DATES, ...overrides };
}

const mockEngine = { composeWidgetSnapshot: jest.fn(), setWidgetContext: jest.fn() };

const mockCompute = jest.fn();

const insight = (id: string, category: InsightCategory): Insight => ({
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

const opts = { locale: 'en-AU', isMetric: true, translate: t, translateInsight: t };

function composedInsightIds(): string[] {
  const context = mockEngine.composeWidgetSnapshot.mock.calls[0][0];
  return context.insights.map((i: { id: string }) => i.id);
}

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

    vaultIt('caps the launcher list at what a long press will show', () => {
      const context = composeWidgetContext(
        raw({ recentRecordingTypes: ['Ride', 'Run', 'Swim', 'Hike', 'Row'] })
      );
      expect(context.launcherShortcuts).toHaveLength(3);
      expect(context.launcherShortcuts.map((s) => s.type)).toEqual(['Ride', 'Run', 'Swim']);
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

    vaultIt(
      'names the sport category each launcher shortcut draws, so no two sports share the app icon',
      () => {
        const context = composeWidgetContext(
          raw({ recentRecordingTypes: ['GravelRide', 'TrailRun', 'Kayaking'] })
        );
        expect(context.launcherShortcuts.map((s) => s.glyph)).toEqual(['ride', 'run', 'water']);
      }
    );

    vaultIt('draws a sport the categories do not name with the catch-all glyph', () => {
      const context = composeWidgetContext(raw({ recentRecordingTypes: ['Underwater Basket'] }));
      expect(context.launcherShortcuts.map((s) => s.glyph)).toEqual(['other']);
    });

    vaultIt('is empty before anything has been recorded, which is the fallback signal', () => {
      expect(composeWidgetContext(raw()).recordShortcuts).toEqual([]);
      expect(composeWidgetContext(raw()).launcherShortcuts).toEqual([]);
    });
  });

  describe('the Quick Settings tile is the same intent behind the shade', () => {
    vaultIt('is registered once, replacing the registration an earlier prebuild left', () => {
      const on: { service?: { $: Record<string, string> }[] } = {
        service: [{ $: { 'android:name': '.widget.RecordTileService' } }],
      };
      plugin.applyServices(on);
      expect(
        (on.service ?? []).filter((s) => s.$['android:name'] === '.widget.RecordTileService')
      ).toHaveLength(1);
      const tile = (on.service ?? []).find(
        (s) => s.$['android:name'] === '.widget.RecordTileService'
      );
      expect(tile).toBeDefined();
      expect(tile!.$['android:permission']).toBe('android.permission.BIND_QUICK_SETTINGS_TILE');
      expect(tile!.$['android:exported']).toBe('true');
    });

    vaultIt('is copied into the app package like every other widget source', () => {
      const platformProjectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-start-'));
      plugin.writeWidgetSources(projectRoot, platformProjectRoot, 'com.veloq.app');
      const tile = path.join(
        platformProjectRoot,
        'app/src/main/java/com/veloq/app/widget/RecordTileService.kt'
      );
      expect(fs.existsSync(tile)).toBe(true);
    });
  });

  describe('a quick-start link says where it came from, so Always can be asked once', () => {
    vaultIt('marks the URL the snapshot composes', () => {
      const context = composeWidgetContext(raw({ recentRecordingTypes: ['Ride'] }));
      expect(context.recordShortcuts[0].url).toBe('veloq://recording/Ride?from=quickstart');
    });

    vaultIt(
      'does not declare background location on Android, where the foreground service needs none',
      () => {
        const app = JSON.parse(readFile('app.json'));
        expect(app.expo.android.permissions).not.toContain('ACCESS_BACKGROUND_LOCATION');
        const location = app.expo.plugins.find(
          (p: unknown) => Array.isArray(p) && p[0] === 'expo-location'
        );
        expect(location[1].isAndroidBackgroundLocationEnabled).toBe(false);
      }
    );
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
    mockEngine.composeWidgetSnapshot.mockReset().mockReturnValue('{}');
    mockEngine.setWidgetContext.mockReset();
    mockCompute.mockReset().mockReturnValue({
      insights: [insight('a', 'route'), insight('b', 'hrv_trend'), insight('c', 'route')],
      failed: false,
    });
  });

  describe('the widget snapshot context', () => {
    vaultIt('lists the ranked insights of every kind in the tab order', () => {
      gatherWidgetSnapshot(opts);

      expect(composedInsightIds()).toEqual(['a', 'b', 'c']);
    });

    vaultIt('words the insights with the translator that interpolates', () => {
      gatherWidgetSnapshot(opts);

      expect(mockCompute).toHaveBeenCalledWith({}, t, true);
    });

    vaultIt('lists none without that translator, rather than printing keys', () => {
      gatherWidgetSnapshot({ locale: 'en-AU', isMetric: true, translate: t });

      expect(composedInsightIds()).toEqual([]);
      expect(mockCompute).not.toHaveBeenCalled();
    });

    it('still writes the snapshot when the ranking throws', () => {
      mockCompute.mockImplementation(() => {
        throw new Error('pipeline');
      });

      expect(gatherWidgetSnapshot(opts)).not.toBeNull();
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

    vaultIt('names the picker as the fallback, and only there', () => {
      expect(RECORD_PICKER_URL).toBe('veloq://record');
      expect(composeWidgetContext(raw()).recordShortcuts).toEqual([]);
    });
  });

  describe('the gather path reads the sports the recording preferences published', () => {
    // An engine with nothing in it still answers. Handing back undefined models
    // a shape the FFI never produces: it returns the payload or it throws.
    // The engine copies the shortcuts off the context it is handed, so the
    // context is what these read.
    const mockEngine = {
      composeWidgetSnapshot: jest.fn((_context: { recordShortcuts: { type: string }[] }) => '{}'),
      setWidgetContext: jest.fn(() => true),
    };
    const handed = () => mockEngine.composeWidgetSnapshot.mock.calls.at(-1)![0];

    beforeEach(() => {
      jest.resetModules();
      jest.doMock('@/shared/native/engine', () => ({
        getEngine: () => mockEngine,
        isEngineReady: () => true,
      }));
      jest.doMock('veloqrs', () =>
        require('./__shared__/veloqrsStub').withOverrides(
          require('./__shared__/veloqrsStub').namespacesOver(() => mockEngine)
        )
      );
    });

    afterEach(() => {
      jest.dontMock('@/shared/native/engine');
      jest.doMock('veloqrs', () => require('./__shared__/veloqrsStub').withOverrides());
    });

    function gatherWith(types: string[]) {
      // Signed out the gather hands back nothing at all, so sign in first.
      require('@/shared/app/AuthStore').useAuthStore.setState({ authMethod: 'apiKey' });
      const { setRecentRecordingTypes } = require('@/shared/recording');
      setRecentRecordingTypes(types);
      const { gatherWidgetSnapshot } = require('@/features/home/lib/widgetSnapshot');
      gatherWidgetSnapshot({ locale: 'en-AU', isMetric: true, now: new Date(0) });
      return handed();
    }

    vaultIt('takes them in the order they were published', () => {
      expect(
        gatherWith(['Run', 'Ride']).recordShortcuts.map((s: { type: string }) => s.type)
      ).toEqual(['Run', 'Ride']);
    });

    vaultIt('is empty before anything has been recorded, so the surfaces fall back', () => {
      expect(gatherWith([]).recordShortcuts).toEqual([]);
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

    vaultIt('publishes on every start, so the newest sport leads', () => {
      const { getRecentRecordingTypes } = require('@/shared/recording');
      store().getState().addRecentType('Ride');
      expect(getRecentRecordingTypes()).toEqual(['Ride']);
      store().getState().addRecentType('Run');
      expect(getRecentRecordingTypes()).toEqual(['Run', 'Ride']);
    });

    it('publishes on hydration, so a restart does not lose them', async () => {
      jest.doMock('@/shared/storage', () => ({
        getSetting: jest.fn(async () => JSON.stringify({ recentActivityTypes: ['Swim', 'Hike'] })),
        setSetting: jest.fn(async () => {}),
      }));
      const { getRecentRecordingTypes } = require('@/shared/recording');
      await store().getState().initialise();
      expect(getRecentRecordingTypes()).toEqual(['Swim', 'Hike']);
      jest.dontMock('@/shared/storage');
    });

    vaultIt('reads empty when nothing has been recorded', async () => {
      jest.doMock('@/shared/storage', () => ({
        getSetting: jest.fn(async () => JSON.stringify({ recentActivityTypes: [] })),
        setSetting: jest.fn(async () => {}),
      }));
      const { getRecentRecordingTypes } = require('@/shared/recording');
      await store().getState().initialise();
      expect(getRecentRecordingTypes()).toEqual([]);
      jest.dontMock('@/shared/storage');
    });
  });
});
