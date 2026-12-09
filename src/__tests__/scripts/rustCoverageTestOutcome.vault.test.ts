/**
 * Scenario: the nightly Rust Coverage measure runs the vault tests so the
 * floors count the lines they reach, and a vault test that fails must not stop
 * the floors from being reported. The Vault workflow on main is where that
 * failure reads red.
 *
 * Expected behaviour: a failing test the per-push build does not run (ignored
 * without the vault feature, or absent from that build) passes the nightly and
 * is named. A failing test the per-push build runs fails it, in whichever
 * binary it sits. A report that shares no test with the per-push build cannot
 * be read and fails.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(__dirname, '../../../scripts/check-rust-coverage-tests.mjs');

type Run = { status: number; output: string };

function runGate(junit: string, list: string): Run {
  const dir = mkdtempSync(join(tmpdir(), 'rust-coverage-tests-'));
  dirs.push(dir);
  const junitPath = join(dir, 'junit.xml');
  const listPath = join(dir, 'list.json');
  writeFileSync(junitPath, junit);
  writeFileSync(listPath, list);
  try {
    const output = execFileSync('node', [SCRIPT, '--junit', junitPath, '--list', listPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// `cargo nextest list --message-format json`, for the per-push build: the
// `ignored` flag is what separates a vault test from a core one.
const LIST = JSON.stringify({
  'rust-suites': {
    'crate::unit': {
      testcases: {
        tally_totals: { ignored: false },
        settle_pending: { ignored: false },
        vault_check: { ignored: true },
      },
    },
    'crate::flows': {
      testcases: { round_trip: { ignored: false } },
    },
  },
});

// nextest's JUnit: one testcase per test, named and classed by binary id, with
// a failure child when it failed.
const testcase = (binary: string, name: string, failed = false) =>
  failed
    ? `<testcase name="${name}" classname="${binary}" time="0.002"><failure message="x" type="test failure with exit code 101">boom</failure></testcase>`
    : `<testcase name="${name}" classname="${binary}" time="0.002"/>`;

const junit = (...cases: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="nextest-run" tests="${cases.length}">\n<testsuite name="crate::unit">${cases.join('')}</testsuite>\n</testsuites>\n`;

describe('Rust coverage test outcome', () => {
  it('passes when every test passed', () => {
    const { status, output } = runGate(
      junit(testcase('crate::unit', 'tally_totals'), testcase('crate::unit', 'settle_pending')),
      LIST
    );
    expect(status).toBe(0);
    expect(output).toContain('OK');
  });

  it('passes and names a failing vault test that the per-push build ignores', () => {
    const { status, output } = runGate(
      junit(testcase('crate::unit', 'tally_totals'), testcase('crate::unit', 'vault_check', true)),
      LIST
    );
    expect(status).toBe(0);
    expect(output).toContain('vault_check');
  });

  it('passes a failing test that the per-push build does not contain at all', () => {
    const { status, output } = runGate(
      junit(
        testcase('crate::unit', 'tally_totals'),
        testcase('crate::unit', 'only_with_vault', true)
      ),
      LIST
    );
    expect(status).toBe(0);
    expect(output).toContain('only_with_vault');
  });

  it('fails and names a failing core test', () => {
    const { status, output } = runGate(
      junit(
        testcase('crate::unit', 'tally_totals'),
        testcase('crate::unit', 'settle_pending', true),
        testcase('crate::unit', 'vault_check', true)
      ),
      LIST
    );
    expect(status).toBe(1);
    const failures = output.split('Rust coverage tests failed:')[1];
    expect(failures).toContain('crate::unit settle_pending');
    expect(failures).not.toContain('vault_check');
  });

  it('fails a core test that fails in a second binary', () => {
    const report = `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n<testsuite name="crate::flows">${testcase('crate::flows', 'round_trip', true)}</testsuite>\n</testsuites>\n`;
    const { status, output } = runGate(report, LIST);
    expect(status).toBe(1);
    expect(output).toContain('crate::flows round_trip');
  });

  it('fails a report that shares no test with the per-push build', () => {
    const { status } = runGate(junit(testcase('elsewhere::unit', 'unrelated')), LIST);
    expect(status).toBe(1);
  });

  it('fails when the JUnit report is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rust-coverage-tests-'));
    dirs.push(dir);
    const listPath = join(dir, 'list.json');
    writeFileSync(listPath, LIST);
    const { status } = (() => {
      try {
        execFileSync('node', [SCRIPT, '--junit', join(dir, 'missing.xml'), '--list', listPath], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { status: 0 };
      } catch (error) {
        return { status: (error as { status: number }).status };
      }
    })();
    expect(status).toBe(1);
  });
});
