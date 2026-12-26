import fs from 'fs';
import os from 'os';
import path from 'path';

const androidPlugin = require('@/../src/plugins/with-android-widget.js');

const iosPlugin = require('@/../src/plugins/with-ios-widget.js');

const projectRoot = path.join(__dirname, '../..');

const PKG = 'com.example.widgets';

const dirs: string[] = [];

function tempDir(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  dirs.push(dir);
  return dir;
}

type Entry = { $: Record<string, string> };
type Receiver = Entry & { 'intent-filter'?: { action: Entry[] }[] };

function generateAndroidStrengthWidget(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strength-widget-'));
  dirs.push(root);
  androidPlugin.writeWidgetSources(projectRoot, root, PKG);
  return path.join(root, 'app', 'src', 'main');
}

function ids(xml: string): Set<string> {
  return new Set([...xml.matchAll(/@(?:\+id|android:id)\/(\w+)/g)].map((m) => m[1]));
}

const plugin = require('@/../src/plugins/with-android-widget.js');

const RECORD_RECEIVER = '.widget.VeloqRecordWidgetProvider';

const RECORD_PICKER = '.widget.RecordWidgetConfigureActivity';

describe('with-android-widget', () => {
  describe('with-android-widget', () => {
    describe('androidInsightsWidget', () => {
      /**
       * Scenario: an athlete places the Insights widget from the Android widget gallery and from the
       * iOS widget gallery.
       *
       * Expected behaviour: the gallery names it in the athlete's language and describes it, the
       * launcher opens the kinds picker as the widget is placed and again on reconfigure, dismissing the
       * picker leaves a working widget, every resource the manifest, the provider info and the picker
       * point at exists in the generated project in every locale, and both iOS bundles carry the widget
       * at the one kind, so a widget placed before the upgrade to iOS 17 keeps its place.
       */

      afterEach(() => {
        for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
      });

      describe('the Insights widget in the iOS bundles', () => {
        it('is in both bundles at the one kind, the static one below iOS 17', () => {
          const dest = tempDir('insights-widget-ios-');
          iosPlugin.writeWidgetBundles(dest);
          const swift = fs.readFileSync(path.join(dest, 'WidgetBundles.swift'), 'utf8');
          const configurable = swift.indexOf('struct VeloqWidgetsConfigurable');
          expect(swift.slice(0, configurable)).toContain('VeloqInsightsWidget()');
          expect(swift.slice(configurable)).toContain('VeloqConfigurableInsightsWidget()');

          const kinds = [
            ...['WidgetInsights.swift', 'WidgetInsightsIntent.swift']
              .map((file) =>
                fs.readFileSync(path.join(projectRoot, 'widget/ios/VeloqWidget', file), 'utf8')
              )
              .join('\n')
              .matchAll(/let kind = "(\w+)"/g),
          ].map((m) => m[1]);
          expect(kinds).toEqual(['VeloqInsightsWidget', 'VeloqInsightsWidget']);
        });
      });
    });

    describe('androidStrengthWidget', () => {
      /**
       * Scenario: an athlete places the Strength widget from the Android widget gallery.
       *
       * Expected behaviour: the gallery names it in the athlete's language and describes it, the
       * widget is placed straight onto the trailing 30 days with no picker and nothing to reconfigure,
       * and every resource the manifest and the provider info point at exists in the generated project
       * in every locale.
       */

      afterEach(() => {
        for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
      });

      describe('the Strength widget in the Android gallery', () => {
        it('gives both layouts every view the renderer binds at every size', () => {
          const main = generateAndroidStrengthWidget();
          const layout = (name: string) =>
            ids(fs.readFileSync(path.join(main, 'res', 'layout', `${name}.xml`), 'utf8'));
          const shared = [
            'background',
            'str_label',
            'str_front',
            'str_back',
            'str_message',
            'str_empty',
            'str_empty_hint',
            'str_age',
            'str_updated',
          ];
          const rows = [0, 1, 2, 3].flatMap((i) => [
            `str_row${i}`,
            `str_name${i}`,
            `str_detail${i}`,
          ]);
          const small = layout('widget_strength_small');
          const wide = layout('widget_strength');
          expect(shared.filter((id) => !small.has(id))).toEqual([]);
          expect([...shared, 'str_bodies', ...rows].filter((id) => !wide.has(id))).toEqual([]);
        });
      });
    });

    /**
     * Scenario: the Summary widget carries the record button from Medium up, so the
     * standalone Record widget is retired on both platforms. A phone upgrading from
     * a build that shipped it still has its receiver, its picker and its resources
     * in an `android/` tree that an incremental prebuild only adds to.
     *
     * Expected behaviour: no Record widget is declared on either platform, and a
     * prebuild over a tree that carries one takes it out, since a receiver naming a
     * class no longer compiled crashes the launcher and a resource naming a string
     * no longer written fails the build. The other record surfaces stay: the Quick
     * Settings tile on Android, the Control and the Live Activity on iOS.
     */

    describe('the Record widget is declared on neither platform', () => {
      it('registers no Record receiver, and removes one an earlier prebuild left', () => {
        const app: { receiver: Receiver[] } = {
          receiver: [{ $: { 'android:name': RECORD_RECEIVER } }],
        };
        plugin.applyReceivers(app);
        const names = app.receiver.map((r) => r.$['android:name']);
        expect(names).not.toContain(RECORD_RECEIVER);
        expect(names).toContain('.widget.VeloqWidgetProvider');
      });

      it('has the Last activity receiver hear the day and the clock change, once', () => {
        const ACTIVITY = '.widget.VeloqActivityWidgetProvider';
        const app: { receiver: Receiver[] } = {
          receiver: [{ $: { 'android:name': ACTIVITY, 'android:exported': 'true' } }],
        };
        plugin.applyReceivers(app);
        plugin.applyReceivers(app);
        const actions = (name: string) =>
          app.receiver
            .find((r) => r.$['android:name'] === name)
            ?.['intent-filter']?.[0]?.action.map((a: Entry) => a.$['android:name']);
        const heard = actions(ACTIVITY) ?? [];
        expect(heard).toEqual(
          expect.arrayContaining([
            'android.intent.action.DATE_CHANGED',
            'android.intent.action.TIME_SET',
            'android.intent.action.TIMEZONE_CHANGED',
          ])
        );
        expect(new Set(heard).size).toBe(heard.length);
        expect(actions('.widget.VeloqWidgetProvider')).not.toContain(
          'android.intent.action.DATE_CHANGED'
        );
      });

      it('registers no Record picker, and removes one an earlier prebuild left', () => {
        const app: { activity: Entry[] } = { activity: [{ $: { 'android:name': RECORD_PICKER } }] };
        plugin.applyActivities(app);
        const names = app.activity.map((a) => a.$['android:name']);
        expect(names).not.toContain(RECORD_PICKER);
        expect(names).toContain('.widget.SummaryWidgetConfigureActivity');
      });

      it('writes no Record widget sources, and clears those an earlier prebuild wrote', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-retired-'));
        try {
          const main = path.join(root, 'app/src/main');
          const stale = [
            'res/xml/widget_record_info.xml',
            'res/layout/widget_record.xml',
            'res/layout/widget_record_configure.xml',
            'res/drawable/widget_record_background.xml',
            'java/com/veloq/app/widget/VeloqRecordWidgetProvider.kt',
          ];
          for (const file of stale) {
            fs.mkdirSync(path.dirname(path.join(main, file)), { recursive: true });
            fs.writeFileSync(path.join(main, file), '');
          }
          plugin.writeWidgetSources(projectRoot, root, 'com.veloq.app');
          for (const file of stale) {
            expect([file, fs.existsSync(path.join(main, file))]).toEqual([file, false]);
          }
          expect(fs.existsSync(path.join(main, 'res/xml/veloq_widget_info.xml'))).toBe(true);
          expect(fs.existsSync(path.join(main, 'res/drawable/widget_record_glyph.xml'))).toBe(true);
        } finally {
          fs.rmSync(root, { recursive: true, force: true });
        }
      });
    });
  });
});
