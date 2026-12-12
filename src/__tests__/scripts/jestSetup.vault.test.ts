import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-jest-mock-partial.mjs');

function runGuard(root?: string): { status: number; output: string } {
  try {
    const output = execFileSync('node', root ? [SCRIPT, '--root', root] : [SCRIPT], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitFreeEnv(),
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const roots: string[] = [];

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'jest-mock-partial-'));
  roots.push(root);
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  return root;
}

const VARIANT_HARNESS = [
  'export function variants(key: string, factories: (() => unknown)[]) {',
  '  return factories[0]();',
  '}',
].join('\n');

const SCRIPTTestTempDirsGuard = join(__dirname, '../../../scripts/lint-test-temp-dirs.mjs');

const SHELL_TEMP_TOOL = ['mk', 'temp'].join('');

const SETUP = `const t = require("./jest.tempDirs").installTempDirTracker(require("node:fs"));
afterAll(() => {
  t.removeAll();
});
`;

function runGuardTestTempDirsGuard(files: Record<string, string>): {
  status: number;
  output: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'temp-dirs-guard-'));
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  try {
    const output = execFileSync('node', [SCRIPTTestTempDirsGuard, '--root', root], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitFreeEnv(),
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const SCRIPTS = join(__dirname, '../../../scripts');

interface Case {
  guard: string;
  /** Tracked files that make the fixture a complete clean tree. */
  tree: Record<string, string>;
  /** The one file the violation lands in. */
  target: string;
  clean: string;
  violation: string;
  args?: string[];
  baseline?: boolean;
  /** The empty baseline, where the guard's is not an empty object. */
  emptyBaseline?: string;
}

const BARE_SPAWN = ['std::thread::sp', 'awn(|| {})'].join('');

const JEST_SETUP = "require('./jest.tempDirs');\nafterAll(() => {\n  tracker.removeAll();\n});\n";

const PEER_PACKAGE = {
  name: 'peer-fixture',
  version: '1.0.0',
  dependencies: { 'example-host': '1.0.0', 'example-peer': '1.0.0' },
};

function peerLock(range: string): string {
  return JSON.stringify({
    name: 'peer-fixture',
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': PEER_PACKAGE,
      'node_modules/example-host': {
        version: '1.0.0',
        peerDependencies: { 'example-peer': range },
      },
      'node_modules/example-peer': { version: '1.0.0' },
    },
  });
}

const CASES: Record<string, Case> = {
  'lint-rgba-literals': {
    guard: 'lint-rgba-literals.mjs',
    tree: {},
    target: 'src/a.ts',
    clean: 'export const a = 1;\n',
    violation: "export const a = 'rgba(0,0,0,0.5)';\n",
    baseline: true,
  },
  'lint-hand-rolled-buttons': {
    guard: 'lint-hand-rolled-buttons.mjs',
    tree: {},
    target: 'src/a.tsx',
    clean: 'export const a = 1;\n',
    violation: 'export const a = <Pressable onPress={f} />;\n',
    baseline: true,
  },
  'lint-heading-tokens': {
    guard: 'lint-heading-tokens.mjs',
    tree: {},
    target: 'src/a.tsx',
    clean: 'export const a = 1;\n',
    violation: 'export const a = { ...typography.cardTitle };\n',
    baseline: true,
  },
  'lint-icon-sizes': {
    guard: 'lint-icon-sizes.mjs',
    tree: {},
    target: 'src/a.tsx',
    clean: 'export const a = 1;\n',
    violation: 'export const a = <MaterialCommunityIcons name="x" size={14} />;\n',
    baseline: true,
  },
  'lint-row-chevrons': {
    guard: 'lint-row-chevrons.mjs',
    tree: {},
    target: 'src/app/a.tsx',
    clean: 'export const a = 1;\n',
    violation: 'export const a = <Icon name="chevron-right" />;\n',
    baseline: true,
  },
  'lint-single-line-text': {
    guard: 'lint-single-line-text.mjs',
    tree: {},
    target: 'src/app/a.tsx',
    clean: 'export const a = 1;\n',
    violation: 'export const a = <Text numberOfLines={1}>x</Text>;\n',
    baseline: true,
  },
  'lint-modal-sheets': {
    guard: 'lint-modal-sheets.mjs',
    tree: {},
    target: 'src/a.tsx',
    clean: 'export const a = 1;\n',
    violation: 'export const a = <Modal visible />;\n',
    baseline: true,
  },
  'lint-react-native-text': {
    guard: 'lint-react-native-text.mjs',
    tree: {},
    target: 'src/a.tsx',
    clean: 'export const a = 1;\n',
    violation: "import { Text } from 'react-native';\n",
    baseline: true,
    emptyBaseline: '[]\n',
  },
  'lint-reduce-motion': {
    guard: 'lint-reduce-motion.mjs',
    tree: {},
    target: 'src/a.tsx',
    clean: 'export const a = 1;\n',
    violation: 'LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);\n',
  },
  'lint-button-row-siblings': {
    guard: 'lint-button-row-siblings.mjs',
    tree: {},
    target: 'src/a.tsx',
    clean: 'export const a = 1;\n',
    violation:
      'const a = <Button label="x" style={styles.cell} />;\nconst styles = { cell: { flex: 1 } };\n',
    baseline: true,
  },
  'lint-empty-state-styles': {
    guard: 'lint-empty-state-styles.mjs',
    tree: {},
    target: 'src/a.tsx',
    clean: 'export const a = 1;\n',
    violation: 'const styles = StyleSheet.create({\n  emptyText: {},\n});\n',
    baseline: true,
  },
  'lint-engine-write-lock': {
    guard: 'lint-engine-write-lock.mjs',
    tree: {},
    target: 'modules/veloqrs/rust/veloqrs/src/a.rs',
    clean: 'fn a() {}\n',
    violation: 'fn a() { with_engine(|e| e.go()); }\n',
    baseline: true,
  },
  'lint-feature-imports': {
    guard: 'lint-feature-imports.mjs',
    tree: { 'src/features/b/deep/y.ts': 'export const y = 1;\n' },
    target: 'src/features/a/x.ts',
    clean: 'export const x = 1;\n',
    violation: "import { y } from '@/features/b/deep/y';\nexport const x = y;\n",
    baseline: true,
  },
  'lint-detect-recv': {
    guard: 'lint-detect-recv.mjs',
    tree: {},
    target: 'modules/veloqrs/rust/veloqrs/src/a.rs',
    clean: 'fn a() {}\n',
    violation: 'fn a() { let r = rx.recv().unwrap_or_default(); }\n',
  },
  'lint-bare-thread-spawn': {
    guard: 'lint-bare-thread-spawn.mjs',
    tree: {},
    target: 'modules/veloqrs/rust/veloqrs/src/a.rs',
    clean: `fn a() { crate::threads::spawn_named("veloq-a", || {}); }\n#[cfg(test)]\nmod tests {\n    fn t() { ${BARE_SPAWN}; }\n}\n`,
    violation: `fn a() { ${BARE_SPAWN}; }\n`,
  },
  'lint-point-shapes': {
    guard: 'lint-point-shapes.mjs',
    tree: {},
    target: 'src/features/a/Card.tsx',
    clean: "import type { LatLng } from '@/shared/geo/polyline';\n",
    violation: 'interface LatLng {\n  latitude: number;\n  longitude: number;\n}\n',
  },
  'lint-one-observer-vtable': {
    guard: 'lint-one-observer-vtable.mjs',
    tree: {},
    target: 'ios/Engine.swift',
    clean: 'let a = 1\n',
    violation: 'init_callback_vtable_engineobserver()\n',
  },
  'lint-verdict-palette': {
    guard: 'lint-verdict-palette.mjs',
    tree: {},
    target: 'src/a.ts',
    clean: 'export const a = 1;\n',
    violation: 'export const a = insightIcon.positive;\n',
  },
  'lint-window-dimensions': {
    guard: 'lint-window-dimensions.mjs',
    tree: {},
    target: 'src/a.ts',
    clean: 'export const a = 1;\n',
    violation: "export const a = Dimensions.get('window');\n",
  },
  'lint-chart-window-width': {
    guard: 'lint-chart-window-width.mjs',
    tree: {},
    target: 'src/features/x/components/LapChart.tsx',
    clean: 'export const a = 1;\n',
    violation:
      'export function LapChart() {\n  const { width } = useWindowDimensions();\n  return width;\n}\n',
  },
  'lint-test-temp-dirs': {
    guard: 'lint-test-temp-dirs.mjs',
    tree: { 'config/jest.setup.js': JEST_SETUP },
    target: 'src/a.test.ts',
    clean: 'it("a", () => {});\n',
    violation: `const dir = run("${'mk'}temp -d");\n`,
  },
  'lint-ffi-bigint': {
    guard: 'lint-ffi-bigint.mjs',
    tree: {},
    target: 'modules/veloqrs/src/generated/veloqrs.ts',
    clean: 'export type Record = {\n  count: number;\n};\n',
    violation: 'export type Record = {\n  count: /*i64*/ bigint;\n};\n',
  },
  'lint-setting-keys': {
    guard: 'lint-setting-keys.mjs',
    tree: {
      'src/shared/storage/migrateSettingsToSqlite.ts':
        "export const PREFERENCE_KEYS = ['known'];\n",
    },
    target: 'src/a.ts',
    clean: 'export const a = 1;\n',
    violation:
      "declare function setSetting(key: string, value: string): void;\nsetSetting('unlisted', 'x');\n",
  },
  'lint-rust-test-serial': {
    guard: 'lint-rust-test-serial.mjs',
    tree: {},
    target: 'modules/veloqrs/rust/veloqrs/src/a.rs',
    clean: '#[test]\nfn a() { let _s = serial_global_state(); engine_install(); }\n',
    violation: '#[test]\nfn a() { engine_install(); }\n',
  },
  'lint-rust-manifests': {
    guard: 'lint-rust-manifests.mjs',
    tree: {
      'modules/veloqrs/rust/Cargo.toml':
        '[workspace]\nmembers = ["veloqrs"]\n\n[profile.release]\nlto = true\ncodegen-units = 1\n',
      'modules/veloqrs/rust/veloqrs/Cargo.toml':
        '[package]\nname = "veloqrs"\nautotests = false\n\n[[test]]\nname = "a"\npath = "tests/a.rs"\n',
    },
    target: 'modules/veloqrs/rust/veloqrs/tests/a.rs',
    clean: '#[test]\nfn t() {}\n',
    violation: '#![cfg(feature = "synthetic")]\n\n#[test]\nfn t() {}\n',
  },
  'lint-generated-typechecked': {
    guard: 'lint-generated-typechecked.mjs',
    tree: {},
    target: 'modules/veloqrs/src/generated/veloqrs.ts',
    clean: 'export const a = 1;\n',
    violation: '// @ts-nocheck\nexport const a = 1;\n',
  },
  'check-peer-ranges': {
    guard: 'check-peer-ranges.mjs',
    tree: { 'package.json': JSON.stringify(PEER_PACKAGE), 'allow.json': '[]' },
    target: 'package-lock.json',
    clean: peerLock('^1'),
    violation: peerLock('>= 2.0.0'),
    args: ['--allow', 'allow.json'],
  },
  'check-matchfile-targets': {
    guard: 'check-matchfile-targets.mjs',
    tree: {
      'app.json': JSON.stringify({
        expo: {
          ios: { bundleIdentifier: 'com.example.app' },
          plugins: ['./plugin/add-example'],
        },
      }),
      'plugin/add-example.js':
        "module.exports = {\n  targetBundleId: (id) => `${id}.ExampleTarget`,\n  add: (proj) => proj.addTarget('ExampleTarget', 'app_extension', 'ExampleTarget', 'x'),\n};\n",
    },
    target: 'config/fastlane/Matchfile',
    clean: 'app_identifier(["com.example.app", "com.example.app.ExampleTarget"])\n',
    violation: 'app_identifier(["com.example.app"])\n',
  },
  'check-connect-export-labels': {
    guard: 'check-connect-export-labels.mjs',
    tree: { 'web/connect/page.tsx': 'export const page = 1;\n' },
    target: 'src/i18n/locales/en-GB.json',
    clean: JSON.stringify({
      connectPage: {
        export: {
          gpxTrack: 'GPX track',
          fitActivity: 'FIT activity',
          fitCourse: 'FIT course',
          bulkGpx: 'GPX files',
          bulkGpxCount: '{{count}} GPX files',
          bulkFit: 'FIT files',
          bulkFitCount: '{{count}} FIT files',
        },
      },
    }),
    violation: JSON.stringify({
      connectPage: {
        export: {
          gpxTrack: 'GPX track',
          fitActivity: 'FIT activity',
          fitCourse: 'FIT course',
          bulkGpx: 'GPX files',
          bulkGpxCount: '{{count}} GPX files',
          bulkFitCount: '{{count}} FIT files',
        },
      },
    }),
  },
  'lint-bash-empty-arrays': {
    guard: 'lint-bash-empty-arrays.mjs',
    tree: {},
    target: '.maestro/run.sh',
    clean: 'set -u\necho ok\n',
    violation: 'set -u\necho "${items[@]}"\n',
  },
  'lint-source-rules connect-page-titles': {
    guard: 'lint-source-rules.mjs',
    args: ['--rule', 'connect-page-titles'],
    tree: {},
    target: 'web/connect/pages/Page.tsx',
    clean: "export function Page() {\n  return <h3>{t('connectPage.screens.insights')}</h3>;\n}\n",
    violation:
      "export function Page() {\n  return <h2>{t('connectPage.screens.insights')}</h2>;\n}\n",
  },
  'lint-connect-bare-controls': {
    guard: 'lint-connect-bare-controls.mjs',
    tree: { 'scripts/baselines/connect-bare-controls-baseline.json': '{}\n' },
    target: 'web/connect/pages/Page.tsx',
    clean: 'export function Page() {\n  return <p>x</p>;\n}\n',
    violation: 'export function Page() {\n  return <button>x</button>;\n}\n',
  },
  'lint-connect-theme-subset': {
    guard: 'lint-connect-theme-subset.mjs',
    tree: {},
    target: 'web/connect/theme.ts',
    clean: 'export const a = 1;\n',
    violation: "import { View } from 'react-native';\nexport const a = View;\n",
  },
  'check-export-compliance': {
    guard: 'check-export-compliance.mjs',
    tree: {},
    target: 'app.json',
    clean: `${JSON.stringify({
      expo: {
        ios: {
          infoPlist: { ITSAppUsesNonExemptEncryption: false },
          config: { usesNonExemptEncryption: false },
        },
      },
    })}\n`,
    violation: `${JSON.stringify({
      expo: {
        ios: {
          infoPlist: { ITSAppUsesNonExemptEncryption: true },
          config: { usesNonExemptEncryption: false },
        },
      },
    })}\n`,
  },
};

function write(root: string, path: string, contents: string): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, contents);
}

function runGuardWholeTreeGuardsReadIndex(root: string, spec: Case): number | null {
  const args = [join(SCRIPTS, spec.guard), '--root', root, ...(spec.args ?? [])];
  if (spec.baseline) args.push('--baseline', join(root, 'baseline.json'));
  return spawnSync('node', args, { cwd: root, env: gitFreeEnv(), encoding: 'utf8' }).status;
}

const ON_PURPOSE = /on purpose/i;

const DISK_READ = /\b(readdirSync|readFileSync|globSync|opendirSync)\b/;

function guardScript(cmd: string[]): string | undefined {
  const direct = cmd.find((part) => /^scripts\/.*\.(mjs|js|ts|sh)$/.test(part));
  if (direct) return direct;
  const named = cmd.join(' ').match(/^npm run (?:--silent )?(\S+)$/)?.[1];
  if (!named) return undefined;
  const script: string = JSON.parse(readFileSync(join(SCRIPTS, '../package.json'), 'utf8')).scripts[
    named
  ];
  return script.match(/(scripts\/\S+\.(?:mjs|js|ts))/)?.[1];
}

describe('jestMockPartialGuard', () => {
  /**
   * Scenario: backupExclusion mocked `expo-modules-core` with a factory that
   * returned one function. Every other export the module graph took from it was
   * then undefined, and CI failed on a load order the machine here never hit.
   *
   * Expected behaviour: the guard fails a `jest.mock` factory for a package that
   * loads under Jest unless it spreads `jest.requireActual`, delegates to a
   * shared mock under `__tests__/__shared__/` that does, or names a package on
   * the allowlist. Local modules, factory-less mocks and non-test files are left
   * alone, and this repository passes.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('fails a whole-module factory for a package that loads under Jest', () => {
    const root = fixture({
      'src/__tests__/native/backupExclusion.test.ts': [
        "jest.mock('expo-modules-core', () => ({",
        '  requireOptionalNativeModule: jest.fn(),',
        '}));',
      ].join('\n'),
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/native/backupExclusion.test.ts:1');
    expect(output).toContain('expo-modules-core');
  });

  it('fails a factory that loads some other module rather than the one it replaces', () => {
    const root = fixture({
      'src/__tests__/a.test.tsx': [
        "jest.mock('react-i18next', () => {",
        "  const en = jest.requireActual('@/i18n/locales/en-GB.json');",
        '  return { useTranslation: () => ({ t: (k: string) => en[k] ?? k }) };',
        '});',
      ].join('\n'),
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/a.test.tsx:1  react-i18next');
  });

  it('fails a factory that takes one export of the actual module without spreading it', () => {
    const root = fixture({
      'src/__tests__/a.test.tsx': [
        "jest.mock('expo-router', () => ({",
        "  Link: jest.requireActual('expo-router').Link,",
        '  useRouter: jest.fn(),',
        '}));',
      ].join('\n'),
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/a.test.tsx:1  expo-router');
  });

  it('fails a block factory that loads the actual module and returns a bare object', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-file-system/legacy', () => {",
        "  const { documentDirectory } = jest.requireActual('expo-file-system/legacy');",
        '  return { documentDirectory };',
        '});',
      ].join('\n'),
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/a.test.ts:1  expo-file-system/legacy');
  });

  it('passes a block factory that spreads the actual module through a variable', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-modules-core', () => {",
        "  const actual = jest.requireActual<object>('expo-modules-core');",
        '  return { ...actual, requireOptionalNativeModule: jest.fn() };',
        '});',
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('fails a shared mock that spreads the actual module of some other package', () => {
    const root = fixture({
      'src/__tests__/__shared__/i18nMock.ts': [
        'export function keysOnly() {',
        "  return { ...jest.requireActual('i18next'), useTranslation: jest.fn() };",
        '}',
      ].join('\n'),
      'src/__tests__/a.test.ts':
        "jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());\n",
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/__shared__/i18nMock.ts');
  });

  it('fails a spread of the actual module nested inside the object it returns', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-router', () => ({",
        "  Link: { ...jest.requireActual('expo-router') },",
        '  useRouter: jest.fn(),',
        '}));',
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(1);
  });

  it('passes a block factory that returns an object it built by spreading the actual module', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-router', () => {",
        "  const actual = jest.requireActual('expo-router');",
        '  const mocked = { ...actual, useRouter: jest.fn() };',
        '  return mocked;',
        '});',
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('fails a factory whose spread of the actual module sits in a function nested inside what it returns', () => {
    const root = fixture({
      'src/__tests__/a.test.tsx': [
        "jest.mock('expo-router', () => ({",
        "  useRouter: () => ({ ...jest.requireActual('expo-router') }),",
        '}));',
      ].join('\n'),
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/a.test.tsx:1  expo-router');
  });

  it('fails a block factory that holds an unused helper spreading the actual module and returns a bare object', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-file-system/legacy', () => {",
        "  const unused = () => ({ ...jest.requireActual('expo-file-system/legacy') });",
        "  return { documentDirectory: '/x' };",
        '});',
      ].join('\n'),
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/a.test.ts:1  expo-file-system/legacy');
  });

  it('fails a block factory that returns a bare object on one of its branches', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-file-system/legacy', () => {",
        "  if (process.env.CI) return { documentDirectory: '/x' };",
        "  return { ...jest.requireActual('expo-file-system/legacy'), documentDirectory: '/x' };",
        '});',
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(1);
  });

  it('fails a shared mock whose delegated export returns a bare object beside a helper that spreads', () => {
    const root = fixture({
      'src/__tests__/__shared__/i18nMock.ts': [
        'function unused() {',
        "  return { ...jest.requireActual('react-i18next') };",
        '}',
        'export function keysOnly() {',
        '  return { useTranslation: jest.fn() };',
        '}',
      ].join('\n'),
      'src/__tests__/a.test.ts':
        "jest.mock('react-i18next', () => require('./__shared__/i18nMock').keysOnly());\n",
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/__shared__/i18nMock.ts');
  });

  it('passes a shared mock whose delegated export returns a local helper that spreads the actual module', () => {
    const root = fixture({
      'src/__tests__/__shared__/i18nMock.ts': [
        'function withT(t: (key: string) => string) {',
        "  return { ...jest.requireActual('react-i18next'), useTranslation: () => ({ t }) };",
        '}',
        'export function keysOnly() {',
        '  return withT((key) => key);',
        '}',
      ].join('\n'),
      'src/__tests__/a.test.ts':
        "jest.mock('react-i18next', () => require('./__shared__/i18nMock').keysOnly());\n",
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('reads a name bound inside the factory, not one of the same name in another factory', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('react-i18next', () => {",
        "  const actual = jest.requireActual('react-i18next');",
        '  return { ...actual, useTranslation: jest.fn() };',
        '});',
        "jest.mock('@/shared/app', () => {",
        "  const actual = jest.requireActual('@/shared/app');",
        '  return { ...actual };',
        '});',
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('fails a whole-module jest.doMock as it fails a jest.mock', () => {
    const root = fixture({
      'src/__tests__/b.test.ts': [
        "it('x', () => {",
        "  jest.doMock('expo-secure-store', () => ({ getItemAsync: jest.fn() }));",
        '});',
      ].join('\n'),
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/b.test.ts:2  expo-secure-store');
  });

  it('fails a factory with a block body that returns a bare object', () => {
    const root = fixture({
      'src/__tests__/a.test.tsx': [
        "jest.mock('react-native-safe-area-context', () => {",
        "  const { View } = require('react-native');",
        '  return { SafeAreaView: View };',
        '});',
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(1);
  });

  it('fails the global mocks in the setup file too', () => {
    const root = fixture({
      'config/jest.setup.js': "jest.mock('expo-constants', () => ({ expoConfig: {} }));\n",
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('config/jest.setup.js:1');
  });

  it('passes a factory that spreads the actual module', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-modules-core', () => ({",
        "  ...jest.requireActual('expo-modules-core'),",
        '  requireOptionalNativeModule: jest.fn(),',
        '}));',
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('passes a factory that delegates to a shared mock which spreads the actual module', () => {
    const root = fixture({
      'src/__tests__/__shared__/i18nMock.ts': [
        'export function keysOnly() {',
        "  return { ...jest.requireActual('react-i18next'), useTranslation: jest.fn() };",
        '}',
      ].join('\n'),
      'src/__tests__/a.test.ts':
        "jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());\n",
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('fails a delegation to a shared mock that does not spread the actual module', () => {
    const root = fixture({
      'src/__tests__/__shared__/i18nMock.ts':
        'export function keysOnly() { return { useTranslation: jest.fn() }; }\n',
      'src/__tests__/a.test.ts':
        "jest.mock('react-i18next', () => require('./__shared__/i18nMock').keysOnly());\n",
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/__shared__/i18nMock.ts');
  });

  it('passes a variant list whose every factory spreads the actual module or is the actual module', () => {
    const root = fixture({
      'src/__tests__/__shared__/moduleVariants.ts': VARIANT_HARNESS,
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-router', () =>",
        "  require('./__shared__/moduleVariants').variants('expo-router', [",
        "    () => ({ ...jest.requireActual('expo-router'), useRouter: jest.fn() }),",
        "    () => jest.requireActual('expo-router'),",
        '  ])',
        ');',
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('fails a variant list with one whole-module factory among its variants', () => {
    const root = fixture({
      'src/__tests__/__shared__/moduleVariants.ts': VARIANT_HARNESS,
      'src/__tests__/a.test.ts': [
        "jest.mock('expo-router', () =>",
        "  require('./__shared__/moduleVariants').variants('expo-router', [",
        "    () => ({ ...jest.requireActual('expo-router'), useRouter: jest.fn() }),",
        '    () => ({ useRouter: jest.fn() }),',
        '  ])',
        ');',
      ].join('\n'),
    });

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toContain('src/__tests__/a.test.ts:1  expo-router');
  });

  it('leaves an allowlisted package, a local module and an automock alone', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': [
        "jest.mock('react-native-iap', () => ({ useIAP: jest.fn() }));",
        "jest.mock('@/shared/native/engine', () => ({ getEngine: jest.fn() }));",
        "jest.mock('./sibling', () => ({ run: jest.fn() }));",
        "jest.mock('expo-router');",
      ].join('\n'),
    });

    expect(runGuard(root).status).toBe(0);
  });

  it('ignores a jest.mock outside the test tree and the setup files', () => {
    const root = fixture({
      'src/shared/example.ts': "jest.mock('expo-router', () => ({}));\n",
    });

    expect(runGuard(root).status).toBe(0);
  });
});

/**
 * Scenario: tooling suites leaked a temp directory per run until /tmp had no
 * inodes left and every gate failed with a disk-full error.
 * Expected behaviour: the guard fails when the Jest setup stops installing the
 * temp directory tracker or removing in an `afterAll`, and when a test makes a
 * path with a shell temp tool.
 */

// Spelled in parts so this file is not itself a hit.

describe('test temp directory guard', () => {
  it('passes when the setup installs the tracker', () => {
    expect(runGuardTestTempDirsGuard({ 'config/jest.setup.js': SETUP }).status).toBe(0);
  });

  it('fails when the setup no longer installs the tracker', () => {
    const r = runGuardTestTempDirsGuard({ 'config/jest.setup.js': 'afterAll(() => {});\n' });
    expect(r.status).toBe(1);
    expect(r.output).toContain('config/jest.setup.js');
  });

  it('fails when the tracker is installed but never removes', () => {
    const r = runGuardTestTempDirsGuard({
      'config/jest.setup.js':
        'require("./jest.tempDirs").installTempDirTracker(require("node:fs"));\n',
    });
    expect(r.status).toBe(1);
  });

  it('fails a test that makes a path with the shell tool', () => {
    const r = runGuardTestTempDirsGuard({
      'config/jest.setup.js': SETUP,
      'src/__tests__/a.test.ts': `execSync('${SHELL_TEMP_TOOL} -d');\n`,
    });
    expect(r.status).toBe(1);
    expect(r.output).toContain('src/__tests__/a.test.ts:1');
  });

  it('passes a test that uses mkdtempSync', () => {
    const r = runGuardTestTempDirsGuard({
      'config/jest.setup.js': SETUP,
      'src/__tests__/a.test.ts': "mkdtempSync(join(tmpdir(), 'x-'));\n",
    });
    expect(r.status).toBe(0);
  });
});

describe('wholeTreeGuardsReadIndex', () => {
  /**
   * Scenario: every worktree merges through one checkout, and a whole-tree guard
   * that walks the disk judges whichever session has a file open there. An unsaved
   * literal in another session's file failed a landing that never touched it.
   *
   * Expected behaviour: with a clean file in the index and a violation only in the
   * working copy, the guard passes. The same violation staged fails it.
   */

  // Assembled so the child-spawn scan in the git-fixture guard does not read these Rust fixtures as calls.

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  describe.each(Object.entries(CASES))('%s', (_name, spec) => {
    let root: string;

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'whole-tree-guard-'));
      roots.push(root);
      for (const [path, contents] of Object.entries(spec.tree)) write(root, path, contents);
      write(root, spec.target, spec.clean);
      if (spec.baseline) write(root, 'baseline.json', spec.emptyBaseline ?? '{}\n');
      initFixtureRepo(root);
    });

    it('passes over a clean index', () => {
      expect(runGuardWholeTreeGuardsReadIndex(root, spec)).toBe(0);
    });

    it('ignores a violation that only the working copy holds', () => {
      write(root, spec.target, spec.violation);

      expect(runGuardWholeTreeGuardsReadIndex(root, spec)).toBe(0);
    });

    it('fails the same violation once it is staged', () => {
      write(root, spec.target, spec.violation);
      runGit(['add', spec.target], root);

      expect(runGuardWholeTreeGuardsReadIndex(root, spec)).not.toBe(0);
    });
  });

  /**
   * Scenario: the cases above are a hand-kept list, so a guard added after it
   * that walks the disk is never offered to it.
   *
   * Expected behaviour: every guard in the run list that is not an environment
   * check either reads through `scripts/lib/indexedSources.mjs` or says in its
   * own file why the disk is the right reader.
   */

  describe('every guard in the run list', () => {
    const list: { name: string; kind: string; cmd: string[] }[] = JSON.parse(
      spawnSync('node', [join(SCRIPTS, 'run-guards.mjs'), '--list', '--json'], {
        env: gitFreeEnv(),
        encoding: 'utf8',
      }).stdout
    );

    it('names a script this check can read', () => {
      const unresolved = list.filter((g) => g.kind !== 'environment' && !guardScript(g.cmd));

      expect(unresolved.map((g) => g.name)).toEqual([]);
    });

    it('reads the index, or states why it reads the disk', () => {
      const offenders: string[] = [];
      for (const guard of list) {
        if (guard.kind === 'environment') continue;
        const script = guardScript(guard.cmd);
        if (!script) continue;
        const source = readFileSync(join(SCRIPTS, '..', script), 'utf8');
        if (!DISK_READ.test(source)) continue;
        if (source.includes('lib/indexedSources.mjs') || ON_PURPOSE.test(source)) continue;
        offenders.push(script);
      }

      expect(offenders).toEqual([]);
    });
  });

  describe('guards read the index', () => {
    // Scenario: every worktree merges through one checkout, and the whole-tree
    // guards run there on every commit and every merge. A guard that lists the
    // index but reads the bytes off the disk therefore judges whichever session
    // happens to have a file open. On 2026-09-15 two em dashes inside another
    // session's in-flight binding regeneration failed `npm run audit` for the whole
    // fleet, on a file nobody was merging.
    //
    // Expected behaviour: the content a guard judges comes out of the index, so a
    // violation only on disk passes and the same violation staged fails.

    const SCRIPTS = join(__dirname, '../../../scripts');

    const roots: string[] = [];

    function write(root: string, path: string, contents: string) {
      const full = join(root, path);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, contents);
    }

    function fixture(files: Record<string, string>): string {
      const root = mkdtempSync(join(tmpdir(), 'index-guard-'));
      roots.push(root);
      for (const [path, contents] of Object.entries(files)) write(root, path, contents);
      initFixtureRepo(root);
      return root;
    }

    function runGuard(rule: string, root: string): number {
      try {
        execFileSync('node', [join(SCRIPTS, 'lint-prose.mjs'), '--rule', rule, '--root', root], {
          env: gitFreeEnv(),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return 0;
      } catch (error) {
        return (error as { status: number }).status;
      }
    }

    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    /** Each guard, with a file it judges: the clean text and the violating one. */
    const GUARDS = [
      {
        script: 'em-dashes',
        file: 'config/fastlane/metadata/android/de-DE/full_description.txt',
        clean: 'Alles bleibt auf dem Gerat, keine Analyse.\n',
        violation: 'Alles bleibt auf dem Gerät \u2014 keine Analyse.\n',
      },
      {
        script: 'au-spelling',
        file: 'modules/veloqrs/rust/veloqrs/src/probe.rs',
        clean: 'fn optimise_route() {}\n',
        violation: `fn optimi${'ze'}_route() {}\n`,
      },
      {
        script: 'audit-ids',
        file: 'src/features/probe/useCadence.ts',
        clean: '// The constraint, stated rather than referenced.\nexport const a = 1;\n',
        violation: '// Kept for the reason in `B123`.\nexport const a = 1;\n',
      },
      {
        script: 'jsdoc-tags',
        file: 'src/features/probe/useTags.ts',
        clean: '/**\n * Describes the value.\n */\nexport const a = 1;\n',
        violation: '/**\n * @returns the value\n */\nexport const a = 1;\n',
      },
      {
        script: 'service-name',
        file: 'src/i18n/locales/xx.json',
        clean: '{ "subtitle": "Join intervals.icu" }\n',
        violation: '{ "subtitle": "Join I' + 'ntervals.icu" }\n',
      },
      {
        script: 'comment-line-refs',
        file: 'src/features/probe/useProbe.ts',
        clean: '// The reader, named rather than numbered.\nexport const a = 1;\n',
        violation: '// See lines 12-18 of the reader.\nexport const a = 1;\n',
      },
    ];

    describe.each(GUARDS)('$script', ({ script, file, clean, violation }) => {
      it('passes a violation another session has only on disk', () => {
        const root = fixture({ [file]: clean });
        write(root, file, violation);

        expect(runGuard(script, root)).toBe(0);
      });

      it('still fails the same violation once it is staged', () => {
        const root = fixture({ [file]: clean });
        write(root, file, violation);
        runGit(['add', '-A'], root);

        expect(runGuard(script, root)).toBe(1);
      });
    });

    /**
     * The generated-file guard reads no file content, only which paths git knows
     * about, so there is no index-against-disk split in it to fix. What it shares
     * with the three above is the environment: run from a hook without dropping
     * `GIT_DIR`, it answers about the repository the hook is committing rather than
     * about the root it was pointed at, and the answer looks like a verdict.
     */
    describe('lint-generated-files.mjs', () => {
      function runWithGitDir(root: string, gitDir: string): number {
        try {
          // inherits-git-env: deliberate. The `GIT_DIR` is this case's subject: it
          // asks what the guard reports when one points somewhere else.
          execFileSync('node', [join(SCRIPTS, 'lint-generated-files.mjs'), '--root', root], {
            env: { ...gitFreeEnv(), GIT_DIR: gitDir },
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          return 0;
        } catch (error) {
          return (error as { status: number }).status;
        }
      }

      it('reads the index of the root it was given, not the one in its environment', () => {
        // One tree on disk, two indexes: its own, which tracks the generated file,
        // and a foreign one that does not. A guard that keeps `GIT_DIR` reads the
        // foreign index against this disk and calls a committed file uncommitted.
        const root = fixture({
          'src/app.ts': 'export const a = 1;\n',
          'src/theme/palette.generated.ts': 'export const b = 2;\n',
        });
        const foreign = fixture({ 'src/app.ts': 'export const a = 1;\n' });

        expect(runWithGitDir(root, join(foreign, '.git'))).toBe(0);
      });
    });
  });
});
