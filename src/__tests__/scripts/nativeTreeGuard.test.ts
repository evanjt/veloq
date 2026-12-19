import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const projectRoot = path.join(__dirname, '../../..');

const checkScript = path.join(projectRoot, 'scripts/check-native-tree.mjs');

const syncScript = path.join(projectRoot, 'scripts/sync-android-widgets.mjs');

const PKG = 'com.example.sample';

const dirs: string[] = [];

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication">
    <activity android:name=".MainActivity" android:exported="true"/>
  </application>
</manifest>
`;

function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-widget-sources-'));
  dirs.push(root);
  fs.mkdirSync(path.join(root, 'modules', 'veloqrs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'app'), { recursive: true });
  fs.mkdirSync(path.join(root, 'node_modules', 'react'), { recursive: true });
  fs.symlinkSync(path.join(root, 'modules', 'veloqrs'), path.join(root, 'node_modules', 'veloqrs'));

  write(
    path.join(root, 'widget/android/java/SampleProvider.kt'),
    `package __PKG__.widget\n\nconst val SAMPLE = "current"\n`
  );
  write(
    path.join(root, 'widget/android/res/xml/sample_info.xml'),
    `<info android:configure="__PKG__.widget.SampleConfigure"/>\n`
  );
  // The widget plugin writes the widget font family from the app's bundled files.
  for (const face of ['Regular', 'SemiBold', 'Bold']) {
    write(path.join(root, `assets/fonts/Manrope-${face}.ttf`), `sample ${face}\n`);
  }

  const main = path.join(root, 'android/app/src/main');
  write(path.join(root, 'android/app/build.gradle'), `android {\n    namespace '${PKG}'\n}\n`);
  write(path.join(main, 'AndroidManifest.xml'), MANIFEST);
  const built = path.join(main, 'java', ...PKG.split('.'), 'widget');
  write(
    path.join(built, 'SampleProvider.kt'),
    `package ${PKG}.widget\n\nconst val SAMPLE = "old"\n`
  );
  return { root, built, main };
}

function run(script: string, root: string) {
  return spawnSync(process.execPath, [script, '--root', root], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
}

const screens = require('../../../scripts/patches/screens-sheet-width');

const screensHide = require('../../../scripts/patches/screens-sheet-hide');

const screensScroll = require('../../../scripts/patches/screens-sheet-scroll');

const screensSlide = require('../../../scripts/patches/screens-sheet-slide');

const script = path.join(projectRoot, 'scripts/check-native-tree.mjs');

const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

function checkout(parent: string, name: string): string {
  const root = path.join(parent, name);
  fs.mkdirSync(path.join(root, 'modules', 'veloqrs'), { recursive: true });
  fs.mkdirSync(path.join(root, 'src', 'app'), { recursive: true });
  return root;
}

function install(root: string, packages: string[]): void {
  for (const name of packages) {
    fs.mkdirSync(path.join(root, 'node_modules', name), { recursive: true });
  }
  fs.symlinkSync(path.join(root, 'modules', 'veloqrs'), path.join(root, 'node_modules', 'veloqrs'));
}

function pair() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-native-tree-'));
  dirs.push(parent);
  const main = checkout(parent, 'main');
  install(main, ['react', 'react-native-reanimated', '@expo/cli']);
  const tree = checkout(parent, 'tree');
  return { main, tree };
}

function check(root: string) {
  return spawnSync(process.execPath, [script, '--root', root], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
}

describe('androidWidgetSources', () => {
  /**
   * Scenario: the Android widget sources are tracked under `widget/android/`
   * and reach the build tree only through a copy that fills in the package.
   * A widget change that lands without the copy leaves the build tree compiling
   * the previous widgets, and the APK installs and launches regardless.
   *
   * Expected behaviour: the native tree check refuses a build tree whose widget
   * sources, resources or manifest entries differ from the tracked ones, naming
   * what differs and the command that copies them. After that command the check
   * passes, a second run changes nothing, and a Kotlin file removed from the
   * tracked tree is removed from the build tree.
   */

  afterAll(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  /** A self-contained checkout with one tracked widget file and an Android tree built before it. */

  describe('the Android widget sources in the build tree', () => {
    it('refuses a build tree whose widget Kotlin differs from the tracked file', () => {
      const { root } = tree();

      const result = run(checkScript, root);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('SampleProvider.kt');
      expect(result.stderr).toContain('npm run sync:android-widgets');
    });

    it('passes after the copy, with the package filled in', () => {
      const { root, built } = tree();

      const synced = run(syncScript, root);
      const checked = run(checkScript, root);

      expect(synced.status).toBe(0);
      expect(checked.stderr).toBe('');
      expect(checked.status).toBe(0);
      expect(fs.readFileSync(path.join(built, 'SampleProvider.kt'), 'utf8')).toBe(
        `package ${PKG}.widget\n\nconst val SAMPLE = "current"\n`
      );
    });

    it('copies resources with the package filled in and registers the widget manifest entries', () => {
      const { root, main } = tree();

      run(syncScript, root);

      expect(fs.readFileSync(path.join(main, 'res/xml/sample_info.xml'), 'utf8')).toBe(
        `<info android:configure="${PKG}.widget.SampleConfigure"/>\n`
      );
      const manifest = fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8');
      expect(manifest).toContain('.widget.VeloqWidgetProvider');
      expect(manifest).toContain('.widget.InsightsWidgetConfigureActivity');
      expect(manifest).toContain('.MainActivity');
    });

    vaultIt('refuses a tree missing a widget file that is only tracked', () => {
      const { root } = tree();
      run(syncScript, root);
      write(path.join(root, 'widget/android/java/NewWidget.kt'), 'package __PKG__.widget\n');

      const result = run(checkScript, root);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('NewWidget.kt');
    });

    vaultIt('refuses a manifest that lacks a widget entry', () => {
      const { root, main } = tree();
      run(syncScript, root);
      write(path.join(main, 'AndroidManifest.xml'), MANIFEST);

      const result = run(checkScript, root);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('AndroidManifest.xml');
    });

    it('removes a Kotlin file that is no longer tracked, and a second copy changes nothing', () => {
      const { root, built } = tree();
      write(path.join(built, 'Removed.kt'), 'package gone\n');

      run(syncScript, root);
      const before = fs.statSync(path.join(built, 'SampleProvider.kt')).mtimeMs;
      const again = run(syncScript, root);

      expect(fs.existsSync(path.join(built, 'Removed.kt'))).toBe(false);
      expect(again.status).toBe(0);
      expect(fs.statSync(path.join(built, 'SampleProvider.kt')).mtimeMs).toBe(before);
    });

    vaultIt('skips the widget comparison when there is no Android tree to build', () => {
      const { root } = tree();
      fs.rmSync(path.join(root, 'android'), { recursive: true });

      const result = run(checkScript, root);

      expect(result.status).toBe(0);
    });

    vaultIt('is run by every recipe that builds the app, inside the build lock', () => {
      const scripts = (
        JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')) as {
          scripts: Record<string, string>;
        }
      ).scripts;
      expect(scripts['sync:android-widgets']).toContain('sync-android-widgets.mjs');
      for (const name of ['android:debug', 'test:android', 'test:android:unit']) {
        expect(scripts[name]).toContain('android-gradle.sh');
      }
      const gradle = fs.readFileSync(path.join(projectRoot, 'scripts/android-gradle.sh'), 'utf8');
      expect(gradle.match(/sync-android-widgets\.mjs/g)).toHaveLength(1);
      const runner = fs.readFileSync(path.join(projectRoot, 'scripts/run-android.sh'), 'utf8');
      expect(runner.match(/android-gradle\.sh/g)).toHaveLength(2);
    });
  });
});

describe('nativeTreeGuard', () => {
  /**
   * Scenario: a worktree made for gates links its `node_modules` into another
   * checkout, whole or one entry at a time. A native build there compiles that
   * checkout's engine module, writes into its packages' build directories, and
   * ships an app that launches and runs code the branch never had.
   *
   * Expected behaviour: every native build command refuses such a tree before
   * it starts, names what resolves outside the checkout and the setup command
   * that gives the tree an installation of its own, and lets a self-contained
   * tree through. It also refuses an installation whose screens sheet width patch
   * never ran, since that build draws every sheet across the full width of a tablet,
   * one whose sheet scroll patch never ran, since a card pushed into a sheet then
   * cannot scroll on Android, and one whose sheet slide patch never ran, since nothing then
   * follows the Android sheet between its stops.
   */

  afterAll(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  /** A checkout with its own engine module and router app root, and no install. */

  /** A real installation of `packages` under `root`, with `veloqrs` linked to its module. */

  /** Two checkouts side by side, the first fully installed. */

  describe('the native build tree check', () => {
    it('lets a tree with its own installation and module through', () => {
      const { main } = pair();

      const result = check(main);

      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
    });

    it('refuses a node_modules that is a link to another checkout', () => {
      const { main, tree } = pair();
      fs.symlinkSync(path.join(main, 'node_modules'), path.join(tree, 'node_modules'));

      const result = check(tree);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(fs.realpathSync(path.join(main, 'node_modules')));
      expect(result.stderr).toContain('npm run setup:native');
    });

    it('refuses a package linked into another checkout, where its native outputs are shared', () => {
      const { main, tree } = pair();
      install(tree, ['react', '@expo/cli']);
      fs.symlinkSync(
        path.join(main, 'node_modules', 'react-native-reanimated'),
        path.join(tree, 'node_modules', 'react-native-reanimated')
      );

      const result = check(tree);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('react-native-reanimated');
      expect(result.stderr).toContain('npm run setup:native');
    });

    it('refuses a scoped package linked into another checkout', () => {
      const { main, tree } = pair();
      install(tree, ['react', 'react-native-reanimated']);
      fs.mkdirSync(path.join(tree, 'node_modules', '@expo'));
      fs.symlinkSync(
        path.join(main, 'node_modules', '@expo', 'cli'),
        path.join(tree, 'node_modules', '@expo', 'cli')
      );

      const result = check(tree);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('@expo/cli');
    });

    it('refuses an engine module that resolves to another checkout', () => {
      const { main, tree } = pair();
      install(tree, ['react']);
      fs.rmSync(path.join(tree, 'node_modules', 'veloqrs'));
      fs.symlinkSync(
        path.join(main, 'modules', 'veloqrs'),
        path.join(tree, 'node_modules', 'veloqrs')
      );

      const result = check(tree);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('veloqrs');
      expect(result.stderr).toContain(fs.realpathSync(path.join(main, 'modules', 'veloqrs')));
    });

    it('refuses a source module linked to another checkout even when the installed engine agrees', () => {
      const { main, tree } = pair();
      install(tree, ['react']);
      fs.rmSync(path.join(tree, 'node_modules', 'veloqrs'));
      fs.rmSync(path.join(tree, 'modules', 'veloqrs'), { recursive: true });
      fs.symlinkSync(path.join(main, 'modules', 'veloqrs'), path.join(tree, 'modules', 'veloqrs'));
      fs.symlinkSync(
        path.join('..', 'modules', 'veloqrs'),
        path.join(tree, 'node_modules', 'veloqrs')
      );

      const result = check(tree);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('veloqrs');
      expect(result.stderr).toContain(fs.realpathSync(path.join(main, 'modules', 'veloqrs')));
      expect(result.stderr).toContain('npm run setup:native');
    });

    it('refuses an engine module that is a copy rather than this checkout’s own', () => {
      const { tree } = pair();
      install(tree, ['react']);
      fs.rmSync(path.join(tree, 'node_modules', 'veloqrs'));
      fs.mkdirSync(path.join(tree, 'node_modules', 'veloqrs'));

      const result = check(tree);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('veloqrs');
    });

    it('refuses a tree with no installation at all', () => {
      const { tree } = pair();

      const result = check(tree);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('npm run setup:native');
    });

    it('refuses a router app root that resolves to another checkout', () => {
      const { main, tree } = pair();
      install(tree, ['react']);
      fs.rmSync(path.join(tree, 'src', 'app'), { recursive: true });
      fs.symlinkSync(path.join(main, 'src', 'app'), path.join(tree, 'src', 'app'));

      const result = check(tree);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(path.join('src', 'app'));
    });

    /**
     * The installed screens package's patched files copied into `root`, each patched or as it
     * ships: the sheet width patch per `patched`, the sheet hide patch per `hidePatched`, the
     * sheet scroll patch per `scrollPatched`, the sheet slide patch per `slidePatched`.
     */
    function installScreens(
      root: string,
      patched: boolean,
      hidePatched: boolean = patched,
      scrollPatched: boolean = patched,
      slidePatched: boolean = patched
    ): void {
      const from = path.join(projectRoot, 'node_modules', 'react-native-screens');
      const to = path.join(root, 'node_modules', 'react-native-screens');
      fs.mkdirSync(path.dirname(path.join(to, 'package.json')), { recursive: true });
      const manifest = JSON.parse(fs.readFileSync(path.join(from, 'package.json'), 'utf8'));
      fs.writeFileSync(
        path.join(to, 'package.json'),
        JSON.stringify({ ...manifest, version: screens.VERSION })
      );
      for (const [patch, on] of [
        [screens, patched],
        [screensHide, hidePatched],
      ] as const) {
        fs.mkdirSync(path.dirname(path.join(to, patch.FILE)), { recursive: true });
        const shipped = patch.unpatchSource(fs.readFileSync(path.join(from, patch.FILE), 'utf8'));
        fs.writeFileSync(path.join(to, patch.FILE), on ? patch.patchSource(shipped) : shipped);
      }
      fs.mkdirSync(path.dirname(path.join(to, screensScroll.FILE)), { recursive: true });
      const layout = screensScroll.unpatchSource(
        fs.readFileSync(path.join(from, screensScroll.FILE), 'utf8')
      );
      fs.writeFileSync(path.join(to, screensScroll.FILE), layout);
      if (scrollPatched) screensScroll.applyPatch(root);
      for (const edits of screensSlide.FILES as {
        file: string;
        unpatchSource(source: string): string;
      }[]) {
        fs.mkdirSync(path.dirname(path.join(to, edits.file)), { recursive: true });
        const shipped = edits.unpatchSource(fs.readFileSync(path.join(from, edits.file), 'utf8'));
        fs.writeFileSync(path.join(to, edits.file), shipped);
      }
      if (slidePatched) screensSlide.applyPatch(root);
    }

    vaultIt('lets an installation carrying the screens sheet width patch through', () => {
      const { main } = pair();
      installScreens(main, true);

      const result = check(main);

      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
    });

    vaultIt('refuses an installation whose screens sheet width patch never ran', () => {
      const { main } = pair();
      installScreens(main, false);

      const result = check(main);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('react-native-screens');
      expect(result.stderr).toContain('node scripts/patches/screens-sheet-width.js');
    });

    vaultIt('refuses an installation whose screens sheet hide patch never ran', () => {
      const { main } = pair();
      installScreens(main, true, false);

      const result = check(main);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('sheet hide patch');
      expect(result.stderr).toContain('node scripts/patches/screens-sheet-hide.js');
    });

    it('refuses an installation whose screens sheet scroll patch never ran', () => {
      const { main } = pair();
      installScreens(main, true, true, false);

      const result = check(main);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('sheet scroll patch');
      expect(result.stderr).toContain('node scripts/patches/screens-sheet-scroll.js');
    });

    vaultIt('refuses an installation whose screens sheet slide patch never ran', () => {
      const { main } = pair();
      installScreens(main, true, true, true, false);

      const result = check(main);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('sheet slide patch');
      expect(result.stderr).toContain('node scripts/patches/screens-sheet-slide.js');
    });

    it('refuses an installation lacking a patch the registry lists, naming its consequence', () => {
      const { main } = pair();
      write(path.join(main, 'node_modules', 'fixture-widget', 'marker.txt'), 'shipped\n');
      const registry = path.join(path.dirname(main), 'fixture-registry.js');
      write(
        registry,
        `const fs = require('node:fs');
const path = require('node:path');
module.exports = [{
  id: 'fixture-widget',
  script: 'fixture-widget.js',
  package: 'fixture-widget',
  consequence: 'A build here would draw every fixture widget upside down.',
  checked: true,
  linkedTree: false,
  applyPatch(root) {
    const file = path.join(root, 'node_modules', 'fixture-widget', 'marker.txt');
    if (fs.readFileSync(file, 'utf8') !== 'patched\\n') throw new Error('Fixture marker is missing');
  },
}];
`
      );

      const result = spawnSync(
        process.execPath,
        [script, '--root', main, '--installation', '--patch-registry', registry],
        { encoding: 'utf8', env: gitFreeEnv() }
      );

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('fixture-widget');
      expect(result.stderr).toContain('Fixture marker is missing');
      expect(result.stderr).toContain('A build here would draw every fixture widget upside down.');
      expect(result.stderr).toContain('node scripts/patches/fixture-widget.js');
    });

    vaultIt(
      'refuses an installation whose screens sheet width patch never ran before the build lock',
      () => {
        const { main } = pair();
        installScreens(main, false);

        const result = spawnSync(process.execPath, [script, '--root', main, '--installation'], {
          encoding: 'utf8',
          env: gitFreeEnv(),
        });

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('react-native-screens');
      }
    );

    vaultIt('runs before every command that builds the app natively', () => {
      const builds = /run-android\.sh|run-ios\.sh|with-android-build-lock|expo run:|clean:rust/;
      for (const name of [
        'android',
        'android:standalone',
        'android:prod',
        'android:debug',
        'test:android',
        'ios',
        'ios:standalone',
        'ios:prod',
      ]) {
        const script = packageJson.scripts[name];
        const check = script.search(/node scripts\/check-native-tree\.mjs( --installation)? && /);

        expect(check).toBeGreaterThanOrEqual(0);
        expect(check).toBeLessThan(script.search(builds));
      }
    });
  });

  describe('the engine submodule pin check', () => {
    const git = (cwd: string, ...args: string[]) =>
      runGit(['-c', 'protocol.file.allow=always', ...args], cwd);

    /** A superproject pinning a submodule at its second commit, with the submodule checked out at `at`. */
    function pinned(at: 'pin' | 'first') {
      const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-pin-'));
      dirs.push(parent);
      const upstream = path.join(parent, 'upstream');
      fs.mkdirSync(upstream);
      git(upstream, 'init', '-q');
      fs.writeFileSync(path.join(upstream, 'a'), '1');
      git(upstream, 'add', 'a');
      git(upstream, 'commit', '-qm', 'one');
      const first = git(upstream, 'rev-parse', 'HEAD').trim();
      fs.writeFileSync(path.join(upstream, 'a'), '2');
      git(upstream, 'commit', '-qam', 'two');
      const root = checkout(parent, 'super');
      git(root, 'init', '-q');
      git(root, 'submodule', 'add', '-q', upstream, 'modules/veloqrs/rust/tracematch');
      git(root, 'commit', '-qm', 'pin');
      if (at === 'first')
        git(path.join(root, 'modules/veloqrs/rust/tracematch'), 'checkout', '-q', first);
      install(root, ['react']);
      return root;
    }

    it('lets a submodule checked out at the pin through', () => {
      expect(check(pinned('pin')).status).toBe(0);
    });

    it('refuses a submodule checked out behind the pin and names both commits', () => {
      const root = pinned('first');
      const result = check(root);
      const pin = git(root, 'ls-tree', 'HEAD', 'modules/veloqrs/rust/tracematch').split(/\s+/)[2];

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(pin);
      expect(result.stderr).toContain('submodule update');
    });

    it('passes a tree whose submodule was never initialised', () => {
      const root = pinned('pin');
      fs.rmSync(path.join(root, 'modules/veloqrs/rust/tracematch'), { recursive: true });
      fs.mkdirSync(path.join(root, 'modules/veloqrs/rust/tracematch'));

      expect(check(root).status).toBe(0);
    });
  });
});

describe('the screens sheet slide patch', () => {
  /**
   * Scenario: Material's Android sheet behaviour reports its position along the slide to every
   * callback as it moves, and react-native-screens drops it: both of its callbacks leave `onSlide`
   * empty and the screen emits only the settled detent. Anything that should follow the finger
   * between two stops has nothing to read until the sheet settles.
   *
   * Expected behaviour: the install-time patch gives the Android screen a sheet slide event carrying
   * the offset, registers it with the view manager and with the Fabric spec under one name, applies
   * once, changes nothing on a second run, and refuses a package version or source it was not
   * written against.
   */
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = fs;
  const { dirname, join } = path;
  const { tmpdir } = os;

  type Edits = {
    file: string;
    patchSource(source: string): string;
    unpatchSource(source: string): string;
  };

  const { applyPatch, FILES, EXTRA_FILES, VERSION } =
    require('../../../scripts/patches/screens-sheet-slide') as {
      applyPatch(root: string, check?: boolean): void;
      FILES: Edits[];
      EXTRA_FILES: { file: string; source: string }[];
      VERSION: string;
    };

  const packageRoot = (root: string) => join(root, 'node_modules/react-native-screens');

  /** Each edited file as the pinned package ships it, whether or not this install was patched. */
  const shipped = new Map(
    FILES.map((edits) => [
      edits.file,
      edits.unpatchSource(readFileSync(join(packageRoot(projectRoot), edits.file), 'utf8')),
    ])
  );

  /** The patch's edits to the one file whose path `name` matches. */
  const editsOf = (name: RegExp): Edits => FILES.find((edits) => name.test(edits.file))!;
  const patchedOf = (edits: Edits): string => edits.patchSource(shipped.get(edits.file)!);
  const patched = (name: RegExp): string => patchedOf(editsOf(name));
  const extra = (name: RegExp): string =>
    EXTRA_FILES.find((added) => name.test(added.file))!.source;

  function fixture(version: string = VERSION, sources: Map<string, string> = shipped): string {
    const root = mkdtempSync(join(tmpdir(), 'screens-sheet-slide-'));
    const entry = packageRoot(root);
    mkdirSync(entry, { recursive: true });
    writeFileSync(join(entry, 'package.json'), JSON.stringify({ version }));
    for (const [file, source] of sources) {
      mkdirSync(dirname(join(entry, file)), { recursive: true });
      writeFileSync(join(entry, file), source);
    }
    return root;
  }

  const read = (root: string, file: string) => readFileSync(join(packageRoot(root), file), 'utf8');

  vaultIt('reports the sheet’s slide offset from the screen as one event the spec declares', () => {
    const screen = patched(/\/Screen\.kt$/);
    const manager = patched(/\/ScreenViewManager\.kt$/);
    const spec = patched(/\/fabric\/ScreenNativeComponent\.ts$/);
    const event = extra(/\/SheetSlideEvent\.kt$/);
    const observer = extra(/\/SheetSlideObserver\.kt$/);

    expect(screen).toMatch(/sheetBehavior\?\.addBottomSheetCallback\(sheetSlideObserver\)/);
    expect(observer).toMatch(/override fun onSlide\([^)]*slideOffset: Float[^)]*\)/);
    expect(observer).toMatch(/SheetSlideEvent\([^)]*slideOffset/);
    expect(event).toMatch(/const val EVENT_NAME = "topSheetSlide"/);
    expect(event).toMatch(/putDouble\("offset", offset\.toDouble\(\)\)/);
    expect(manager).toMatch(
      /SheetSlideEvent\.EVENT_NAME to hashMapOf\("registrationName" to "onSheetSlide"\)/
    );
    expect(spec).toMatch(/onSheetSlide\?:\s*\|?\s*CT\.DirectEventHandler<SheetSlideEvent>/);
    expect(spec).toMatch(/type SheetSlideEvent = Readonly<\{\s*offset: CT\.Float;\s*\}>/);
    for (const edits of FILES) {
      const source = shipped.get(edits.file)!;
      expect(edits.unpatchSource(edits.patchSource(source))).toBe(source);
    }
  });

  vaultIt('patches the installed package once and a second install changes nothing', () => {
    const root = fixture();
    try {
      expect(() => applyPatch(root, true)).toThrow('sheet slide patch is missing');

      applyPatch(root);
      const first = FILES.map((edits) => read(root, edits.file));
      FILES.forEach((edits, at) => expect(first[at]).toBe(patchedOf(edits)));
      for (const added of EXTRA_FILES) expect(read(root, added.file)).toBe(added.source);
      expect(() => applyPatch(root, true)).not.toThrow();

      applyPatch(root);
      FILES.forEach((edits, at) => expect(read(root, edits.file)).toBe(first[at]));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  vaultIt('refuses an install with one of its files left as the package ships it', () => {
    const root = fixture();
    try {
      applyPatch(root);
      const spec = editsOf(/\/fabric\/ScreenNativeComponent\.ts$/);
      writeFileSync(join(packageRoot(root), spec.file), shipped.get(spec.file)!);

      expect(() => applyPatch(root, true)).toThrow('sheet slide patch is missing');
      applyPatch(root);
      expect(read(root, spec.file)).toBe(patchedOf(spec));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  vaultIt('refuses another package version and leaves the files as they were', () => {
    const root = fixture('4.29.0');
    try {
      expect(() => applyPatch(root)).toThrow(VERSION);
      for (const edits of FILES) expect(read(root, edits.file)).toBe(shipped.get(edits.file));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  vaultIt('refuses a source whose hash differs and writes none of the files', () => {
    const manager = editsOf(/\/ScreenViewManager\.kt$/);
    const drifted = new Map(shipped);
    drifted.set(manager.file, `${shipped.get(manager.file)}\n`);
    const root = fixture(VERSION, drifted);
    try {
      expect(() => applyPatch(root)).toThrow('source changed');
      expect(() => applyPatch(root, true)).toThrow('source changed');
      for (const edits of FILES) expect(read(root, edits.file)).toBe(drifted.get(edits.file));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
