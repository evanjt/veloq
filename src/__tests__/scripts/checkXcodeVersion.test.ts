/**
 * Scenario: the iOS build pins one Xcode version, and the runner may carry a
 * different one than the step that selected it asked for.
 * Expected behaviour: the check passes only when `xcodebuild -version` reports
 * the pinned version, matching whole components, and the iOS workflow sets
 * that pin once and runs the check after selecting Xcode.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const yaml = require('js-yaml') as { load: (source: string) => unknown };

const SCRIPT = resolve(__dirname, '../../../scripts/check-xcode-version.mjs');
const APPLE_CRYPTO = resolve(__dirname, '../../../scripts/check-apple-crypto.mjs');
const WORKFLOW = resolve(__dirname, '../../../.github/workflows/build-ios.yml');

function check(expected: string, stdin: string) {
  return spawnSync('node', [SCRIPT, expected], { input: stdin, encoding: 'utf8' });
}

describe('check-xcode-version', () => {
  it('passes when the reported version is the pinned one', () => {
    expect(check('27.1', 'Xcode 27.1\nBuild version 18A100\n').status).toBe(0);
  });

  it('accepts a patch release of the pinned version', () => {
    expect(check('26.2', 'Xcode 26.2.1\nBuild version 17C53\n').status).toBe(0);
  });

  it('fails when the reported version differs', () => {
    const result = check('27.1', 'Xcode 26.2\nBuild version 17C52\n');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('27.1');
    expect(result.stderr).toContain('26.2');
  });

  it('does not take 27.10 for 27.1', () => {
    expect(check('27.1', 'Xcode 27.10\n').status).toBe(1);
  });

  it('fails on empty or unreadable output', () => {
    expect(check('27.1', '').status).toBe(1);
    expect(check('27.1', 'xcode-select: error: no developer tools\n').status).toBe(1);
  });
});

describe('build-ios.yml Xcode pin', () => {
  interface Step {
    name?: string;
    uses?: string;
    run?: string;
    with?: Record<string, string>;
  }
  const isSelect = (step: Step) => step.uses?.startsWith('maxim-lobanov/setup-xcode') ?? false;
  const workflow = yaml.load(readFileSync(WORKFLOW, 'utf8')) as {
    jobs: Record<string, { env?: Record<string, unknown>; steps: Step[] }>;
  };
  const jobs = Object.values(workflow.jobs).filter((job) => job.steps.some(isSelect));

  it('sets the version once and selects it from that setting', () => {
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) {
      expect(String(job.env?.XCODE_VERSION)).toMatch(/^\d+\.\d+$/);
      for (const step of job.steps.filter(isSelect)) {
        expect(step.with?.['xcode-version']).toBe('${{ env.XCODE_VERSION }}');
      }
    }
  });

  it('checks the selected version straight after selecting it', () => {
    for (const job of jobs) {
      const select = job.steps.findIndex(isSelect);
      expect(job.steps[select + 1]?.run).toContain('check-xcode-version.mjs "$XCODE_VERSION"');
    }
  });
});

/**
 * Scenario: an Apple build that declares a CommonCrypto GCM call from the private
 * header links symbols the store may refuse at upload.
 * Expected behaviour: the check exits 1 naming each first-party source that
 * mentions a CCCryptorGCM symbol or the private header, and exits 0 otherwise.
 */
function checkSources(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'apple-crypto-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      const full = join(root, path);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, text);
    }
    return spawnSync('node', [APPLE_CRYPTO, '--sources', root], { encoding: 'utf8' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('check-apple-crypto sources', () => {
  it('fails when Rust declares a CommonCrypto GCM call', () => {
    const result = checkSources({
      'seal/aead/apple.rs': 'unsafe extern "C" { fn CCCryptorGCMOneshotEncrypt(); }\n',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('seal/aead/apple.rs');
    expect(result.stderr).toContain('CCCryptorGCMOneshotEncrypt');
  });

  it('fails on the private header in Swift and Objective-C', () => {
    expect(checkSources({ 'bridge.swift': '// follows CommonCryptorSPI.h\n' }).status).toBe(1);
    expect(
      checkSources({ 'bridge.m': '#include <CommonCrypto/CommonCryptorSPI.h>\n' }).status
    ).toBe(1);
  });

  it('fails on the incremental GCM calls', () => {
    expect(checkSources({ 'x.h': 'int CCCryptorGCMFinal(void);\n' }).status).toBe(1);
  });

  it('passes a tree that uses CryptoKit', () => {
    const result = checkSources({
      'bridge.swift': 'import CryptoKit\nlet _ = AES.GCM.self\n',
      'apple.rs': 'extern "C" { fn veloq_aes_gcm_seal(); }\n',
    });
    expect(result.status).toBe(0);
  });

  it('ignores vendored and build output directories', () => {
    expect(checkSources({ 'vendor/dep/x.rs': 'CCCryptorGCMOneshotEncrypt\n' }).status).toBe(0);
    expect(checkSources({ 'target/debug/x.rs': 'CCCryptorGCMOneshotEncrypt\n' }).status).toBe(0);
  });
});
