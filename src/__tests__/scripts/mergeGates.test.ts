import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitFreeEnv } from '../__shared__/gitFixture';
import { detectCorpora } from '../../../scripts/lib/mergeTestTargets';

const ROOT = join(__dirname, '../../..');

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
}

describe('the iOS project check', () => {
  it('rejects a shortcuts catalogue below the configured deployment target', () => {
    const root = mkdtempSync(join(tmpdir(), 'ios-project-check-'));
    try {
      mkdirSync(join(root, 'ios', 'ExampleApp'), { recursive: true });
      writeFileSync(
        join(root, 'app.json'),
        JSON.stringify({
          expo: { plugins: [['expo-build-properties', { ios: { deploymentTarget: '16.4' } }]] },
        })
      );
      writeFileSync(join(root, 'ios', 'ExampleApp', 'AppShortcuts.xcstrings'), '{}');
      const result = spawnSync('node', [join(ROOT, 'scripts/check-ios-project.mjs'), root], {
        encoding: 'utf8',
        env: gitFreeEnv(),
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('AppShortcuts.xcstrings');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a generated project target below the app target', () => {
    const root = mkdtempSync(join(tmpdir(), 'ios-project-check-'));
    try {
      mkdirSync(join(root, 'ios', 'ExampleApp.xcodeproj'), { recursive: true });
      writeFileSync(
        join(root, 'app.json'),
        JSON.stringify({
          expo: { plugins: [['expo-build-properties', { ios: { deploymentTarget: '16.4' } }]] },
        })
      );
      writeFileSync(
        join(root, 'ios', 'ExampleApp.xcodeproj', 'project.pbxproj'),
        'IPHONEOS_DEPLOYMENT_TARGET = 16.0;'
      );
      const result = spawnSync('node', [join(ROOT, 'scripts/check-ios-project.mjs'), root], {
        encoding: 'utf8',
        env: gitFreeEnv(),
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('deployment target 16');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the merge hook', () => {
  const hook =
    readFileSync(join(ROOT, '.husky', 'pre-merge-commit'), 'utf8') +
    readFileSync(join(ROOT, 'scripts/merge-gates.sh'), 'utf8');

  // Command lines only: the prose in the battery names every gate it replaced,
  // so a match anywhere in the file passes with the gate itself deleted.
  const commands = hook
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  it('leaves format, lint, guards, suites and the Android compiles to the daily run', () => {
    expect(commands).toContain('./scripts/typecheck.sh');
    expect(commands).toContain('./scripts/check-no-private-data.sh --merge');
    expect(commands.join('\n')).not.toMatch(
      /check-merge-(tests|lint|format)|audit:guards|cargo ndk|cargo fmt|--tests/
    );
  });

  /** The landing battery over a scratch repository, with the tools it calls replaced by recorders. */
  function landing(changed: string, failing?: string): { calls: string[]; report: string } {
    const root = mkdtempSync(join(tmpdir(), 'merge-battery-'));
    try {
      mkdirSync(join(root, 'scripts'));
      mkdirSync(join(root, 'bin'));
      mkdirSync(join(root, 'modules/veloqrs/rust'), { recursive: true });
      copyFileSync(join(ROOT, 'scripts/merge-gates.sh'), join(root, 'scripts/merge-gates.sh'));
      const log = join(root, 'calls');
      const recorder = (name: string) =>
        `#!/bin/sh\necho "${name} $*" >> "${log}"\n${failing === name ? 'exit 1\n' : ''}`;
      for (const name of ['npx', 'npm', 'cargo', 'eslint']) {
        writeFileSync(join(root, 'bin', name), recorder(name), { mode: 0o755 });
      }
      writeFileSync(
        join(root, 'scripts/typecheck.sh'),
        `#!/bin/sh\necho typecheck >> "${log}"\n${failing === 'typecheck' ? 'exit 1\n' : ''}`,
        { mode: 0o755 }
      );
      writeFileSync(join(root, 'scripts/check-no-private-data.sh'), recorder('private-data'), {
        mode: 0o755,
      });
      git(root, 'init', '-q', '.');
      git(root, 'config', 'commit.gpgsign', 'false');
      writeFileSync(join(root, '.gitignore'), 'bin\ncalls\nfailed-gate\n');
      git(root, 'add', '.');
      git(root, 'commit', '-q', '-m', 'base');
      const base = git(root, 'rev-parse', 'HEAD').trim();
      mkdirSync(join(root, changed, '..'), { recursive: true });
      writeFileSync(join(root, changed), 'changed\n');
      git(root, 'add', '.');
      git(root, 'commit', '-q', '-m', 'change');
      const report = join(root, 'failed-gate');

      const result = spawnSync('sh', ['scripts/merge-gates.sh'], {
        cwd: root,
        env: {
          ...gitFreeEnv(),
          PATH: `${join(root, 'bin')}:${process.env.PATH}`,
          VELOQ_MERGE_BASE: base,
          VELOQ_GATE_REPORT: report,
        },
        encoding: 'utf8',
      });
      const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
      return {
        calls: result.status === 0 ? calls : ['failed', ...calls],
        report: existsSync(report) ? readFileSync(report, 'utf8').trim() : '',
      };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it('runs the typecheck and the private-data check on a TypeScript-only landing, and nothing else', () => {
    expect(landing('src/feature.ts').calls).toEqual(['typecheck', 'private-data --merge']);
  });

  it('compiles the library, and only it, when the landing touches Rust', () => {
    expect(landing('modules/veloqrs/rust/veloqrs/src/lib.rs').calls).toEqual([
      'typecheck',
      'private-data --merge',
      'cargo check -p veloqrs',
    ]);
  });

  it('stops at the first gate that fails and names it for the lander', () => {
    const { calls, report } = landing('modules/veloqrs/rust/veloqrs/src/lib.rs', 'typecheck');

    expect(calls).toEqual(['failed', 'typecheck']);
    expect(report).toBe('tsc');
  });
});

describe('where the bitwise gates find their data', () => {
  const GEOLIFE_SUBDIR = join('geolife', 'Geolife Trajectories 1.3', 'Data');
  let tree: string;
  let repo: string;
  const shell = (vars: Record<string, string> = {}) => vars as NodeJS.ProcessEnv;

  /** A tree shaped like the real one: a cargo config above the repository, a corpus beside it. */
  function build(config: string, { withGeolife = true } = {}): void {
    mkdirSync(join(tree, '.cargo'), { recursive: true });
    writeFileSync(join(tree, '.cargo', 'config.toml'), config);
    mkdirSync(join(tree, 'corpus'), { recursive: true });
    if (withGeolife) mkdirSync(join(tree, 'corpus', GEOLIFE_SUBDIR), { recursive: true });
    mkdirSync(repo, { recursive: true });
  }

  beforeEach(() => {
    tree = mkdtempSync(join(tmpdir(), 'corpora-'));
    repo = join(tree, 'veloq');
  });

  afterEach(() => rmSync(tree, { recursive: true, force: true }));

  it('reads a relative inline-table entry against the config directory', () => {
    build('[env]\nTRACEMATCH_CORPUS = { value = "corpus", relative = true }\n');

    expect(detectCorpora(shell(), repo)).toEqual({
      private: join(tree, 'corpus'),
      geolife: join(tree, 'corpus', GEOLIFE_SUBDIR),
    });
  });

  it('reads a relative entry against the directory the symlinked config points into', () => {
    const real = join(tree, 'shared');
    mkdirSync(join(real, '.cargo'), { recursive: true });
    writeFileSync(
      join(real, '.cargo', 'config.toml'),
      '[env]\nTRACEMATCH_CORPUS = { value = "corpus", relative = true }\n'
    );
    mkdirSync(join(real, 'corpus', GEOLIFE_SUBDIR), { recursive: true });
    mkdirSync(join(repo, '.cargo'), { recursive: true });
    symlinkSync(join(real, '.cargo', 'config.toml'), join(repo, '.cargo', 'config.toml'));

    expect(detectCorpora(shell(), repo)).toEqual({
      private: join(real, 'corpus'),
      geolife: join(real, 'corpus', GEOLIFE_SUBDIR),
    });
  });

  it('still reads a plain string entry', () => {
    build(`[env]\nTRACEMATCH_CORPUS = "${join(tree, 'corpus')}"\n`);

    expect(detectCorpora(shell(), repo).private).toBe(join(tree, 'corpus'));
  });

  it('lets the shell variables win over the config', () => {
    build('[env]\nTRACEMATCH_CORPUS = { value = "corpus", relative = true }\n');
    const other = join(tree, 'other');
    mkdirSync(other);

    expect(
      detectCorpora(shell({ TRACEMATCH_CORPUS: other, LAB_GEOLIFE_DIR: other }), repo)
    ).toEqual({
      private: other,
      geolife: other,
    });
  });

  it('finds GeoLife only where the data is, and leaves the private corpus alone without it', () => {
    build('[env]\nTRACEMATCH_CORPUS = { value = "corpus", relative = true }\n', {
      withGeolife: false,
    });

    expect(detectCorpora(shell(), repo)).toEqual({
      private: join(tree, 'corpus'),
      geolife: undefined,
    });
  });
});
