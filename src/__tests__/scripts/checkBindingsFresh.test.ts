/**
 * Scenario: the freshness check regenerates the bindings into a scratch directory.
 * Expected behaviour: the directory sits under the repository root, where the
 * ignore rule covers it, and is removed afterwards, including when a signal
 * stops the run; lint never reads it; matching bindings pass and a differing
 * file is named.
 */
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { gitFreeEnv } from '../__shared__/gitFixture';
import { lintSource } from '../__shared__/lintSource';
import { fileText } from '../__shared__/scriptFixture';

const repo = path.join(__dirname, '../../..');
const script = path.join(repo, 'scripts/check-bindings-fresh.mjs');
const BINDING = 'modules/veloqrs/src/generated/veloqrs.ts';

function git(cwd: string, ...args: string[]) {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  if (r.status !== 0) throw new Error(r.stderr);
}

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-bindings-')));
  fs.mkdirSync(path.join(root, 'bin'));
  fs.mkdirSync(path.join(root, 'scripts/lib'), { recursive: true });
  fs.copyFileSync(
    path.join(repo, 'scripts/lib/indexedSources.mjs'),
    path.join(root, 'scripts/lib/indexedSources.mjs')
  );
  fs.mkdirSync(path.join(root, 'modules/veloqrs/src/generated'), { recursive: true });
  fs.mkdirSync(path.join(root, 'modules/veloqrs/cpp/generated'), { recursive: true });
  fs.writeFileSync(path.join(root, BINDING), 'export const a = 1;\n');
  fs.writeFileSync(path.join(root, 'modules/veloqrs/cpp/generated/x.cpp'), '// x\n');
  // Stands in for the generator: records where it was told to write and
  // whether that place is ignored, then writes the given binding.
  fs.writeFileSync(
    path.join(root, 'bin/npm'),
    `#!/bin/sh
out="$6"
echo "$out" > "$FIXTURE_LOG"
git check-ignore -q "$out/probe" 2>/dev/null && echo ignored >> "$FIXTURE_LOG"
mkdir -p "$out/src/generated" "$out/cpp/generated"
printf '%s' "$FIXTURE_BINDING" > "$out/src/generated/veloqrs.ts"
echo '// x' > "$out/cpp/generated/x.cpp"
`,
    { mode: 0o755 }
  );
  fs.copyFileSync(path.join(repo, '.gitignore'), path.join(root, '.gitignore'));
  fs.appendFileSync(path.join(root, '.gitignore'), 'bin/\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(
    root,
    '-c',
    'user.name=fixture',
    '-c',
    'user.email=f@example.invalid',
    'commit',
    '-q',
    '-m',
    'base'
  );
  return root;
}

function run(root: string, binding: string) {
  const log = `${root}.log`;
  const r = spawnSync('node', [script, '--root', root], {
    encoding: 'utf8',
    env: {
      ...gitFreeEnv(),
      PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
      FIXTURE_LOG: log,
      FIXTURE_BINDING: binding,
    },
  });
  const lines = fileText(log).trim().split('\n');
  return { r, out: lines[0], ignored: lines.includes('ignored') };
}

describe('check-bindings-fresh', () => {
  it('regenerates under the repository root, ignored, and removes it', () => {
    const root = fixture();
    const { r, out, ignored } = run(root, 'export const a = 1;\n');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(path.relative(root, out).startsWith('..')).toBe(false);
    expect(ignored).toBe(true);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('names a binding that differs from the index', () => {
    const root = fixture();
    const { r } = run(root, 'export const a = 2;\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(BINDING);
  });

  it('says not judged, with status 75, when the generator cannot start', () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, 'bin/npm'), '#!/bin/sh\nexit 127\n', { mode: 0o755 });
    const { r } = (() => {
      const r = spawnSync('node', [script, '--root', root], {
        encoding: 'utf8',
        env: { ...gitFreeEnv(), PATH: `${path.join(root, 'bin')}:${process.env.PATH}` },
      });
      return { r };
    })();
    expect(r.status).toBe(75);
    expect(r.stderr).toContain('not judged');
  });

  it('keeps a generator that fails on the source at status 1', () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, 'bin/npm'), '#!/bin/sh\nexit 101\n', { mode: 0o755 });
    const r = spawnSync('node', [script, '--root', root], {
      encoding: 'utf8',
      env: { ...gitFreeEnv(), PATH: `${path.join(root, 'bin')}:${process.env.PATH}` },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).not.toContain('not judged');
  });

  it('removes its scratch directory when a signal stops the run', async () => {
    const root = fixture();
    const log = `${root}.log`;
    // Writes where it was told, makes the scratch directory's first folder, then runs until stopped.
    fs.writeFileSync(
      path.join(root, 'bin/npm'),
      '#!/bin/sh\nout="$6"\necho "$out" > "$FIXTURE_LOG"\nmkdir -p "$out/src/generated"\nsleep 30\n',
      { mode: 0o755 }
    );
    const child = spawn('node', [script, '--root', root], {
      env: {
        ...gitFreeEnv(),
        PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
        FIXTURE_LOG: log,
      },
      stdio: 'ignore',
    });
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    try {
      await waitUntil(() => {
        const out = fs.existsSync(log) ? fileText(log).trim() : '';
        return out !== '' && fs.existsSync(path.join(out, 'src/generated'));
      });
      const scratch = fileText(log).trim();
      child.kill('SIGTERM');
      await exited;
      expect(fs.existsSync(scratch)).toBe(false);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  describe('the scratch directory is not linted', () => {
    const WARNING_SOURCE =
      'export const first = [1][0]!;\nexport function log(x: number) {\n  console.log(x);\n}\n';

    it('is not linted under the repository root', async () => {
      expect(await lintSource(WARNING_SOURCE, '.bindings-fresh-x/src/generated/veloqrs.ts')).toBe(
        '[]'
      );
    });

    it('is still linted when source only looks like the scratch name', async () => {
      const messages = await lintSource(WARNING_SOURCE, 'src/bindingsFreshFixture.ts');
      expect(messages).toContain('no-console');
      expect(messages).toContain('no-non-null-assertion');
    });
  });
});

/** Resolves once `ready` holds, polling every 20 ms, and rejects after `ms`. */
async function waitUntil(ready: () => boolean, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for the generator to start');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
