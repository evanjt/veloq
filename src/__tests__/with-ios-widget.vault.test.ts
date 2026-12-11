import path from 'path';
import fs from 'fs';
import os from 'os';

const iosPlugin = require('@/../src/plugins/with-ios-widget.js');

const projectRoot = path.join(__dirname, '../..');

function bundles(): string {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-control-'));
  iosPlugin.writeWidgetBundles(dest);
  return fs.readFileSync(path.join(dest, iosPlugin.BUNDLES_FILE), 'utf8');
}

const strings = require('@/../src/plugins/nativeStrings.js');

const WIDGET_DIR = path.join(projectRoot, 'widget/ios/VeloqWidget');

const dirs: string[] = [];

function readWidget(file: string): string {
  const at = path.join(WIDGET_DIR, file);
  return fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : '';
}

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
