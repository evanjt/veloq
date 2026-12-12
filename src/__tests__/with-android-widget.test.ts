import fs from 'fs';
import os from 'os';
import path from 'path';
import { DOMParser } from '@xmldom/xmldom';
import { insightCategories } from './__shared__/insightCategories';

const androidPlugin = require('@/../src/plugins/with-android-widget.js');

const iosPlugin = require('@/../src/plugins/with-ios-widget.js');

const strings = require('@/../src/plugins/nativeStrings.js');

const projectRoot = path.join(__dirname, '../..');

const PKG = 'com.example.widgets';

const dirs: string[] = [];

function tempDir(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  dirs.push(dir);
  return dir;
}

function generate(): string {
  const root = tempDir('insights-widget-');
  androidPlugin.writeWidgetSources(projectRoot, root, PKG);
  return path.join(root, 'app', 'src', 'main');
}

type Entry = { $: Record<string, string> };

function infoAttributes(xml: string): Record<string, string> {
  const root = new DOMParser().parseFromString(xml, 'text/xml').documentElement;
  const out: Record<string, string> = {};
  for (let i = 0; i < root.attributes.length; i++) {
    out[root.attributes[i].name] = root.attributes[i].value;
  }
  return out;
}

function generateAndroidStrengthWidget(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strength-widget-'));
  dirs.push(root);
  androidPlugin.writeWidgetSources(projectRoot, root, PKG);
  return path.join(root, 'app', 'src', 'main');
}

function attributes(xml: string): Record<string, string> {
  const root = new DOMParser().parseFromString(xml, 'text/xml').documentElement;
  const out: Record<string, string> = {};
  for (let i = 0; i < root.attributes.length; i++) {
    out[root.attributes[i].name] = root.attributes[i].value;
  }
  return out;
}

function ids(xml: string): Set<string> {
  return new Set([...xml.matchAll(/@(?:\+id|android:id)\/(\w+)/g)].map((m) => m[1]));
}

const plugin = require('@/../src/plugins/with-android-widget.js');

const RECORD_RECEIVER = '.widget.VeloqRecordWidgetProvider';

const RECORD_PICKER = '.widget.RecordWidgetConfigureActivity';

function generateWithAndroidWidget(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'summary-widget-'));
  dirs.push(root);
  plugin.writeWidgetSources(projectRoot, root, PKG);
  return path.join(root, 'app', 'src', 'main');
}

function receivers(): Entry[] {
  const app: { receiver: Entry[] } = { receiver: [] };
  plugin.applyReceivers(app);
  return app.receiver;
}

function activities(): Entry[] {
  const app: { activity: Entry[] } = { activity: [] };
  plugin.applyActivities(app);
  return app.activity;
}

function attributesWithAndroidWidget(xml: string): Record<string, string> {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const root = doc.documentElement;
  const out: Record<string, string> = {};
  for (let i = 0; i < root.attributes.length; i++) {
    out[root.attributes[i].name] = root.attributes[i].value;
  }
  return out;
}

const PKGAndroidWidgetConfigure = 'com.example.trailhead';

function generateAndroidWidgetConfigure(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-configure-'));
  dirs.push(root);
  plugin.writeWidgetSources(projectRoot, root, PKGAndroidWidgetConfigure);
  return path.join(root, 'app', 'src', 'main');
}

function pickers(): Entry[] {
  const app: { activity: Entry[] } = { activity: [] };
  plugin.applyActivities(app);
  return app.activity;
}

function parse(file: string) {
  return new DOMParser().parseFromString(fs.readFileSync(file, 'utf8'), 'text/xml');
}

function defined(res: string, tag: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const dir of fs.readdirSync(res).filter((d) => d.startsWith('values'))) {
    const names = new Set<string>();
    for (const file of fs.readdirSync(path.join(res, dir)).filter((f) => f.endsWith('.xml'))) {
      for (const el of Array.from(parse(path.join(res, dir, file)).getElementsByTagName(tag))) {
        names.add(el.getAttribute('name') ?? '');
      }
    }
    out.set(dir, names);
  }
  return out;
}

const CONFIGURE_LAYOUTS = [
  'widget_configure_shell.xml',
  'widget_insights_configure.xml',
  'widget_summary_configure.xml',
  'widget_summary_placement_configure.xml',
];

function generateAndroidWidgetFace(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-face-'));
  dirs.push(root);
  plugin.writeWidgetSources(projectRoot, root, PKG);
  return path.join(root, 'app', 'src', 'main', 'res');
}

function fonts(res: string, family: string) {
  const xml = fs.readFileSync(path.join(res, 'font', `${family}.xml`), 'utf8');
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const list = doc.getElementsByTagName('font');
  return Array.from({ length: list.length }, (_, i) => {
    const font = list[i];
    return {
      font: font.getAttribute('android:font'),
      weight: font.getAttribute('android:fontWeight'),
      style: font.getAttribute('android:fontStyle'),
      appFont: font.getAttribute('app:font'),
      appWeight: font.getAttribute('app:fontWeight'),
    };
  });
}

function generateAndroidWidgetPicker(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-picker-'));
  dirs.push(root);
  plugin.writeWidgetSources(projectRoot, root, PKG);
  return path.join(root, 'app', 'src', 'main', 'res');
}

type EntryAndroidWidgetPicker = {
  $: Record<string, string>;
  'meta-data': EntryAndroidWidgetPicker[];
};

function providerInfos(): string[] {
  const app: { receiver: EntryAndroidWidgetPicker[] } = { receiver: [] };
  plugin.applyReceivers(app);
  return app.receiver.map((r) => {
    const meta = r['meta-data'].find((m) => m.$['android:name'] === 'android.appwidget.provider');
    return (meta?.$['android:resource'] ?? '').replace('@xml/', '');
  });
}

function definedAndroidWidgetPicker(xml: string): Set<string | null> {
  return new Set(
    Array.from(new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName('string')).map(
      (s) => s.getAttribute('name')
    )
  );
}

const { decodeAndroidString } = require('@/../src/plugins/nativeStrings.js');

const ANDROID_NS = 'http://schemas.android.com/apk/res/android';

let res: string;

let root: string;

function parseAndroidWidgetPreviews(file: string): Element {
  return new DOMParser().parseFromString(fs.readFileSync(file, 'utf8'), 'text/xml')
    .documentElement as unknown as Element;
}

function attr(el: Element, name: string): string | null {
  return el.getAttributeNS(ANDROID_NS, name) || null;
}

function stringsAndroidWidgetPreviews(): Map<string, string> {
  const out = new Map<string, string>();
  const dir = path.join(res, 'values');
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.xml'))) {
    const nodes = parseAndroidWidgetPreviews(path.join(dir, file)).getElementsByTagName('string');
    for (let i = 0; i < nodes.length; i++) {
      out.set(nodes[i].getAttribute('name') ?? '', decodeAndroidString(nodes[i].textContent ?? ''));
    }
  }
  return out;
}

function sampleWords(): Set<string> {
  const words = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) words.add(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(JSON.parse(fs.readFileSync(path.join(projectRoot, 'widget/fixtures/demo.json'), 'utf8')));
  return words;
}

type Text = { id: string; text: string | null };

function shownTexts(layout: string, names: Map<string, string>): Text[] {
  const out: Text[] = [];
  const visit = (el: Element): void => {
    if (attr(el, 'visibility') === 'gone') return;
    if (el.tagName === 'include') {
      const name = (el.getAttribute('layout') ?? '').replace('@layout/', '');
      visit(parseAndroidWidgetPreviews(path.join(res, 'layout', `${name}.xml`)));
      return;
    }
    const rule = attr(el, 'layout_width') === '1dp' || attr(el, 'layout_height') === '1dp';
    const id = attr(el, 'id');
    if (el.tagName === 'TextView' && id && !rule) {
      const raw = attr(el, 'text');
      const text = raw?.startsWith('@string/') ? (names.get(raw.slice(8)) ?? null) : raw;
      out.push({ id, text });
    }
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (child.nodeType === 1) visit(child as unknown as Element);
    }
  };
  visit(parseAndroidWidgetPreviews(path.join(res, 'layout', `${layout}.xml`)));
  return out;
}

const infos = (): string[] =>
  fs.readdirSync(path.join(res, 'xml')).filter((name) => name.endsWith('_info.xml'));

function previewOf(info: string): string {
  return (
    attr(parseAndroidWidgetPreviews(path.join(res, 'xml', info)), 'previewLayout') ?? ''
  ).replace('@layout/', '');
}

function generateAndroidWidgetShape(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-shape-'));
  dirs.push(root);
  plugin.writeWidgetSources(projectRoot, root, PKG);
  return path.join(root, 'app', 'src', 'main', 'res');
}

function rootOf(file: string): Element {
  return new DOMParser().parseFromString(fs.readFileSync(file, 'utf8'), 'text/xml').documentElement;
}

function dimens(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  const list = rootOf(file).getElementsByTagName('dimen');
  for (let i = 0; i < list.length; i++) {
    out[list[i].getAttribute('name') ?? ''] = list[i].textContent ?? '';
  }
  return out;
}

const SURFACES = ['@drawable/widget_background'];

function launcherLayouts(res: string): string[] {
  const named = new Set<string>();
  for (const file of fs.readdirSync(path.join(res, 'xml'))) {
    const info = rootOf(path.join(res, 'xml', file));
    if (info.tagName !== 'appwidget-provider') continue;
    for (const key of ['android:initialLayout', 'android:previewLayout']) {
      const ref = info.getAttribute(key);
      if (ref) named.add(ref.replace('@layout/', ''));
    }
  }
  for (const file of fs.readdirSync(path.join(res, 'layout'))) {
    const background = rootOf(path.join(res, 'layout', file)).getAttribute('android:background');
    if (background && SURFACES.includes(background)) named.add(file.replace(/\.xml$/, ''));
  }
  return [...named].sort();
}

function bundles(): string {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-control-'));
  iosPlugin.writeWidgetBundles(dest);
  return fs.readFileSync(path.join(dest, iosPlugin.BUNDLES_FILE), 'utf8');
}

const WIDGET_DIR = path.join(projectRoot, 'widget/ios/VeloqWidget');

function readWidget(file: string): string {
  const at = path.join(WIDGET_DIR, file);
  return fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : '';
}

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

      describe('the Insights widget in the Android gallery', () => {
        vaultIt('is registered with a label from the string resources', () => {
          const app: { receiver: Entry[] } = { receiver: [] };
          androidPlugin.applyReceivers(app);
          const insights = app.receiver.find(
            (r) => r.$['android:name'] === '.widget.VeloqInsightsWidgetProvider'
          );
          expect(insights?.$['android:label']).toBe('@string/widget_insights_label');
        });

        vaultIt('registers its picker with the launcher', () => {
          const app: { activity: Entry[] } = { activity: [] };
          androidPlugin.applyActivities(app);
          const picker = app.activity.find(
            (a) => a.$['android:name'] === '.widget.InsightsWidgetConfigureActivity'
          );
          expect(picker?.$['android:exported']).toBe('true');
          expect(JSON.stringify(picker)).toContain('android.appwidget.action.APPWIDGET_CONFIGURE');
        });

        vaultIt(
          'names a picker class that is generated into the package, and makes opening it optional',
          () => {
            const main = generate();
            const info = infoAttributes(
              fs.readFileSync(path.join(main, 'res', 'xml', 'widget_insights_info.xml'), 'utf8')
            );
            expect(info['android:configure']).toBe(`${PKG}.widget.InsightsWidgetConfigureActivity`);
            expect(info['android:widgetFeatures']).toBe('reconfigurable|configuration_optional');
            expect(info['android:description']).toBe('@string/widget_insights_description');
            for (const file of [
              'InsightsWidgetConfigureActivity.kt',
              'VeloqInsightsWidgetProvider.kt',
              'InsightsWidgetRenderer.kt',
            ]) {
              expect(
                fs.existsSync(path.join(main, 'java', ...PKG.split('.'), 'widget', file))
              ).toBe(true);
            }
          }
        );

        vaultIt(
          'defines the strings it points at, one name for every category, in every locale',
          () => {
            const main = generate();
            const files: Record<string, string> = strings.androidStringFiles(
              strings.loadLocaleBundles()
            );
            const defined = (xml: string) =>
              new Set(
                Array.from(
                  new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName('string')
                ).map((s) => s.getAttribute('name'))
              );
            const wanted = [
              'widget_insights_label',
              'widget_insights_description',
              'widget_insights_empty',
              'widget_insights_more',
              'widget_insights_kinds_choose',
              'widget_insights_save',
              ...insightCategories().map((kind) => `widget_insight_kind_${kind}`),
            ];

            expect(Object.keys(files).length).toBeGreaterThan(1);
            for (const [dir, xml] of Object.entries(files)) {
              const names = defined(xml);
              expect([dir, wanted.filter((name) => !names.has(name))]).toEqual([dir, []]);
            }
            for (const dir of Object.keys(files)) {
              expect(fs.existsSync(path.join(main, 'res', dir, strings.ANDROID_STRINGS_FILE))).toBe(
                true
              );
            }
          }
        );

        vaultIt(
          'writes the count of further rows from a template that keeps its slot in every locale',
          () => {
            const files: Record<string, string> = strings.androidStringFiles(
              strings.loadLocaleBundles()
            );
            for (const [dir, xml] of Object.entries(files)) {
              const more = new DOMParser()
                .parseFromString(xml, 'text/xml')
                .getElementsByTagName('string');
              const template = Array.from(more).find(
                (s) => s.getAttribute('name') === 'widget_insights_more'
              );
              expect([dir, template?.textContent?.includes('{{rest}}')]).toEqual([dir, true]);
            }
          }
        );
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

        vaultIt('compiles the Swift files the widget is written in', () => {
          const compiled = iosPlugin.widgetSwiftFiles(projectRoot);
          for (const file of [
            'InsightsWidgetModel.swift',
            'WidgetInsights.swift',
            'WidgetInsightsIntent.swift',
          ]) {
            expect(compiled).toContain(file);
          }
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
        vaultIt(
          'is registered with its provider info and a label from the string resources',
          () => {
            const app: { receiver: Entry[] } = { receiver: [] };
            androidPlugin.applyReceivers(app);
            const strength = app.receiver.find(
              (r) => r.$['android:name'] === '.widget.VeloqStrengthWidgetProvider'
            );
            expect(strength?.$['android:label']).toBe('@string/widget_strength_label');
            expect(JSON.stringify(strength)).toContain('@xml/widget_strength_info');
          }
        );

        vaultIt(
          'registers no picker, and drops one an earlier prebuild left in the manifest',
          () => {
            const stale = '.widget.StrengthWidgetConfigureActivity';
            const app: { activity: Entry[] } = { activity: [{ $: { 'android:name': stale } }] };
            androidPlugin.applyActivities(app);
            expect(app.activity.map((a) => a.$['android:name'])).not.toContain(stale);
          }
        );

        vaultIt('is placed with no configure step, and compiles no picker', () => {
          const main = generateAndroidStrengthWidget();
          const info = attributes(
            fs.readFileSync(path.join(main, 'res', 'xml', 'widget_strength_info.xml'), 'utf8')
          );
          expect(info['android:configure']).toBeUndefined();
          expect(info['android:widgetFeatures']).toBeUndefined();
          expect(info['android:description']).toBe('@string/widget_strength_description');
          expect(info['android:initialLayout']).toBe('@layout/widget_strength');
          const widgetJava = path.join(main, 'java', ...PKG.split('.'), 'widget');
          for (const file of ['StrengthWidgetConfigureActivity.kt', 'StrengthWidgetChoice.kt']) {
            expect([file, fs.existsSync(path.join(widgetJava, file))]).toEqual([file, false]);
          }
          for (const file of [
            'StrengthWidgetModel.kt',
            'StrengthWidgetRenderer.kt',
            'VeloqStrengthWidgetProvider.kt',
            'BodyBitmap.kt',
            'BodyOutline.kt',
          ]) {
            expect(fs.existsSync(path.join(widgetJava, file))).toBe(true);
          }
        });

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

        vaultIt('defines the strings it points at in every locale', () => {
          const main = generateAndroidStrengthWidget();
          const files: Record<string, string> = strings.androidStringFiles(
            strings.loadLocaleBundles()
          );
          const defined = (xml: string) =>
            new Set(
              Array.from(
                new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName('string')
              ).map((s) => s.getAttribute('name'))
            );
          const wanted = [
            'widget_strength_label',
            'widget_strength_description',
            'widget_open_app',
            'widget_to_see_training',
          ];

          expect(Object.keys(files).length).toBeGreaterThan(1);
          for (const [dir, xml] of Object.entries(files)) {
            const names = defined(xml);
            expect([dir, wanted.filter((name) => !names.has(name))]).toEqual([dir, []]);
          }
          for (const dir of Object.keys(files)) {
            expect(fs.existsSync(path.join(main, 'res', dir, strings.ANDROID_STRINGS_FILE))).toBe(
              true
            );
          }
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
        const app: { receiver: Entry[] } = {
          receiver: [{ $: { 'android:name': RECORD_RECEIVER } }],
        };
        plugin.applyReceivers(app);
        const names = app.receiver.map((r) => r.$['android:name']);
        expect(names).not.toContain(RECORD_RECEIVER);
        expect(names).toContain('.widget.VeloqWidgetProvider');
      });

      it('registers no Record picker, and removes one an earlier prebuild left', () => {
        const app: { activity: Entry[] } = { activity: [{ $: { 'android:name': RECORD_PICKER } }] };
        plugin.applyActivities(app);
        const names = app.activity.map((a) => a.$['android:name']);
        expect(names).not.toContain(RECORD_PICKER);
        expect(names).toContain('.widget.SummaryWidgetConfigureActivity');
      });

      vaultIt('keeps the Quick Settings tile', () => {
        const app: { service: Entry[] } = { service: [] };
        plugin.applyServices(app);
        expect(app.service.map((s) => s.$['android:name'])).toContain('.widget.RecordTileService');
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

      vaultIt(
        'puts no Record widget in either iOS bundle, and keeps the Control and the Live Activity',
        () => {
          const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'record-retired-ios-'));
          try {
            iosPlugin.writeWidgetBundles(dest);
            const swift = fs.readFileSync(path.join(dest, iosPlugin.BUNDLES_FILE), 'utf8');
            expect(swift).not.toMatch(/RecordWidget\(\)/);
            for (const half of swift.split('struct VeloqWidgetsConfigurable')) {
              expect(half).toMatch(/Veloq(Configurable)?Widget\(\)/);
              expect(half).toContain('VeloqRecordControl()');
              expect(half).toContain('VeloqRecordingLiveActivity()');
            }
          } finally {
            fs.rmSync(dest, { recursive: true, force: true });
          }
        }
      );
    });
  });

  vaultDescribe('with-android-widget', () => {
    describe('androidSummaryWidget', () => {
      /**
       * Scenario: an athlete places the Summary widget from the Android widget gallery.
       *
       * Expected behaviour: the gallery names it in the athlete's language and describes it, the
       * launcher opens the card's picker as the widget is placed and again on reconfigure, and the picker
       * is optional so dismissing it leaves a working widget, and every resource the manifest and the
       * provider info point at exists in the generated project.
       */

      afterEach(() => {
        for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
      });

      describe('the Summary widget in the Android gallery', () => {
        it('is labelled with a string resource rather than the application name', () => {
          const summary = receivers().find(
            (r) => r.$['android:name'] === '.widget.VeloqWidgetProvider'
          );
          expect(summary?.$['android:label']).toBe('@string/widget_summary_label');
        });

        it('registers its picker activity with the launcher', () => {
          const picker = activities().find(
            (a) => a.$['android:name'] === '.widget.SummaryWidgetConfigureActivity'
          );
          expect(picker).toBeDefined();
          expect(picker?.$['android:exported']).toBe('true');
          expect(JSON.stringify(picker)).toContain('android.appwidget.action.APPWIDGET_CONFIGURE');
        });

        it('names a picker class that is generated into the package, and makes opening it optional', () => {
          const main = generateWithAndroidWidget();
          const info = attributesWithAndroidWidget(
            fs.readFileSync(path.join(main, 'res', 'xml', 'veloq_widget_info.xml'), 'utf8')
          );
          expect(info['android:configure']).toBe(`${PKG}.widget.SummaryWidgetConfigureActivity`);
          expect(info['android:widgetFeatures']).toBe('reconfigurable|configuration_optional');
          expect(info['android:description']).toBe('@string/widget_summary_description');
          expect(
            fs.existsSync(
              path.join(
                main,
                'java',
                ...PKG.split('.'),
                'widget',
                'SummaryWidgetConfigureActivity.kt'
              )
            )
          ).toBe(true);
        });

        it('defines the strings it points at, in every locale the app ships', () => {
          const main = generateWithAndroidWidget();
          const files: Record<string, string> = strings.androidStringFiles(
            strings.loadLocaleBundles()
          );
          const defined = (xml: string) =>
            new Set(
              Array.from(
                new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName('string')
              ).map((s) => s.getAttribute('name'))
            );

          const wanted = [
            'widget_summary_label',
            'widget_summary_description',
            'widget_summary_choose',
            'widget_summary_metric',
            'widget_summary_follow_card',
            'widget_summary_sparkline',
            'widget_summary_supporting',
            'widget_summary_on',
            'widget_summary_off',
            'widget_summary_save',
          ];
          expect(Object.keys(files).length).toBeGreaterThan(1);
          for (const [dir, xml] of Object.entries(files)) {
            for (const name of wanted)
              expect([dir, name, defined(xml).has(name)]).toEqual([dir, name, true]);
          }
          for (const dir of Object.keys(files)) {
            expect(fs.existsSync(path.join(main, 'res', dir, strings.ANDROID_STRINGS_FILE))).toBe(
              true
            );
          }
        });
      });
    });

    describe('androidWidgetConfigure', () => {
      /**
       * Scenario: an athlete places a configurable widget, which opens a full-screen picker activity on
       * a phone that enforces edge-to-edge.
       *
       * Expected behaviour: every picker runs under one Material 3 theme in the brand colours, so its
       * toolbar, ticks, radios and Save button match the app in light and dark. The theme and every
       * resource the picker layouts point at exist in the generated project, in every locale, and the
       * Material components library the pickers compile against is a direct dependency of the app
       * rather than one that happens to arrive through another library.
       */

      afterEach(() => {
        for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
      });

      /** Every resource of one type defined under `values*` directories, keyed by directory. */

      describe('the Android widget pickers', () => {
        it('run every picker under one shared theme', () => {
          expect(plugin.CONFIGURE_THEME).toMatch(/^@style\/\S+$/);
          const themes = pickers().map((a) => a.$['android:theme']);
          expect(themes.length).toBeGreaterThan(0);
          expect(new Set(themes)).toEqual(new Set([plugin.CONFIGURE_THEME]));
        });

        it('defines that theme as a Material 3 day-night theme carrying the brand primary', () => {
          const res = path.join(generateAndroidWidgetConfigure(), 'res');
          const name = plugin.CONFIGURE_THEME.replace('@style/', '');
          const styles = fs
            .readdirSync(path.join(res, 'values'))
            .filter((f) => f.endsWith('.xml'))
            .flatMap((f) =>
              Array.from(parse(path.join(res, 'values', f)).getElementsByTagName('style'))
            )
            .filter((s) => s.getAttribute('name') === name);
          expect(styles).toHaveLength(1);
          expect(styles[0].getAttribute('parent')).toBe('Theme.Material3.DayNight.NoActionBar');

          const items: Record<string, string> = Object.fromEntries(
            Array.from(styles[0].getElementsByTagName('item')).map((i) => [
              i.getAttribute('name') ?? '',
              i.textContent?.trim() ?? '',
            ])
          );
          expect(items.colorPrimary).toBe('@color/widget_primary');
          expect(items.colorOnPrimary).toBe('@color/widget_text_on_primary');

          // Every colour the theme names has a default; the night qualifier only overrides it.
          const colours = defined(res, 'color');
          for (const value of Object.values(items)) {
            const ref = /^@color\/(.+)$/.exec(value);
            if (!ref) continue;
            expect([ref[1], colours.get('values')?.has(ref[1])]).toEqual([ref[1], true]);
          }
        });

        it('point only at strings, colours and dimensions the generated project defines', () => {
          const res = path.join(generateAndroidWidgetConfigure(), 'res');
          const kinds: Record<string, Map<string, Set<string>>> = {
            string: defined(res, 'string'),
            color: defined(res, 'color'),
            dimen: defined(res, 'dimen'),
          };
          const ids = new Set<string>();
          for (const layout of CONFIGURE_LAYOUTS) {
            const xml = fs.readFileSync(path.join(res, 'layout', layout), 'utf8');
            for (const [, id] of xml.matchAll(/@\+id\/(\w+)/g)) ids.add(id);
            for (const [, kind, name] of xml.matchAll(/@(string|color|dimen)\/(\w+)/g)) {
              expect([layout, name, kinds[kind].get('values')?.has(name)]).toEqual([
                layout,
                name,
                true,
              ]);
              if (kind !== 'string') continue;
              // A string a picker shows is translated in every locale the app ships.
              for (const [dir, names] of kinds.string) {
                if (names.size === 0) continue;
                expect([dir, name, names.has(name)]).toEqual([dir, name, true]);
              }
            }
          }
          // The base activity finds the toolbar and the content frame by these ids.
          expect([...ids]).toEqual(
            expect.arrayContaining(['widget_configure_toolbar', 'widget_configure_content'])
          );
        });
      });

      describe('the Material components dependency', () => {
        const gradle = `android {\n}\n\ndependencies {\n    implementation("com.facebook.react:react-android")\n}\n`;

        it('is added to the app dependencies', () => {
          const out = plugin.applyMaterialDependency(gradle);
          const block = out.slice(out.indexOf('dependencies {'));
          expect(block).toContain(`implementation "${plugin.MATERIAL_DEPENDENCY}"`);
          expect(plugin.MATERIAL_DEPENDENCY).toMatch(/^com\.google\.android\.material:material:\d/);
        });

        it('is added once however many times prebuild runs', () => {
          const twice = plugin.applyMaterialDependency(plugin.applyMaterialDependency(gradle));
          expect(twice.split(plugin.MATERIAL_DEPENDENCY)).toHaveLength(2);
        });

        it('refuses a build file with no dependencies block rather than writing a broken one', () => {
          expect(() => plugin.applyMaterialDependency('android {\n}\n')).toThrow(/dependencies/);
        });
      });
    });

    describe('androidWidgetFace', () => {
      /**
       * Scenario: a launcher inflates a widget's layout through the framework TextView, which reads a
       * font family's `android:` attributes and not the AndroidX `app:` ones the app's own family
       * carries, and finds a font a layout names only if the widget plugin wrote it.
       *
       * Expected behaviour: the plugin writes the widget family with both namespaces, at 400, 600 and
       * 700 so `textStyle="bold"` picks the bold file, beside the bundled files it names, and every
       * family a written layout or the picker theme names is one it wrote.
       */

      afterEach(() => {
        for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
      });

      describe('the Android widget face', () => {
        it('writes the widget family at 400, 600 and 700 in both namespaces, beside the files it names', () => {
          const res = generateAndroidWidgetFace();
          const family = fonts(res, 'widget_manrope');
          expect(family.map((f) => [f.weight, f.style])).toEqual([
            ['400', 'normal'],
            ['600', 'normal'],
            ['700', 'normal'],
          ]);
          for (const f of family) {
            expect(f.appFont).toBe(f.font);
            expect(f.appWeight).toBe(f.weight);
          }
          const files = family.map((f) => (f.font ?? '').replace('@font/', ''));
          const bundled: Record<string, string> = {
            '400': 'Manrope-Regular.ttf',
            '600': 'Manrope-SemiBold.ttf',
            '700': 'Manrope-Bold.ttf',
          };
          family.forEach((f, i) => {
            const written = fs.readFileSync(path.join(res, 'font', `${files[i]}.ttf`));
            const source = fs.readFileSync(
              path.join(projectRoot, 'assets/fonts', bundled[f.weight ?? ''])
            );
            expect(written.equals(source)).toBe(true);
          });
        });

        it('names no family in a written layout or the picker theme that it did not write', () => {
          const res = generateAndroidWidgetFace();
          const written = new Set(
            fs.readdirSync(path.join(res, 'font')).map((f) => `@font/${f.replace(/\.\w+$/, '')}`)
          );
          const named = new Set<string>();
          const sources = [
            ...fs
              .readdirSync(path.join(res, 'layout'))
              .map((file) => path.join(res, 'layout', file)),
            path.join(res, 'values', 'widget_configure_theme.xml'),
          ];
          for (const file of sources) {
            const xml = fs.readFileSync(file, 'utf8');
            for (const [, ref] of xml.matchAll(/android:fontFamily="([^"]+)"/g)) named.add(ref);
            for (const [, ref] of xml.matchAll(/name="(?:android:)?fontFamily">([^<]+)</g))
              named.add(ref);
          }
          expect(named).toEqual(new Set(['@font/widget_manrope']));
          for (const ref of named) expect(written.has(ref)).toBe(true);
        });
      });
    });

    describe('androidWidgetPicker', () => {
      /**
       * Scenario: an athlete opens the Android widget picker on Android 12 or later.
       *
       * Expected behaviour: every widget the app registers shows a line under its preview saying what it
       * shows, in the athlete's language. Each provider info names a description string, and that string
       * is generated for every locale the app ships. Each receiver names its widget with a label of its
       * own, so no entry in the list falls back to the application name.
       */

      afterEach(() => {
        for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
      });

      /** The provider info resource each registered receiver points the launcher at. */

      describe('the Android widget picker', () => {
        it('describes every registered widget with a string defined in every locale', () => {
          const res = generateAndroidWidgetPicker();
          const files: Record<string, string> = strings.androidStringFiles(
            strings.loadLocaleBundles()
          );
          const infos = providerInfos();
          expect(infos).toContain('widget_activity_info');
          expect(Object.keys(files).length).toBeGreaterThan(1);

          for (const info of infos) {
            const file = path.join(res, 'xml', `${info}.xml`);
            const root = new DOMParser().parseFromString(
              fs.readFileSync(file, 'utf8'),
              'text/xml'
            ).documentElement;
            const description = root.getAttribute('android:description') ?? '';
            expect([info, description]).toEqual([info, expect.stringMatching(/^@string\/\w+$/)]);

            const name = description.replace('@string/', '');
            for (const [dir, xml] of Object.entries(files)) {
              expect([info, dir, name, definedAndroidWidgetPicker(xml).has(name)]).toEqual([
                info,
                dir,
                name,
                true,
              ]);
            }
          }
        });

        it('names every registered widget with a label of its own, defined in every locale', () => {
          const files: Record<string, string> = strings.androidStringFiles(
            strings.loadLocaleBundles()
          );
          const app: { receiver: EntryAndroidWidgetPicker[] } = { receiver: [] };
          plugin.applyReceivers(app);
          expect(app.receiver.length).toBeGreaterThan(1);

          for (const receiver of app.receiver) {
            const name = receiver.$['android:name'];
            const label = receiver.$['android:label'] ?? '';
            expect([name, label]).toEqual([name, expect.stringMatching(/^@string\/\w+$/)]);
            expect([name, label]).not.toEqual([name, '@string/app_name']);

            const key = label.replace('@string/', '');
            for (const [dir, xml] of Object.entries(files)) {
              expect([name, dir, key, definedAndroidWidgetPicker(xml).has(key)]).toEqual([
                name,
                dir,
                key,
                true,
              ]);
            }
          }
        });

        it('labels a receiver an earlier prebuild registered without one', () => {
          const app: { receiver: EntryAndroidWidgetPicker[] } = {
            receiver: [
              {
                $: {
                  'android:name': '.widget.VeloqActivityWidgetProvider',
                  'android:exported': 'true',
                },
                'meta-data': [],
              },
            ],
          };
          plugin.applyReceivers(app);
          plugin.applyReceivers(app);

          const activity = app.receiver.filter(
            (r) => r.$['android:name'] === '.widget.VeloqActivityWidgetProvider'
          );
          expect(activity.map((r) => r.$['android:label'])).toEqual([
            '@string/widget_activity_label',
          ]);
        });
      });
    });

    describe('androidWidgetPreviews', () => {
      /**
       * Scenario: an athlete opens the launcher's widget picker. The picker draws each widget from the
       * preview layout its provider info names, inflated as authored with nothing bound, so a preview
       * that is the widget's own layout shows an empty card or the widget's name alone.
       *
       * Expected behaviour: every widget that draws the snapshot names a preview layout written from
       * the sample library, every text it shows carries words, and the words are the sample's.
       */

      beforeAll(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-previews-'));
        androidPlugin.writeWidgetSources(projectRoot, root, PKG);
        res = path.join(root, 'app', 'src', 'main', 'res');
      });

      afterAll(() => {
        fs.rmSync(root, { recursive: true, force: true });
      });

      /** The default-locale string resources, by name. */

      /** Every string the sample library carries. */

      /**
       * The text views a layout shows as authored, includes followed, with each one's words resolved.
       * A view under a gone parent is not shown, and a one-dp rule is a divider rather than a text.
       */

      /** The layout an info names as its preview, without the `@layout/` prefix. */

      describe('the widget previews in the Android picker', () => {
        it('names a preview layout that exists for every widget', () => {
          expect(infos().length).toBeGreaterThan(0);
          const missing = infos().filter(
            (info) => !fs.existsSync(path.join(res, 'layout', `${previewOf(info)}.xml`))
          );
          expect(missing).toEqual([]);
        });

        it('draws words in every text a preview shows', () => {
          const names = stringsAndroidWidgetPreviews();
          const empty = infos().flatMap((info) =>
            shownTexts(previewOf(info), names)
              .filter((t) => !t.text?.trim())
              .map((t) => `${info}: ${t.id}`)
          );
          expect(empty).toEqual([]);
        });

        it('draws the sample library in every widget that draws the snapshot', () => {
          const names = stringsAndroidWidgetPreviews();
          const words = sampleWords();
          const unfilled = infos().filter(
            (info) =>
              shownTexts(previewOf(info), names).filter((t) => words.has(t.text ?? '')).length < 3
          );
          expect(unfilled).toEqual([]);
        });

        /**
         * A preview is inflated by the launcher with nothing bound, so a colour it names that the
         * theme no longer defines fails the app's resource link rather than any one widget.
         */
        it('names only colours the widget theme defines', () => {
          const theme = fs.readFileSync(path.join(res, 'values', 'widget_theme.xml'), 'utf8');
          const defined = new Set([...theme.matchAll(/<color name="([\w]+)"/g)].map((m) => m[1]));
          const undefinedColours = infos().flatMap((info) => {
            const xml = fs.readFileSync(path.join(res, 'layout', `${previewOf(info)}.xml`), 'utf8');
            return [...xml.matchAll(/@color\/(widget_[\w]+)/g)]
              .map((m) => m[1])
              .filter((name) => !defined.has(name))
              .map((name) => `${info}: ${name}`);
          });
          expect(undefinedColours).toEqual([]);
        });

        /** A value is primary text: the measure's colour is said by the key dot beside it. */
        it('draws the Summary values in primary text with a key dot in the measure colour', () => {
          const xml = fs.readFileSync(
            path.join(res, 'layout', 'widget_preview_summary.xml'),
            'utf8'
          );
          const element = (id: string) =>
            new RegExp(`<[A-Za-z][\\w.]*\\b[^>]*?android:id="@\\+id/${id}"[^>]*?>`).exec(
              xml
            )?.[0] ?? '';
          expect(element('sum_value')).toContain('android:textColor="@color/widget_text_primary"');
          expect(element('sum_line')).not.toMatch(/textColor="@color\/widget_(form|blue|fatigue)/);
          expect(element('sum_key')).toMatch(
            /android:tint="@color\/widget_(form_\w+|blue|fatigue)"/
          );
        });
      });
    });

    describe('androidWidgetShape', () => {
      /**
       * Scenario: a widget is placed on an Android 12 or later launcher whose widget corners are rounder
       * than the app's own 16dp.
       *
       * Expected behaviour: the widget takes the launcher's corner radius rather than a fixed one, and
       * every surface a launcher draws marks its root as the system background and clips to it, so the
       * corners match the system widgets beside it and the launch transition can start from the widget.
       * Below Android 12 the fixed radius stays.
       */

      afterEach(() => {
        for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
      });

      /** Every layout a provider info names, and every layout whose root draws a widget surface. */

      describe('the Android widget shape', () => {
        it('takes the launcher corner radii from Android 12 and keeps the fixed radius below it', () => {
          const res = generateAndroidWidgetShape();
          const v31 = path.join(res, 'values-v31', 'widget_theme.xml');
          expect(fs.existsSync(v31)).toBe(true);
          expect(dimens(v31)).toEqual({
            widget_radius: '@android:dimen/system_app_widget_background_radius',
            widget_radius_inner: '@android:dimen/system_app_widget_inner_radius',
          });
          const base = dimens(path.join(res, 'values', 'widget_theme.xml'));
          expect(base.widget_radius).toMatch(/^\d+dp$/);
          expect(base.widget_radius_inner).toMatch(/^\d+dp$/);
        });

        it('marks the root of every launcher layout as the system background and clips to it', () => {
          const res = generateAndroidWidgetShape();
          const layouts = launcherLayouts(res);
          expect(layouts).toEqual(
            expect.arrayContaining([
              'widget_small',
              'widget_short',
              'widget_medium',
              'widget_large',
              'widget_activity_small',
              'widget_activity_medium',
              'widget_insights',
              'widget_insights_short',
              'widget_strength',
              'widget_strength_small',
              'widget_preview_summary',
            ])
          );
          const unmarked = layouts.filter((name) => {
            const root = rootOf(path.join(res, 'layout', `${name}.xml`));
            return (
              root.getAttribute('android:id') !== '@android:id/background' ||
              root.getAttribute('android:clipToOutline') !== 'true'
            );
          });
          expect(unmarked).toEqual([]);
        });
      });
    });
  });
});

vaultDescribe('with-ios-widget', () => {
  /**
   * Scenario: an athlete wants "when I leave home, start a ride" as a Shortcuts
   * automation, or just to say it to Siri. Neither is possible: the tree declares
   * no App Intent and no `AppShortcutsProvider`, so Veloq has no action at all.
   *
   * Expected behaviour: one App Intent in the app target, surfaced by an
   * `AppShortcutsProvider` so it appears in Siri, Spotlight and the Shortcuts
   * action list. It opens the same deep link every other record surface uses,
   * which is why the rule for composing that link is shared with the widget target
   * rather than written a second time.
   */

  describe('the record deep link is one rule, shared by both targets', () => {
    it('is compiled by the app target and the extension both', () => {
      expect(iosPlugin.SHARED_APP_FILES).toContain('RecordDeepLink.swift');
      expect(iosPlugin.SHARED_APP_FILES).toContain('VeloqAppShortcuts.swift');
      expect(iosPlugin.widgetSwiftFiles(projectRoot)).toContain('RecordDeepLink.swift');
    });

    it('compiles the sport entity in both targets, so the phrase and the widget share one list', () => {
      expect(iosPlugin.SHARED_APP_FILES).toContain('RecordSportEntity.swift');
      expect(iosPlugin.widgetSwiftFiles(projectRoot)).toContain('RecordSportEntity.swift');
    });
  });

  describe('iosRecordControl', () => {
    /**
     * Scenario: a rider stops at the top of the driveway with the phone locked and
     * wants to be recording without unlocking and hunting for the app.
     *
     * Expected behaviour: iOS 18's Control surfaces (Control Centre, the Lock Screen
     * and the Action Button) carry a Veloq Record button. It is a `ControlWidget` in
     * the WidgetKit extension that already exists, gated at iOS 18 inside the bundle
     * body the way the Live Activity is gated at 16.2, and its intent opens the same
     * deep link every other record surface uses, so one rule decides the sport.
     */

    describe('the Record control is an iOS 18 ControlWidget in the existing extension', () => {
      it('is in both generated bundles, gated at 18 the way the Live Activity is at 16.2', () => {
        const swift = bundles();
        const occurrences = swift.match(/VeloqRecordControl\(\)/g) ?? [];
        expect(occurrences).toHaveLength(2);
        for (const half of swift.split('struct VeloqWidgetsConfigurable')) {
          const at = half.indexOf('VeloqRecordControl()');
          expect(at).toBeGreaterThan(-1);
          expect(half.lastIndexOf('if #available(iOS 18.0, *)', at)).toBeGreaterThan(-1);
        }
      });

      it('is compiled by the target, which reads the tracked directory', () => {
        expect(iosPlugin.widgetSwiftFiles(projectRoot)).toContain('RecordControl.swift');
      });
    });

    /**
     * Scenario: the athlete taps the Record control in Control Centre. Its intent
     * opens the app, and iOS refuses that from an extension: chronod logs
     * "openAppWhenRun is not supported in extensions" and nothing opens.
     *
     * Expected behaviour: the intent is compiled into the app as well as the
     * extension, so the system runs it in the app, and its source is the shared
     * directory both targets copy from.
     */

    describe("the Record control's intent runs in the app", () => {
      const intentFile = 'StartRecordingIntent.swift';

      it('is compiled by the app target and the extension both', () => {
        expect(iosPlugin.SHARED_APP_FILES).toContain(intentFile);
        expect(iosPlugin.widgetSwiftFiles(projectRoot)).toContain(intentFile);
      });

      it('is written into both target directories by the prebuild', () => {
        const native = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-control-files-'));
        try {
          iosPlugin.writeWidgetFiles(projectRoot, native, 'VeloqDev', false);
          expect(fs.existsSync(path.join(native, 'VeloqDev', intentFile))).toBe(true);
          expect(fs.existsSync(path.join(native, 'VeloqWidget', intentFile))).toBe(true);
        } finally {
          fs.rmSync(native, { recursive: true, force: true });
        }
      });
    });
  });

  describe('iosStrengthWidget', () => {
    /**
     * Scenario: an athlete places the Strength widget from the iOS widget gallery, on iOS 16 and on
     * iOS 17.
     *
     * Expected behaviour: both generated bundles carry the one static widget over the trailing 30
     * days at the one kind, so a widget placed while it still had a period to edit keeps its place
     * and has nothing left to edit; the extension compiles every file the widget is written in; and
     * the gallery name and description read a translation in every language the catalogue carries.
     */

    afterEach(() => {
      for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
    });

    describe('the Strength widget in the iOS bundles', () => {
      it('is the one static widget in both bundles, at the kind it was placed under', () => {
        const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'strength-widget-ios-'));
        dirs.push(dest);
        iosPlugin.writeWidgetBundles(dest);
        const swift = fs.readFileSync(path.join(dest, 'WidgetBundles.swift'), 'utf8');
        const configurable = swift.indexOf('struct VeloqWidgetsConfigurable');
        expect(swift.slice(0, configurable)).toContain('VeloqStrengthWidget()');
        expect(swift.slice(configurable)).toContain('VeloqStrengthWidget()');
        expect(swift).not.toContain('VeloqConfigurableStrengthWidget');

        const widget = readWidget('WidgetStrength.swift');
        expect([...widget.matchAll(/let kind = "(\w+)"/g)].map((m) => m[1])).toEqual([
          'VeloqStrengthWidget',
        ]);
        expect(widget).toContain('StaticConfiguration(kind: kind');
      });

      it('compiles the Swift files the widget is written in, and no period picker', () => {
        const compiled = iosPlugin.widgetSwiftFiles(projectRoot);
        for (const file of [
          'StrengthWidgetModel.swift',
          'BodyShape.swift',
          'BodyOutline.swift',
          'WidgetStrength.swift',
        ]) {
          expect(compiled).toContain(file);
        }
        expect(compiled).not.toContain('WidgetStrengthIntent.swift');
      });

      it('names itself in every language the catalogue carries', () => {
        const catalogue = strings.localizableCatalogue(strings.loadLocaleBundles());
        const languages: string[] = strings.appleLanguages();
        const gallery = /\.configurationDisplayName\("([^"]+)"\)\s*\.description\("([^"]+)"\)/g;
        const shown = [...readWidget('WidgetStrength.swift').matchAll(gallery)].flatMap((m) => [
          m[1],
          m[2],
        ]);

        expect(shown).toEqual(['Strength', 'The muscles you trained, shaded by sets.']);
        for (const key of new Set(shown)) {
          const translated = Object.keys(catalogue.strings[key]?.localizations ?? {});
          expect([key, languages.filter((language) => !translated.includes(language))]).toEqual([
            key,
            [],
          ]);
        }
      });
    });
  });
});
