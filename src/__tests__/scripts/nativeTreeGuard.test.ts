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

const sharing = require('../../../scripts/patches/expo-sharing');

const script = path.join(projectRoot, 'scripts/check-native-tree.mjs');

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

    it('refuses an installation whose screens sheet scroll patch never ran', () => {
      const { main } = pair();
      installScreens(main, true, true, false);

      const result = check(main);

      expect(result.status).toBe(1);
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
    });

    it('passes a tree whose submodule was never initialised', () => {
      const root = pinned('pin');
      fs.rmSync(path.join(root, 'modules/veloqrs/rust/tracematch'), { recursive: true });
      fs.mkdirSync(path.join(root, 'modules/veloqrs/rust/tracematch'));

      expect(check(root).status).toBe(0);
    });
  });
});

describe('the expo-sharing patch', () => {
  /**
   * Scenario: expo-sharing opens the share sheet and, before anyone is picked, hands every app
   * that answers the chooser a read grant on the shared file. The grant lasts until the phone
   * restarts, so an app the athlete never chose can read a recovery key file or an export later.
   *
   * Expected behaviour: the patch removes that grant from `SharingModule.kt`, keeps the read flag
   * on the send intent so the picked app still reads the file, and a second pass changes nothing.
   * The check refuses an installation whose module is still unpatched.
   */

  const PARSER =
    'android/src/main/java/expo/modules/sharing/dataParsers/ResolvingShareIntentDataParser.kt';
  const MODULE = 'android/src/main/java/expo/modules/sharing/SharingModule.kt';
  const installed = path.join(projectRoot, 'node_modules', 'expo-sharing');

  const roots: string[] = [];

  afterAll(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  function fresh(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-sharing-'));
    roots.push(root);
    return root;
  }

  const read = (root: string, file: string) =>
    fs.readFileSync(path.join(root, 'node_modules', 'expo-sharing', file), 'utf8');

  function moduleEdits() {
    const entry = sharing.FILES.find((f: { file: string }) => f.file === MODULE);
    if (!entry) throw new Error(`the sharing patch has no edits for ${MODULE}`);
    return entry as { patchSource(source: string): string; unpatchSource(source: string): string };
  }

  /** The module as the package ships it, whether the installed copy is patched or not. */
  function shippedModule(): string {
    const edits = moduleEdits();
    return edits.unpatchSource(
      edits.patchSource(fs.readFileSync(path.join(installed, MODULE), 'utf8'))
    );
  }

  /** An installation at the patched parser, and the module as it ships or patched. */
  function installSharing(root: string, moduleIsPatched: boolean): void {
    write(
      path.join(root, 'node_modules', 'expo-sharing', 'package.json'),
      JSON.stringify({ version: sharing.VERSION })
    );
    const parser = sharing.unpatchSource(fs.readFileSync(path.join(installed, PARSER), 'utf8'));
    write(path.join(root, 'node_modules', 'expo-sharing', PARSER), sharing.patchSource(parser));
    const shipped = shippedModule();
    write(
      path.join(root, 'node_modules', 'expo-sharing', MODULE),
      moduleIsPatched ? moduleEdits().patchSource(shipped) : shipped
    );
  }

  it('removes the grant loop and the chooser query from the module, keeping the read flag on the send intent', () => {
    const shipped = shippedModule();

    const patched = moduleEdits().patchSource(shipped);

    expect(patched).not.toContain('grantUriPermission');
    expect(patched).not.toContain('queryIntentActivities');
    expect(patched).not.toContain('PackageManager');
    expect(patched).toContain('addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)');
    expect(patched).toContain('pendingPromise = promise');
    expect(moduleEdits().patchSource(patched)).toBe(patched);
  });

  it('refuses an installation whose sharing module still grants read ahead of the pick', () => {
    const root = fresh();
    installSharing(root, false);

    expect(() => sharing.applyPatch(root, true)).toThrow(/Sharing patch is missing/);
  });

  it('patches the installed module, and a second pass changes nothing', () => {
    const root = fresh();
    installSharing(root, false);

    sharing.applyPatch(root);
    const once = read(root, MODULE);
    sharing.applyPatch(root);

    expect(once).not.toContain('grantUriPermission');
    expect(() => sharing.applyPatch(root, true)).not.toThrow();
    expect(read(root, MODULE)).toBe(once);
  });
});
