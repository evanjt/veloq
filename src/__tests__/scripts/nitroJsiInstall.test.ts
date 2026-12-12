import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gitFreeEnv } from '../__shared__/gitFixture';

const {
  patchSource,
  unpatchSource,
  applyPatch,
  FILE,
  VERSION,
} = require('../../../scripts/patches/nitro-jsi-install');

const projectRoot = join(__dirname, '../../..');

const installed = readFileSync(
  join(projectRoot, 'node_modules/react-native-nitro-modules', FILE),
  'utf8'
);

const shipped: string = unpatchSource(installed);

const called = [
  ...readFileSync(
    join(
      projectRoot,
      'node_modules/react-native/ReactCommon/react/nativemodule/core/platform/ios/ReactCommon/RCTTurboModuleManager.mm'
    ),
    'utf8'
  ).matchAll(/@selector\((installJSIBindingsWithRuntime[\w:]*)\)/g),
].map((match) => match[1]);

const dirs: string[] = [];

function fixture(version: string = VERSION, source: string = shipped): string {
  const root = mkdtempSync(join(tmpdir(), 'nitro-jsi-install-'));
  dirs.push(root);
  const entry = join(root, 'node_modules/react-native-nitro-modules');
  mkdirSync(join(entry, FILE, '..'), { recursive: true });
  writeFileSync(join(entry, 'package.json'), JSON.stringify({ version }));
  writeFileSync(join(entry, FILE), source);
  return root;
}

const read = (root: string) =>
  readFileSync(join(root, 'node_modules/react-native-nitro-modules', FILE), 'utf8');

const nitro = require('../../../scripts/patches/nitro-jsi-install');

const GUARD = join(projectRoot, 'scripts/check-jsi-bindings-selector.mjs');

const MANAGER =
  'node_modules/react-native/ReactCommon/react/nativemodule/core/platform/ios/ReactCommon/RCTTurboModuleManager.mm';

const installedManager = readFileSync(join(projectRoot, MANAGER), 'utf8');

const shippedNitro: string = nitro.unpatchSource(
  readFileSync(join(projectRoot, 'node_modules/react-native-nitro-modules', nitro.FILE), 'utf8')
);

const OLD_ONLY = `@implementation FixtureBindings
- (void)installJSIBindingsWithRuntime:(facebook::jsi::Runtime &)runtime
{
  install(runtime);
}
@end
`;

const CURRENT = `@implementation FixtureBindings
- (void)
    installJSIBindingsWithRuntime:(facebook::jsi::Runtime &)runtime
                      callInvoker:(const std::shared_ptr<facebook::react::CallInvoker> &)callInvoker
{
  install(runtime, callInvoker);
}
@end
`;

const roots: string[] = [];

function write(root: string, file: string, source: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), source);
}

function checkout(manager: string | null, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'jsi-selector-'));
  roots.push(root);
  mkdirSync(join(root, 'node_modules'));
  if (manager !== null) write(root, MANAGER, manager);
  for (const [file, source] of Object.entries(files)) write(root, file, source);
  return root;
}

function guard(root: string) {
  return spawnSync(process.execPath, [GUARD, '--root', root], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
}

describe('nitroJsiInstall', () => {
  /**
   * Scenario: React Native 0.87 and later install a TurboModule's JSI bindings only through
   * `installJSIBindingsWithRuntime:callInvoker:`. The pinned nitro-modules implements the
   * one-argument selector alone, so on iOS nothing installs `NitroModulesProxy` and the app
   * aborts at launch with "installJSIBindingsWithRuntime: was not called".
   *
   * Expected behaviour: the install-time patch gives the nitro TurboModule the selector the
   * installed React Native calls, caching the invoker it is handed, applies once, changes
   * nothing on a second run, and refuses a package version or source it was not written
   * against. A whole `node_modules` linked to another checkout is not written through.
   */

  /** The TurboModule as the pinned package ships it, whether or not this install was patched. */

  /** The JSI-bindings selectors the installed React Native asks a TurboModule for. */

  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  vaultIt(
    'answers the selector the installed React Native calls, which the shipped source does not',
    () => {
      const patched = patchSource(shipped);

      expect(called).toEqual(['installJSIBindingsWithRuntime:callInvoker:']);
      expect(shipped).not.toMatch(
        /installJSIBindingsWithRuntime:\(jsi::Runtime&\)runtime callInvoker:/
      );
      expect(patched).toMatch(
        /- \(void\)installJSIBindingsWithRuntime:\(jsi::Runtime&\)runtime\s+callInvoker:\(const std::shared_ptr<react::CallInvoker>&\)callInvoker \{\n\s+_callInvoker = callInvoker;\n\s+\[self installNitroInRuntime:runtime\];/
      );
      expect(patched).toMatch(/- \(void\)installNitroInRuntime:\(jsi::Runtime&\)runtime \{/);
      expect(unpatchSource(patched)).toBe(shipped);
    }
  );

  it('patches the installed package once and a second install changes nothing', () => {
    const root = fixture();
    expect(() => applyPatch(root, true)).toThrow('JSI install patch is missing');

    applyPatch(root);
    const first = read(root);
    expect(first).toBe(patchSource(shipped));
    expect(() => applyPatch(root, true)).not.toThrow();

    applyPatch(root);
    expect(read(root)).toBe(first);
    expect(patchSource(first)).toBe(first);
  });

  it('refuses another package version and leaves the file as it was', () => {
    const root = fixture('0.36.5');
    expect(() => applyPatch(root)).toThrow(VERSION);
    expect(read(root)).toBe(shipped);
  });

  it('refuses a source whose hash differs, even with the anchor intact', () => {
    const drifted = shipped.replace('bool _didInstall;', 'bool  _didInstall;');
    const root = fixture(VERSION, drifted);
    expect(() => applyPatch(root)).toThrow('source changed');
    expect(() => applyPatch(root, true)).toThrow('source changed');
    expect(read(root)).toBe(drifted);
  });

  it('copies a package linked from another checkout rather than writing through the link', () => {
    const main = fixture();
    const tree = mkdtempSync(join(tmpdir(), 'nitro-jsi-tree-'));
    dirs.push(tree);
    mkdirSync(join(tree, 'node_modules'));
    symlinkSync(
      join(main, 'node_modules/react-native-nitro-modules'),
      join(tree, 'node_modules/react-native-nitro-modules')
    );

    applyPatch(tree);

    expect(lstatSync(join(tree, 'node_modules/react-native-nitro-modules')).isSymbolicLink()).toBe(
      false
    );
    expect(read(tree)).toBe(patchSource(shipped));
    expect(read(main)).toBe(shipped);
  });

  it('refuses to write through a whole node_modules linked to another checkout', () => {
    const main = fixture();
    const tree = mkdtempSync(join(tmpdir(), 'nitro-jsi-tree-'));
    dirs.push(tree);
    symlinkSync(join(main, 'node_modules'), join(tree, 'node_modules'));

    expect(() => applyPatch(tree)).toThrow('shared node_modules link');
    expect(read(main)).toBe(shipped);
  });
});

vaultDescribe('jsiBindingsSelectorGuard', () => {
  /**
   * Scenario: React Native 0.87 stopped calling the one-argument
   * `installJSIBindingsWithRuntime:` and asks a TurboModule only for
   * `installJSIBindingsWithRuntime:callInvoker:`. A native module that still implements the
   * old selector alone builds cleanly and never installs its bindings, and nitro-modules turns
   * that into an abort at every iOS launch.
   *
   * Expected behaviour: the guard reads the selectors the installed React Native calls, and
   * refuses any installed iOS module whose JSI-bindings method answers none of them, naming
   * the file and the selector it implements. It passes a module that answers the called one,
   * stays quiet with no React Native installed, and refuses a React Native whose caller names
   * no selector, rather than passing every module unchecked.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** A checkout with the given React Native caller and native sources, each path to its text. */

  it('refuses the shipped nitro module under the installed React Native, and passes it patched', () => {
    const pod = 'node_modules/react-native-nitro-modules/NitroModules.podspec';
    const source = `node_modules/react-native-nitro-modules/${nitro.FILE}`;

    const shipped = guard(checkout(installedManager, { [pod]: '', [source]: shippedNitro }));
    expect(shipped.status).toBe(1);
    expect(shipped.stderr).toContain('NativeNitroModules+NewArch.mm');
    expect(shipped.stderr).toContain('installJSIBindingsWithRuntime:');
    expect(shipped.stderr).toContain('installJSIBindingsWithRuntime:callInvoker:');

    const patched = nitro.patchSource(shippedNitro);
    const fixed = guard(checkout(installedManager, { [pod]: '', [source]: patched }));
    expect(fixed.stderr).toBe('');
    expect(fixed.status).toBe(0);
  });

  it('refuses a scoped package and a local module answering only the old selector', () => {
    const root = checkout(installedManager, {
      'node_modules/@fixture/bindings/ios/FixtureBindings.podspec': '',
      'node_modules/@fixture/bindings/ios/FixtureBindings.mm': OLD_ONLY,
      'modules/fixture-local/ios/LocalBindings.podspec': '',
      'modules/fixture-local/ios/LocalBindings.mm': OLD_ONLY,
    });

    const result = guard(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(join('@fixture', 'bindings', 'ios', 'FixtureBindings.mm'));
    expect(result.stderr).toContain(join('fixture-local', 'ios', 'LocalBindings.mm'));
  });

  it('passes a module answering the called selector beside the old one', () => {
    const both = CURRENT.replace('@end', OLD_ONLY.split('\n').slice(1, 5).join('\n') + '\n@end');
    const root = checkout(installedManager, {
      'node_modules/fixture-bindings/FixtureBindings.podspec': '',
      'node_modules/fixture-bindings/apple/FixtureBindings.mm': both,
      'node_modules/fixture-current/FixtureCurrent.podspec': '',
      'node_modules/fixture-current/apple/FixtureCurrent.mm': CURRENT,
    });

    const result = guard(root);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('reads a package with no podspec as no iOS module', () => {
    const root = checkout(installedManager, {
      'node_modules/fixture-docs/samples/FixtureBindings.mm': OLD_ONLY,
    });

    expect(guard(root).status).toBe(0);
  });

  it('stays quiet with no React Native installed', () => {
    const root = checkout(null, {
      'node_modules/fixture-bindings/FixtureBindings.podspec': '',
      'node_modules/fixture-bindings/ios/FixtureBindings.mm': OLD_ONLY,
    });

    expect(guard(root).status).toBe(0);
  });

  it('refuses a React Native whose caller names no JSI-bindings selector', () => {
    const root = checkout('// the module manager, rewritten upstream\n', {});
    write(root, 'node_modules/react-native/package.json', '{}');

    const result = guard(root);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('RCTTurboModuleManager.mm');
  });
});
