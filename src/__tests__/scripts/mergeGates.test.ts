import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitFreeEnv } from '../__shared__/gitFixture';
import { detectCorpora } from '../../../scripts/lib/mergeTestTargets';

const ROOT = join(__dirname, '../../..');

const hook = (name: string) => readFileSync(join(ROOT, '.husky', name), 'utf8');

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
}

function merge(cwd: string, args: string, gated?: string): string {
  return execFileSync('sh', ['-c', `git merge ${args} 2>&1`], {
    env: { ...gitFreeEnv(), ...(gated ? { VELOQ_LANDING_GATED: gated } : {}) },
    cwd,
    encoding: 'utf8',
  });
}

function scratchRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ffmerge-'));
  mkdirSync(join(dir, 'hooks'));
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(join(dir, 'hooks/post-merge'), hook('post-merge'), { mode: 0o755 });
  writeFileSync(join(dir, 'scripts/merge-gates.sh'), '#!/bin/sh\ntouch "$PWD/gates-ran"\n', {
    mode: 0o755,
  });
  git(dir, 'init', '-q', '.');
  git(dir, 'config', 'core.hooksPath', 'hooks');
  git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'file'), 'base\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

let dir = '';

function ahead(): string {
  dir = scratchRepo();
  const base = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  git(dir, 'checkout', '-q', '-b', 'branch');
  writeFileSync(join(dir, 'file'), 'ahead\n');
  git(dir, 'commit', '-q', '-am', 'ahead');
  git(dir, 'checkout', '-q', base);
  return base;
}

function landed(): string {
  dir = scratchRepo();
  const base = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  git(dir, 'checkout', '-q', '-b', 'branch');
  writeFileSync(join(dir, 'other'), 'theirs\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'theirs');
  git(dir, 'checkout', '-q', '-b', 'staging', base);
  git(dir, '-c', 'core.hooksPath=/dev/null', 'merge', '--no-ff', '--no-edit', 'branch');
  git(dir, 'checkout', '-q', base);
  return git(dir, 'rev-parse', 'staging').trim();
}

/**
 * Runs the real merge battery in a scratch repository with every tool it calls replaced by a
 * stub that appends its arguments to a log, and returns that log's lines. `rustStaged` stages a
 * file under the Rust workspace so the library compile applies.
 */
function runBattery(options: { rustStaged: boolean; env?: Record<string, string> }): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'battery-'));
  try {
    const log = join(dir, 'calls.log');
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'modules/veloqrs/rust'), { recursive: true });
    for (const tool of ['npx', 'cargo']) {
      writeFileSync(join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> '${log}'\n`, { mode: 0o755 });
    }
    writeFileSync(
      join(dir, 'scripts/check-no-private-data.sh'),
      `#!/bin/sh\necho "private-data $*" >> '${log}'\n`,
      { mode: 0o755 }
    );
    writeFileSync(join(dir, 'scripts/typecheck.sh'), `#!/bin/sh\necho "typecheck" >> '${log}'\n`, {
      mode: 0o755,
    });
    copyFileSync(join(ROOT, 'scripts/merge-gates.sh'), join(dir, 'scripts/merge-gates.sh'));
    git(dir, 'init', '-q');
    git(
      dir,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'base'
    );
    if (options.rustStaged) {
      writeFileSync(join(dir, 'modules/veloqrs/rust/lib.rs'), 'fn main() {}\n');
      git(dir, 'add', 'modules');
    }
    spawnSync('sh', ['scripts/merge-gates.sh'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...gitFreeEnv(), PATH: `${bin}:${process.env.PATH}`, ...options.env },
    });
    return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Runs the real daily script in a scratch tree whose provisioning scripts and tools are stubs
 * that log their arguments. `cargoFmtStatus` is the exit status of `cargo fmt`; every other
 * command succeeds.
 */
function runDaily(options: { cargoFmtStatus: number }): {
  status: number | null;
  output: string;
  calls: string[];
} {
  const dir = mkdtempSync(join(tmpdir(), 'daily-'));
  try {
    const log = join(dir, 'calls.log');
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true });
    mkdirSync(join(dir, 'modules/veloqrs/rust'), { recursive: true });
    const stub = (path: string, body: string) =>
      writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    for (const tool of ['npm', 'node', 'npx']) {
      stub(join(bin, tool), `echo "${tool} $*" >> '${log}'`);
    }
    stub(
      join(bin, 'cargo'),
      `echo "cargo $*" >> '${log}'\ncase "$1" in fmt) exit ${options.cargoFmtStatus};; esac`
    );
    stub(join(dir, 'node_modules/.bin/tsc'), 'exit 0');
    stub(join(dir, 'scripts/provision-job-tree.sh'), 'exit 0');
    stub(join(dir, 'scripts/gate-tracematch.sh'), 'exit 0');
    for (const script of ['daily-main.sh', 'bounded-step.sh']) {
      copyFileSync(join(ROOT, 'scripts', script), join(dir, 'scripts', script));
    }
    const result = spawnSync('sh', ['scripts/daily-main.sh'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...gitFreeEnv(), PATH: `${bin}:${process.env.PATH}` },
    });
    return {
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
      calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

vaultDescribe('fastForwardMergeGate', () => {
  /**
   * Scenario: a branch that merged the integration branch into itself first,
   * which is how a branch stays current, merges back as a fast-forward. Git runs
   * `pre-merge-commit` only for a merge that creates a commit, so a fast-forward
   * made by hand runs no gate at all. `scripts/land-branch.sh` gates its
   * candidate before it fast-forwards, so its own move is covered.
   *
   * Expected behaviour: `post-merge` warns about a fast-forward nothing gated and
   * points at the lander, stays quiet for a merge that made a commit and for the
   * candidate the lander gated, and runs no battery itself, since after the ref
   * has moved it cannot refuse.
   */

  /** Both streams of a merge, with the lander's switch when one is given. */

  /** A repository carrying this project's own post-merge hook and a battery that marks that it ran. */

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  /** A branch one commit ahead, so merging it back is a fast-forward. */

  /** The landing shape: a merge built elsewhere, then fast-forwarded onto. */

  describe('a fast-forward made by hand', () => {
    it('lands, warns that no gate ran, and names the lander that gates first', () => {
      ahead();
      const before = git(dir, 'rev-parse', '--short', 'HEAD').trim();

      const said = merge(dir, '--no-edit branch');

      expect(said).toMatch(/Fast-forward/);
      expect(said).toMatch(/no gate ran/i);
      expect(said).toContain('land-branch.sh');
      expect(said).toContain(`VELOQ_MERGE_BASE=${before} ./scripts/merge-gates.sh`);
    });

    it('runs no battery, since after the ref has moved it cannot refuse', () => {
      ahead();

      merge(dir, '--no-edit branch');

      expect(existsSync(join(dir, 'gates-ran'))).toBe(false);
    });

    it('warns onto a merge commit too, which is what a hand-made landing looks like', () => {
      landed();

      const said = merge(dir, '--ff-only staging');

      expect(git(dir, 'rev-parse', 'HEAD^2').trim().length).toBeGreaterThan(0);
      expect(said).toMatch(/no gate ran/i);
    });
  });

  describe('a move something already gated', () => {
    it('stays quiet for a merge that made a commit, which pre-merge-commit gated', () => {
      dir = scratchRepo();
      const base = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
      git(dir, 'checkout', '-q', '-b', 'branch');
      writeFileSync(join(dir, 'other'), 'theirs\n');
      git(dir, 'add', '.');
      git(dir, 'commit', '-q', '-m', 'theirs');
      git(dir, 'checkout', '-q', base);
      writeFileSync(join(dir, 'file'), 'ours\n');
      git(dir, 'commit', '-q', '-am', 'ours');

      const said = merge(dir, '--no-edit --no-ff branch');

      expect(said).not.toMatch(/no gate ran/i);
      expect(existsSync(join(dir, 'gates-ran'))).toBe(false);
    });

    it('stays quiet for the candidate the lander gated', () => {
      const candidate = landed();

      const said = merge(dir, '--ff-only staging', candidate);

      expect(said).not.toMatch(/no gate ran/i);
    });

    it('still warns when the lander’s gated candidate is not where the ref landed', () => {
      const candidate = landed();
      git(dir, 'checkout', '-q', 'staging');
      writeFileSync(join(dir, 'file'), 'after the gate\n');
      git(dir, 'commit', '-q', '-am', 'after the gate');
      git(dir, 'checkout', '-q', '-');

      const said = merge(dir, '--ff-only staging', candidate);

      expect(said).toMatch(/no gate ran/i);
    });
  });
});

vaultDescribe('mergeRustFmt', () => {
  /**
   * Scenario: a worktree runs no hooks until `npm run prepare`, so a branch
   * commit made in one skips the `pre-commit` rustfmt gate entirely. The merge
   * back is the only chokepoint left, which is why the whole-tree guards live in
   * `pre-merge-commit`, and formatting was not among them.
   *
   * Expected behaviour: a merge checks the crate the way a commit checks its
   * staged files. The staged-file gate cannot serve here: a merge stages no
   * files of its own, so it would find nothing and pass.
   */

  /** What a merge runs, whichever hook git gives it: the caller and its battery. */

  describe('a merge cannot carry unformatted Rust', () => {
    const FMT =
      'cargo fmt -p veloqrs -p veloq-link -p veloq-import -p veloq-link-example -p veloq-cli -p veloq-python -p veloq-unseal -- --check';
    it('is checked over the crate by the daily run, not the staged set, which a merge leaves empty', () => {
      const run = runDaily({ cargoFmtStatus: 0 });
      expect(run.calls).toContain(FMT);
      expect(run.calls.join('\n')).not.toMatch(/check:rust-fmt/);
      expect(runBattery({ rustStaged: true }).join('\n')).not.toMatch(/\bfmt\b/);
    });

    it('checks rather than rewrites, so the daily run fails instead of moving files', () => {
      const run = runDaily({ cargoFmtStatus: 1 });
      expect(run.status).toBe(1);
      expect(run.output).toMatch(/failed lanes:.*\brustfmt\b/);
      expect(run.calls.filter((c) => c.startsWith('cargo fmt'))).toEqual([FMT]);
    });
  });
});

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

  vaultIt('treats a directory that does not exist as absent', () => {
    build('[env]\nTRACEMATCH_CORPUS = { value = "nowhere", relative = true }\n');

    expect(detectCorpora(shell(), repo)).toEqual({ private: undefined, geolife: undefined });
  });
});

vaultDescribe('mergeTypecheck', () => {
  /**
   * Scenario: eleven of thirteen worktrees run no `pre-commit` at all, `tsc` is
   * skippable on the two that do, and the documented fallback is a CI workflow
   * that fires only on a push to main. Nothing here is pushed, so for the whole
   * of the current window a type error outside `--onlyChanged`'s blast radius had
   * no gate anywhere.
   *
   * Expected behaviour: the merge battery typechecks the whole tree. The merge is
   * the one chokepoint every branch passes through, and it runs in the main
   * checkout, which is the only tree where `tsc` resolves `veloqrs` to the module
   * a bundle would ship.
   */

  describe('a merge cannot carry a type error', () => {
    it('typechecks the whole tree before the library compile, so it fails on the cheap check', () => {
      const calls = runBattery({ rustStaged: true });
      expect(calls).toContain('typecheck');
      expect(calls.indexOf('typecheck')).toBeLessThan(calls.indexOf('cargo check -p veloqrs'));
    });

    it('cannot be skipped, since the merge is the only gate left', () => {
      const calls = runBattery({ rustStaged: false, env: { VELOQ_SKIP_GATES: 'tsc' } });
      expect(calls).toContain('typecheck');
    });

    it('compiles the library only when the merge touches the Rust workspace', () => {
      expect(runBattery({ rustStaged: false }).join('\n')).not.toContain('cargo');
    });
  });
});
