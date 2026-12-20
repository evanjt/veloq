import type { RoutePath } from '@/shared/app/navigation';
import {
  gatherWidgetSnapshot,
  composeWidgetContext,
  RECORD_SHORTCUT_LIMIT,
  type WidgetContextInput,
  WIDGET_STRING_KEYS,
  widgetDateWords,
  widgetNumberWords,
  RECORD_PICKER_URL,
} from '@/features/home/lib/widgetSnapshot';
import { updateWidgetSnapshot } from '@/features/home/lib/widgetBridge';
import type { Insight, InsightCategory } from '@/features/insights';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import fs from 'fs';
import os from 'os';
import path from 'path';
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

const projectRoot = path.join(__dirname, '../../../../..');

const readFile = (rel: string) => fs.readFileSync(path.join(projectRoot, rel), 'utf8');

const plugin = require('@/../src/plugins/with-android-widget.js');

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

  vaultDescribe('widgetSnapshot', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('expo-modules-core', 1);
    });

    /**
     * Scenario: an athlete who rides on Tuesday and swims on Thursday says "start a
     * swim on Veloq", or builds an automation that names the sport.
     *
     * Expected behaviour: the intent takes a sport, and the choices it offers are
     * the app's own pre-localised names rather than an English enum compiled into
     * the binary. The snapshot already carries `{type, label, url}` per sport, so
     * the options come from there at runtime and no sport list, and no display
     * name, is written a second time in Swift.
     */

    describe('the sport list a phrase can choose from comes from the snapshot', () => {
      it('carries every sport the athlete has recorded, not just what a launcher shows', () => {
        const context = composeWidgetContext(
          raw({ recentRecordingTypes: ['Ride', 'Run', 'Swim', 'Hike', 'Rowing'] })
        );
        expect(context.recordShortcuts.length).toBeGreaterThan(RECORD_SHORTCUT_LIMIT);
        expect(context.recordShortcuts.map((s) => s.type)).toEqual([
          'Ride',
          'Run',
          'Swim',
          'Hike',
          'Rowing',
        ]);
      });

      it('still hands the launcher only what it will show', () => {
        const context = composeWidgetContext(
          raw({ recentRecordingTypes: ['Ride', 'Run', 'Swim', 'Hike', 'Rowing'] })
        );
        expect(context.launcherShortcuts).toHaveLength(RECORD_SHORTCUT_LIMIT);
        expect(context.launcherShortcuts).toEqual(
          context.recordShortcuts.slice(0, RECORD_SHORTCUT_LIMIT)
        );
      });

      it('keeps the labels localised, because that is the whole point', () => {
        const context = composeWidgetContext(
          raw({
            recentRecordingTypes: ['Ride'],
            translate: (k) => (k === 'activityTypes.Ride' ? 'Vélo' : k),
          })
        );
        expect(context.recordShortcuts[0].label).toBe('Vélo');
      });
    });

    describe('widgetContext', () => {
      /**
       * Scenario: the engine writes the widget snapshot, in the app and in the push
       * worker with no JavaScript alive, from a context the app hands over.
       *
       * Expected behaviour: the context carries every word in the app's language and
       * the locale's own date order, so a snapshot the worker writes reads the same
       * as one the app writes.
       */

      describe('the sport tints the engine looks up', () => {
        it('give every sport family a #RRGGBB, with Other as the fallback', () => {
          const context = composeWidgetContext({
            locale: 'en-AU',
            isMetric: true,
            dates: NO_DATES,
          });

          expect([...context.activityTints.keys()].sort()).toEqual(
            ['Other', 'Ride', 'Run', 'Strength', 'Water', 'Foot', 'Winter'].sort()
          );
          for (const hex of context.activityTints.values())
            expect(hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
        });
      });

      describe('the words the engine writes', () => {
        it('are every key the composer translates, in the app language', () => {
          const context = composeWidgetContext({
            locale: 'de-DE',
            isMetric: true,
            dates: NO_DATES,
            translate: (key) => `de:${key}`,
          });

          expect([...context.strings.keys()]).toEqual([...WIDGET_STRING_KEYS]);
          expect(context.strings.get('fitnessScreen.perWeek')).toBe('de:fitnessScreen.perWeek');
        });

        it('fall back to the key with no translator, as i18next does for a missing one', () => {
          const context = composeWidgetContext({
            locale: 'en-AU',
            isMetric: true,
            dates: NO_DATES,
          });

          expect(context.strings.get('metrics.form')).toBe('metrics.form');
        });

        it('carry the settings the summary card and the units follow', () => {
          const summaryPrefs = {
            enabled: true,
            heroMetric: 'hrv' as const,
            showSparkline: false,
            supportingMetrics: ['ftp' as const],
          };
          const context = composeWidgetContext({
            locale: 'en-US',
            isMetric: false,
            summaryPrefs,
            dates: NO_DATES,
          });

          expect(context.isMetric).toBe(false);
          expect(context.summaryCard).toEqual(summaryPrefs);
        });

        it('hide the summary block when there are no settings to follow', () => {
          expect(
            composeWidgetContext({ locale: 'en-AU', isMetric: true, dates: NO_DATES }).summaryCard
          ).toBeUndefined();
        });
      });

      describe('the date words', () => {
        it('name the week Sunday first', () => {
          const words = widgetDateWords('en-AU');

          expect(words.weekdays).toEqual([
            'Sunday',
            'Monday',
            'Tuesday',
            'Wednesday',
            'Thursday',
            'Friday',
            'Saturday',
          ]);
        });

        it('write a short date in the order the locale writes it', () => {
          const order = (locale: string) =>
            widgetDateWords(locale).monthDay.parts.map((p) =>
              p.type === 'literal' ? p.value : p.type
            );

          expect(order('en-US')).toEqual(['month', ' ', 'day']);
          expect(order('en-AU')).toEqual(['day', ' ', 'month']);
        });

        it('carry the month names the format writes, January first', () => {
          const { months } = widgetDateWords('en-US').monthDay;

          expect(months).toHaveLength(12);
          expect(months[0]).toBe('Jan');
          expect(months[11]).toBe('Dec');
        });

        it('carry the long month names a label writes alone, which the strength month is called by', () => {
          expect(widgetDateWords('en-US').months).toHaveLength(12);
          expect(widgetDateWords('en-US').months[9]).toBe('October');
          // Alone, not inside a date: Polish names the month in the nominative.
          expect(widgetDateWords('pl').months[9]).toBe('październik');
        });

        it('put the year where the locale puts it', () => {
          const parts = widgetDateWords('en-US').monthDayYear.parts.map((p) => p.type);

          expect(parts.filter((t) => t !== 'literal')).toEqual(['month', 'day', 'year']);
        });
      });

      describe('the number separators', () => {
        it('are the locale decimal and group marks', () => {
          expect(widgetNumberWords('de-DE')).toEqual({
            decimal: ',',
            group: '.',
            minimumGroupingDigits: 1,
          });
          expect(widgetNumberWords('en-AU')).toEqual({
            decimal: '.',
            group: ',',
            minimumGroupingDigits: 1,
          });
        });

        it('leave a four digit number ungrouped where the locale does', () => {
          expect(widgetNumberWords('es-ES').minimumGroupingDigits).toBe(2);
        });

        it('are carried in the context the engine composes with', () => {
          const numbers = { decimal: ',', group: '.', minimumGroupingDigits: 1 };
          const context = composeWidgetContext({
            locale: 'de-DE',
            isMetric: true,
            dates: NO_DATES,
            numbers,
          });

          expect(context.numbers).toEqual(numbers);
        });
      });

      describe('the insights the widget lists', () => {
        const insight = (
          id: string,
          category: InsightCategory,
          navigationTarget?: RoutePath
        ): Insight => ({
          id,
          category,
          priority: 3,
          title: `title ${id}`,
          line: `line ${id}`,
          subtitle: `subtitle ${id}`,
          icon: 'trending-up',
          iconTone: 'positive',
          navigationTarget,
          timestamp: 0,
          isNew: false,
        });

        const ranked = [
          insight('a', 'section_pr', '/section/s1'),
          insight('b', 'hrv_trend', '/fitness?range=3m'),
          insight('c', 'route', '/route/r1'),
          insight('d', 'period_comparison'),
          insight('e', 'stale_pr', '/section/s2'),
        ];

        const compose = (insights: Insight[] = ranked) =>
          composeWidgetContext({ locale: 'en-AU', isMetric: true, dates: NO_DATES, insights })
            .insights;

        it('keep the order the Insights tab ranks them in, with each deep link', () => {
          expect(compose().map((i) => [i.id, i.url])).toEqual([
            ['a', 'veloq://section/s1'],
            ['b', 'veloq://fitness?range=3m'],
            ['c', 'veloq://route/r1'],
            ['d', 'veloq://insights'],
            ['e', 'veloq://section/s2'],
          ]);
        });

        it('are all of the tab list, since each placed widget filters the kinds for itself', () => {
          expect(compose().map((i) => i.category)).toEqual([
            'section_pr',
            'hrv_trend',
            'route',
            'period_comparison',
            'stale_pr',
          ]);
        });

        it('carry what a row draws and nothing more', () => {
          expect(compose()[0]).toEqual({
            id: 'a',
            category: 'section_pr',
            title: 'title a',
            subtitle: 'line a',
            icon: 'trending-up',
            tone: 'positive',
            url: 'veloq://section/s1',
          });
        });

        it('are the list the engine filtered, in its order, with no row added back', () => {
          const filtered = [ranked[2], ranked[0]];
          expect(compose(filtered).map((i) => i.id)).toEqual(['c', 'a']);
        });

        it('are empty with no ranked insights', () => {
          expect(compose([])).toEqual([]);
        });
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
      mockEngineWidgetSnapshotPlugin.composeWidgetSnapshot.mockReset().mockReturnValue('{}');
      mockEngineWidgetSnapshotPlugin.setWidgetContext.mockReset();
      mockCompute.mockReset().mockReturnValue({
        insights: [insight('a', 'route'), insight('b', 'hrv_trend'), insight('c', 'route')],
        failed: false,
      });
    });

    describe('the widget snapshot context', () => {
      vaultIt('lists the ranked insights of every kind in the tab order', () => {
        gatherWidgetSnapshot(optsWidgetSnapshotPlugin);

        expect(composedInsightIds()).toEqual(['a', 'b', 'c']);
      });

      vaultIt('words the insights with the translator that interpolates', () => {
        gatherWidgetSnapshot(optsWidgetSnapshotPlugin);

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

        expect(gatherWidgetSnapshot(optsWidgetSnapshotPlugin)).not.toBeNull();
        expect(composedInsightIds()).toEqual([]);
      });
    });

    describe('the headless refresh', () => {
      /**
       * Scenario: the widget refresh runs headless, from a background task with no
       * React and no screens, and ranks the Insights list on the way to writing the
       * snapshot.
       *
       * Expected behaviour: the ranking loads the light entries of insights, strength,
       * routes and wellness, so no barrel that pulls their components in is evaluated,
       * and the snapshot is still composed.
       */
      vaultIt('ranks without evaluating the strength, routes or wellness barrels', () => {
        const barrels = ['@/features/strength', '@/features/routes', '@/features/wellness'];
        const evaluated: string[] = [];
        useVariant('@/features/insights/light', 0);
        try {
          for (const barrel of barrels) {
            jest.doMock(barrel, () => {
              evaluated.push(barrel);
              return {};
            });
          }
          jest.isolateModules(() => {
            require('@/shared/app/AuthStore').useAuthStore.setState({ authMethod: 'apiKey' });
            const { gatherWidgetSnapshot: gather } = require('@/features/home/lib/widgetSnapshot');
            gather(optsWidgetSnapshotPlugin);
          });
        } finally {
          for (const barrel of barrels) jest.dontMock(barrel);
          useVariant('@/features/insights/light', 1);
        }

        expect(mockEngineWidgetSnapshotPlugin.composeWidgetSnapshot).toHaveBeenCalled();
        expect(evaluated).toEqual([]);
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
          require('@/__tests__/__shared__/veloqrsStub').withOverrides(
            require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() => mockEngine)
          )
        );
      });

      afterEach(() => {
        jest.dontMock('@/shared/native/engine');
        jest.doMock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides());
      });

      function gatherWith(types: string[]) {
        // Signed out the gather hands back nothing at all, so sign in first.
        require('@/shared/app/AuthStore').useAuthStore.setState({ authMethod: 'apiKey' });
        const { setRecentRecordingTypes } = require('@/features/recording/light');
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
        const { getRecentRecordingTypes } = require('@/features/recording/light');
        store().getState().addRecentType('Ride');
        expect(getRecentRecordingTypes()).toEqual(['Ride']);
        store().getState().addRecentType('Run');
        expect(getRecentRecordingTypes()).toEqual(['Run', 'Ride']);
      });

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

      vaultIt('reads empty when nothing has been recorded', async () => {
        jest.doMock('@/shared/storage', () => ({
          getSetting: jest.fn(async () => JSON.stringify({ recentActivityTypes: [] })),
          setSetting: jest.fn(async () => {}),
        }));
        const { getRecentRecordingTypes } = require('@/features/recording/light');
        await store().getState().initialise();
        expect(getRecentRecordingTypes()).toEqual([]);
        jest.dontMock('@/shared/storage');
      });
    });
  });
});
