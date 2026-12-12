import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  LIVE_ACTIVITY_SHARED_FILES,
  applyWidgetBuildSettings,
  copySharedLiveActivitySources,
  widgetSwiftFiles,
  writeWidgetBundles,
  configureWidgetProject,
  targetUuidByName,
  addMissingSourceFiles,
  compiledSourceNames,
} from '@/../src/plugins/with-ios-widget';
import xcode from 'xcode';
import { applyEngineLinkSettings, ensureRustPhase } from '@/../src/plugins/xcodeEngineLink';

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-widget-'));
}

const TARGET = 'VeloqWidget';

const PHASE = 'PBXShellScriptBuildPhase:Build Rust library';

const LINKED_HEADER = `${TARGET}/${TARGET}-Bridging-Header.h`;

const tempDirs: string[] = [];

function openFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-widget-link-'));
  tempDirs.push(dir);
  const file = path.join(dir, 'project.pbxproj');
  fs.copyFileSync(path.join(__dirname, '__fixtures__', 'project.pbxproj'), file);
  return xcode.project(file).parseSync();
}

const options = {
  projectName: 'VeloqDev',
  swiftFiles: ['VeloqWidget.swift'],
  bundleId: 'com.veloq.app.dev',
  version: '0.4.0',
  buildNumber: '7',
};

type Proj = ReturnType<typeof openFixture>;

function widgetSettings(proj: Proj) {
  return Object.values(proj.pbxXCBuildConfigurationSection())
    .map((entry) => (typeof entry === 'string' ? undefined : entry.buildSettings))
    .filter((settings) => settings?.PRODUCT_NAME?.replace(/"/g, '') === TARGET)
    .map((settings) => settings as Record<string, unknown>);
}

function phaseOrder(proj: Proj) {
  const uuid = targetUuidByName(proj, TARGET) as string;
  const target = proj.pbxNativeTargetSection()[uuid] as unknown as {
    buildPhases: { value: string }[];
  };
  const objects = proj.hash.project.objects as Record<string, Record<string, unknown>>;
  const scripts = (objects.PBXShellScriptBuildPhase ?? {}) as Record<string, { name: string }>;
  return {
    target,
    order: target.buildPhases.map((phase) => {
      const isa = Object.keys(objects).find((key) => objects[key][phase.value] !== undefined);
      const named = scripts[phase.value]?.name?.replace(/"/g, '');
      return named ? `${isa}:${named}` : String(isa);
    }),
  };
}

function linkAsAnEarlierPrebuildDid(proj: Proj) {
  ensureRustPhase(proj, targetUuidByName(proj, TARGET) as string);
  for (const settings of widgetSettings(proj)) {
    applyEngineLinkSettings(settings, LINKED_HEADER);
    settings.PRODUCT_NAME = TARGET;
    settings.LIBRARY_SEARCH_PATHS = [
      '"$(inherited)"',
      '"$(SDKROOT)/usr/lib/swift"',
      '"$(TARGET_TEMP_DIR)/VeloqrsFFI"',
    ];
    settings.OTHER_LDFLAGS = '"$(inherited) -lveloqrs_ffi -ObjC"';
  }
}

function expectNoEngine(proj: Proj) {
  expect(phaseOrder(proj).order).not.toContain(PHASE);
  const written = widgetSettings(proj);
  expect(written.length).toBeGreaterThan(0);
  for (const settings of written) {
    expect(settings.SWIFT_OBJC_BRIDGING_HEADER).toBeUndefined();
    expect(String(settings.OTHER_LDFLAGS ?? '')).not.toContain('veloqrs_ffi');
    expect(JSON.stringify(settings.LIBRARY_SEARCH_PATHS ?? [])).not.toContain('VeloqrsFFI');
  }
}

const APP_TARGET = 'VeloqDev';

const WIDGET_TARGET = 'VeloqWidget';

const SHARED = 'RecordDeepLink.swift';

const fixtureDirs: string[] = [];

function openFixtureWithIosWidgetSharedSource(name = 'project.pbxproj') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-pbx-'));
  fixtureDirs.push(dir);
  const file = path.join(dir, 'project.pbxproj');
  fs.copyFileSync(path.join(__dirname, '__fixtures__', name), file);
  const proj = xcode.project(file).parseSync();
  return proj;
}

function targetUuid(
  proj: ReturnType<typeof openFixtureWithIosWidgetSharedSource>,
  name: string
): string {
  const section = proj.pbxNativeTargetSection();
  for (const key of Object.keys(section)) {
    if (key.endsWith('_comment')) continue;
    if (String(section[key].name).replace(/"/g, '') === name) return key;
  }
  throw new Error(`no target named ${name}`);
}

describe('withIosWidgetLiveActivity', () => {
  /**
   * Scenario: the Live Activity contract has to compile into two targets, and the
   * card only appears if the extension declares it.
   * Expected behaviour: the plugin copies the shared Swift into the bridge module,
   * names the Live Activity in every widget bundle, and opts the app in.
   */

  describe('shared Live Activity sources', () => {
    it('copies the contract into the bridge module, so both targets compile one file', () => {
      const root = tmp();
      const from = path.join(root, 'widget', 'ios', 'VeloqWidget');
      const to = path.join(root, 'modules', 'veloq-live-activity', 'ios');
      fs.mkdirSync(from, { recursive: true });
      for (const name of LIVE_ACTIVITY_SHARED_FILES) {
        fs.writeFileSync(path.join(from, name), `// ${name}\n`);
      }
      fs.writeFileSync(path.join(from, 'RecordingLiveActivity.swift'), '// views\n');

      copySharedLiveActivitySources(from, to);

      expect(fs.readdirSync(to).sort()).toEqual([...LIVE_ACTIVITY_SHARED_FILES].sort());
    });

    vaultIt('leaves the extension-only views behind, they cannot compile in the app', () => {
      expect(LIVE_ACTIVITY_SHARED_FILES).not.toContain('RecordingLiveActivity.swift');
    });
  });

  describe('widget bundles', () => {
    it('names the Live Activity in both bundles, or the card never registers', () => {
      const dir = tmp();
      writeWidgetBundles(dir);
      const swift = fs.readFileSync(path.join(dir, 'WidgetBundles.swift'), 'utf8');

      expect(swift.match(/VeloqRecordingLiveActivity\(\)/g)).toHaveLength(2);
      expect(swift).toContain('if #available(iOS 16.2, *)');
    });

    it('compiles the generated bundles, which exist only under ios/', () => {
      const projectRoot = path.join(__dirname, '../../..');
      const compiled: string[] = widgetSwiftFiles(projectRoot);
      // The tracked tree is where the list is read from and the generated file is
      // not in it, so a list taken from disk alone leaves `VeloqWidgetLauncher`
      // calling `main()` on two types the target never compiled.
      const tracked = fs
        .readdirSync(path.join(projectRoot, 'widget/ios/VeloqWidget'))
        .filter((f) => f.endsWith('.swift'));
      expect(tracked).not.toContain('WidgetBundles.swift');
      expect(compiled.filter((f) => f === 'WidgetBundles.swift')).toHaveLength(1);
      expect(compiled).toContain('VeloqWidget.swift');
    });
  });

  /**
   * Scenario: `apple.ccacheEnabled` makes the pod install route every clang call
   * through a wrapper it addresses as `$(REACT_NATIVE_PATH)/scripts/xcode/...`,
   * and it writes that over the whole project. REACT_NATIVE_PATH is reached
   * through PODS_ROOT, which only a pod target carries, so the extension gets
   * `/../../node_modules/...` and the build stops at "unable to spawn process".
   * Expected behaviour: the extension names react-native from its own SRCROOT.
   */

  describe('widget build settings', () => {
    it('resolves react-native without PODS_ROOT, which the extension never has', () => {
      const settings: Record<string, string> = {};

      applyWidgetBuildSettings(settings, '0.4.0', '29');

      expect(settings.REACT_NATIVE_PATH).toBe('"$(SRCROOT)/../node_modules/react-native"');
      expect(settings.REACT_NATIVE_PATH).not.toContain('PODS_ROOT');
    });

    vaultIt('carries the version and build number the extension is stamped with', () => {
      const settings: Record<string, string> = {};

      applyWidgetBuildSettings(settings, '0.4.0', '29');

      expect(settings.MARKETING_VERSION).toBe('"0.4.0"');
      expect(settings.CURRENT_PROJECT_VERSION).toBe('"29"');
    });
  });
});

describe('withIosWidgetNoEngine', () => {
  /**
   * Scenario: the widget extension does not open the engine. Its refresh control
   * opens the app, because the engine does not fit in the memory the platform
   * gives a widget extension. Nothing in `ios/` is tracked and the widget target
   * survives from the first prebuild onwards, so a target an earlier prebuild
   * linked to the engine keeps that link unless the prebuild takes it out.
   *
   * Expected behaviour: a freshly created target and one an earlier prebuild
   * linked both end with no phase building the library, no bridging header, no
   * link flag and no search path to the archive, and the push extension, which
   * does open the engine, is left as it was.
   */

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  /** The target's phases in order, as `isa:name`. */

  /** What an earlier prebuild left on the widget target, as the pod install saved it. */

  describe('the widget target', () => {
    it('is created with no engine link', () => {
      const proj = openFixture();

      configureWidgetProject(proj, options);

      expectNoEngine(proj);
    });

    it('loses the link an earlier prebuild gave it, and keeps everything else', () => {
      const proj = openFixture();
      configureWidgetProject(proj, options);
      linkAsAnEarlierPrebuildDid(proj);
      const phasesBefore = phaseOrder(proj).order.filter((name) => name !== PHASE);

      configureWidgetProject(proj, options);

      expectNoEngine(proj);
      expect(phaseOrder(proj).order).toEqual(phasesBefore);
      for (const settings of widgetSettings(proj)) {
        expect(settings.OTHER_LDFLAGS).toBe('"$(inherited) -ObjC"');
        expect(settings.LIBRARY_SEARCH_PATHS).toEqual([
          '"$(inherited)"',
          '"$(SDKROOT)/usr/lib/swift"',
        ]);
      }
    });

    vaultIt('stays unlinked however many prebuilds run', () => {
      const proj = openFixture();
      configureWidgetProject(proj, options);
      linkAsAnEarlierPrebuildDid(proj);

      configureWidgetProject(proj, options);
      configureWidgetProject(proj, options);

      expectNoEngine(proj);
    });
  });
});

describe('withIosWidgetSharedSource', () => {
  /**
   * Scenario: `RecordDeepLink.swift` is compiled by two targets, the app for its
   * App Shortcut and the widget extension for its Control. The plugin adds it to
   * the app first, then to the extension.
   *
   * Expected behaviour: both targets end up compiling it. `xcode`'s `addFile`
   * refuses a path the project already references, project-wide rather than per
   * target, so the second add is dropped and the extension fails to build with
   * "cannot find type 'RecordDeepLink' in scope". One file reference, one build
   * file per target, is what Xcode itself does for a shared source.
   */

  afterEach(() => {
    for (const dir of fixtureDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('a source file shared by two targets', () => {
    it('is compiled by the extension as well as the app', () => {
      const proj = openFixtureWithIosWidgetSharedSource();
      const app = targetUuid(proj, APP_TARGET);
      const widget = targetUuid(proj, WIDGET_TARGET);

      addMissingSourceFiles(proj, app, [SHARED], APP_TARGET);
      addMissingSourceFiles(proj, widget, [SHARED], WIDGET_TARGET);

      expect([...compiledSourceNames(proj, app)]).toContain(SHARED);
      expect([...compiledSourceNames(proj, widget)]).toContain(SHARED);
    });

    it('is compiled by the app when the extension took it first, whichever order runs', () => {
      const proj = openFixtureWithIosWidgetSharedSource();
      const app = targetUuid(proj, APP_TARGET);
      const widget = targetUuid(proj, WIDGET_TARGET);

      addMissingSourceFiles(proj, widget, [SHARED], WIDGET_TARGET);
      addMissingSourceFiles(proj, app, [SHARED], APP_TARGET);

      expect([...compiledSourceNames(proj, widget)]).toContain(SHARED);
      expect([...compiledSourceNames(proj, app)]).toContain(SHARED);
    });

    it('does not add a second build file when the same target is asked twice', () => {
      const proj = openFixtureWithIosWidgetSharedSource();
      const app = targetUuid(proj, APP_TARGET);

      addMissingSourceFiles(proj, app, [SHARED], APP_TARGET);
      addMissingSourceFiles(proj, app, [SHARED], APP_TARGET);

      const compiled = proj
        .pbxSourcesBuildPhaseObj(app)
        .files.filter((f: { comment?: string }) => String(f.comment).startsWith(SHARED));
      expect(compiled).toHaveLength(1);
    });
  });

  /**
   * Scenario: a clean prebuild, where the extension target does not exist yet and
   * is created from scratch.
   *
   * Expected behaviour: the new target compiles the shared source too. The app
   * target claims the only file reference before the extension is created, so
   * whatever adds the extension's sources has to fall back to a second build
   * file rather than trusting `addSourceFile`.
   */

  describe('a freshly created extension target', () => {
    it.each([false, true])(
      'resolves sources across prebuilds (app group has path: %s)',
      (hasPath) => {
        let proj = openFixtureWithIosWidgetSharedSource('app-only.pbxproj');
        if (hasPath) {
          const group = proj.findPBXGroupKey({ name: APP_TARGET });
          if (!group) throw new Error(`no group named ${APP_TARGET}`);
          proj.getPBXGroupByKey(group).path = APP_TARGET;
        }
        const options = {
          projectName: APP_TARGET,
          swiftFiles: ['VeloqWidget.swift', SHARED, 'RecordSportEntity.swift'],
          bundleId: 'com.veloq.app',
          version: '0.4.0',
          buildNumber: '29',
        };
        const nativeRoot = path.dirname(proj.filepath);
        for (const [dir, files] of [
          [
            APP_TARGET,
            [
              SHARED,
              'RecordSportEntity.swift',
              'StartRecordingIntent.swift',
              'VeloqAppShortcuts.swift',
            ],
          ],
          [WIDGET_TARGET, options.swiftFiles],
        ] as const) {
          fs.mkdirSync(path.join(nativeRoot, dir));
          for (const file of files) fs.writeFileSync(path.join(nativeRoot, dir, file), '// source');
        }

        for (let pass = 0; pass < 2; pass++) {
          configureWidgetProject(proj, options);
          fs.writeFileSync(proj.filepath, proj.writeSync());
          proj = xcode.project(proj.filepath).parseSync();
          const objects = proj.hash.project.objects;
          const app = targetUuid(proj, APP_TARGET);
          const widget = targetUuid(proj, WIDGET_TARGET);
          expect(
            proj.getFirstProject().firstProject.targets.map((t: { value: string }) => t.value)
          ).toEqual([app, widget]);
          const groups = Object.values(objects.PBXGroup).filter(
            (entry) => typeof entry === 'object'
          ) as { name?: string; path?: string; children?: { value: string }[] }[];
          const widgetGroups = groups.filter(
            (g) => String(g.name).replace(/"/g, '') === WIDGET_TARGET
          );
          expect(widgetGroups).toHaveLength(1);

          for (const [target, expected] of [
            [
              app,
              [
                SHARED,
                'RecordSportEntity.swift',
                'StartRecordingIntent.swift',
                'VeloqAppShortcuts.swift',
              ],
            ],
            [widget, options.swiftFiles],
          ] as const) {
            const phase = proj.pbxSourcesBuildPhaseObj(target);
            const paths = phase.files.map((entry: { value: string }) => {
              const build = objects.PBXBuildFile[entry.value];
              expect(build).toBeDefined();
              if (typeof build === 'string')
                throw new Error('Source points to a build-file comment');
              const reference = objects.PBXFileReference[build.fileRef];
              expect(reference).toBeDefined();
              if (typeof reference === 'string') throw new Error('Build file points to a comment');
              const group = groups.find((g) =>
                g.children?.some((child: { value: string }) => child.value === build.fileRef)
              ) as { path?: string };
              expect(group).toBeDefined();
              const file = path.join(
                nativeRoot,
                String(group.path || '').replace(/"/g, ''),
                String(reference.path).replace(/"/g, '')
              );
              expect(fs.existsSync(file)).toBe(true);
              return path.basename(file);
            });
            expect(paths.sort()).toEqual([...expected].sort());
          }
        }
      }
    );
  });
});
