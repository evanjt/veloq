import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';

const ROOT = join(__dirname, '../../..');

// The scripts are ES modules, which Jest's CommonJS transform cannot import,
// so each call runs one in Node and reads its answer back as JSON.
function evaluate<T>(expression: string): T {
  const code = `
    import { plan, ciRequired } from ${JSON.stringify(join(ROOT, 'scripts/ci-required.mjs'))};
    import { ciAreas } from ${JSON.stringify(join(ROOT, 'scripts/ci-areas.mjs'))};
    const root = ${JSON.stringify(ROOT)};
    process.stdout.write(JSON.stringify(${expression}));
  `;
  return JSON.parse(
    execFileSync('node', ['--input-type=module', '-e', code], {
      encoding: 'utf8',
      env: gitFreeEnv(),
    })
  ) as T;
}

function reaches(paths: string[]): boolean {
  return evaluate(
    `plan({ event: 'pull_request', author: 'someone', paths: ${JSON.stringify(paths)}, areas: ciAreas({ paths: ${JSON.stringify(paths)}, root }) }).run['apple-crypto']`
  );
}

describe('Apple crypto job planning', () => {
  it('runs when a digest or seal source changes and not for an unrelated file', () => {
    expect(reaches(['modules/veloqrs/rust/veloq-link/src/digest/apple.rs'])).toBe(true);
    expect(reaches(['modules/veloqrs/rust/veloqrs/src/persistence/seal/aead.rs'])).toBe(true);
    expect(reaches(['modules/veloqrs/rust/Cargo.lock'])).toBe(true);
    expect(reaches(['modules/veloqrs/rust/veloq-link/swift/AesGcm.swift'])).toBe(true);
    expect(reaches(['modules/veloqrs/rust/veloq-link/src/aes_gcm.rs'])).toBe(true);
    expect(reaches(['modules/veloqrs/rust/veloq-link/build.rs'])).toBe(true);
    expect(reaches(['modules/veloqrs/rust/veloqrs/src/persistence/screens.rs'])).toBe(false);
    expect(reaches(['src/app/index.tsx'])).toBe(false);
  });

  it('runs when the paths were not read, and when the workflow itself changes', () => {
    expect(evaluate(`plan({ event: 'pull_request', author: 'someone' }).run['apple-crypto']`)).toBe(
      true
    );
    expect(reaches(['.github/workflows/test.yml'])).toBe(true);
  });

  it('fails CI Required when the job is skipped while its area is reached', () => {
    const failures: string[] = evaluate(`ciRequired({
      changes: 'success',
      areas: { appleCrypto: true },
      results: { 'apple-crypto': 'skipped' },
    })`);
    expect(failures.join('\n')).toContain('apple-crypto was skipped');
  });

  it('is a job on an Apple runner that CI Required waits on and reads', () => {
    const yml = readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8');
    expect(yml).toMatch(/\n  apple-crypto:\n[\s\S]*?runs-on: macos-/);
    expect(yml).toMatch(/apple-crypto\]?\s*\n\s+if: always/);
    expect(yml).toMatch(/ci-required:[\s\S]*?needs:[\s\S]*?apple-crypto\]/);
    expect(yml).toContain('APPLE_CRYPTO: ${{ needs.apple-crypto.result }}');
    expect(yml).toContain('cargo test -p veloq-link digest');
    expect(yml).toContain('cargo test -p veloq-unseal --lib');
  });

  describe('a push of several commits', () => {
    const scratch: string[] = [];
    afterAll(() => {
      for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
    });

    function commitFile(dir: string, path: string, text: string): string {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
      runGit(['add', '-A'], dir);
      runGit(['commit', '-q', '-m', path], dir);
      return runGit(['rev-parse', 'HEAD'], dir).trim();
    }

    function planPush(before: (base: string) => string): boolean {
      const dir = mkdtempSync(join(tmpdir(), 'apple-crypto-'));
      scratch.push(dir);
      initFixtureRepo(dir);
      const base = commitFile(dir, 'README.md', 'base\n');
      commitFile(dir, 'modules/veloqrs/rust/veloq-link/src/digest/apple.rs', '// digest\n');
      commitFile(dir, 'docs/page.md', 'docs\n');
      const out = execFileSync('node', [join(ROOT, 'scripts/ci-required.mjs'), 'plan'], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...gitFreeEnv(), EVENT: 'push', BEFORE: before(base), GITHUB_OUTPUT: '' },
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const line = out.split('\n').find((l) => l.startsWith('run='));
      return JSON.parse((line ?? 'run={}').slice(4))['apple-crypto'];
    }

    it('runs the job when an earlier commit of the push touched the digest', () => {
      expect(planPush((base) => base)).toBe(true);
    });

    it('runs the job when the earlier sha is all zeros or not in the clone', () => {
      expect(planPush(() => '0'.repeat(40))).toBe(true);
      expect(planPush(() => 'f'.repeat(40))).toBe(true);
    });
  });
});
