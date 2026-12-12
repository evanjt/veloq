/**
 * Scenario: every guard under `scripts/` reads `--root` to choose the repository
 * it judges. Each carried its own copy of that parse, and most defaulted to the
 * working directory, so a guard started from anywhere else judged whatever
 * directory it was in and reported it as the repository.
 *
 * Expected behaviour: `guardRoot(import.meta.url)` answers the repository the
 * guard script sits in when no `--root` is given, whatever the working
 * directory. A `--root` given as a relative path resolves against the working
 * directory, and one given without a path is refused rather than read as the
 * repository.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = join(__dirname, '../../..');
const HELPER = join(ROOT, 'scripts/lib/guardArgs.mjs');
const GUARD_URL = pathToFileURL(join(ROOT, 'scripts/lint-prose.mjs')).href;

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'guard-args-'));
  dirs.push(dir);
  return dir;
}

/** The root a guard reads, run as a guard would be: from `cwd`, with `args`. */
function rootFor(cwd: string, args: string[]): { status: number; out: string; err: string } {
  const dir = scratch();
  const probe = join(dir, 'probe.mjs');
  writeFileSync(
    probe,
    `import { guardRoot } from ${JSON.stringify(HELPER)};\n` +
      `process.stdout.write(guardRoot(${JSON.stringify(GUARD_URL)}));\n`
  );
  try {
    const out = execFileSync(process.execPath, [probe, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, out, err: '' };
  } catch (error) {
    const failure = error as { status: number; stdout?: string; stderr?: string };
    return { status: failure.status, out: failure.stdout ?? '', err: failure.stderr ?? '' };
  }
}

describe('guardRoot', () => {
  it('answers the repository the guard sits in when run from outside it', () => {
    const result = rootFor(scratch(), []);
    expect(result).toEqual({ status: 0, out: ROOT, err: '' });
  });

  it('answers the same repository from a directory inside it', () => {
    const inside = join(ROOT, 'scripts/lib');
    expect(rootFor(inside, [])).toEqual({ status: 0, out: ROOT, err: '' });
  });

  it('takes an absolute --root as it is given', () => {
    const fixture = scratch();
    expect(rootFor(ROOT, ['--root', fixture])).toEqual({ status: 0, out: fixture, err: '' });
  });

  it('resolves a relative --root against the working directory', () => {
    const cwd = scratch();
    mkdirSync(join(cwd, 'rel/path'), { recursive: true });
    expect(rootFor(cwd, ['--root', 'rel/path'])).toEqual({
      status: 0,
      out: join(cwd, 'rel/path'),
      err: '',
    });
  });

  it('refuses a --root with no path rather than reading the repository', () => {
    const result = rootFor(scratch(), ['--root']);
    expect(result.status).not.toBe(0);
    expect(result.err).toContain('--root');
  });
});
