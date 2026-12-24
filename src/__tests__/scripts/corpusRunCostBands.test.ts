/**
 * Scenario: the warm-add budget, the attach band and the lifecycle band are
 * wall-clock gates that only mean something on the corpus machine, so the
 * corpus run is the one lane that runs them. A run that leaves one out lets a
 * per-activity slowdown through every landing.
 *
 * Expected behaviour: the corpus run invokes all three in release with the
 * corpus root set, reports each one's verdict, and exits non-zero when any
 * band fails or ran no test, `--rebase` or not, since a rebase only ever
 * rewrites a digest golden.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileText } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../modules/veloqrs/rust/tracematch/scripts/corpus_run.sh');

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

// Records every invocation, passes the lab, echoes the golden back as the
// digest gate's record, and fails whichever test target STUB_FAIL names.
const STUB_CARGO = `#!/usr/bin/env bash
echo "$* | TRACEMATCH_CORPUS=\${TRACEMATCH_CORPUS:-}" >> "$STUB_LOG"
[ "$1" = test ] || exit 0
target=""
prev=""
for arg in "$@"; do
  [ "$prev" = --test ] && target="$arg"
  prev="$arg"
done
if [ -n "\${TRACEMATCH_BITWISE_RECORD:-}" ]; then
  cp "$STUB_GOLDEN" "$TRACEMATCH_BITWISE_RECORD"
fi
if [ "$target" = "\${STUB_FAIL:-}" ]; then
  echo "cost regression against the recorded baseline:"
  exit 101
fi
if [ "$target" = "\${STUB_EMPTY:-}" ]; then
  echo "running 0 tests"
  echo "test result: ok. 0 passed; 0 failed; 0 ignored"
  exit 0
fi
echo "running 1 test"
echo "cost baselines within band: perf_stub_ms 1"
exit 0
`;

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'corpus-run-'));
  roots.push(root);
  const corpus = join(root, 'corpus');
  mkdirSync(join(corpus, 'fullcorpus'), { recursive: true });
  writeFileSync(join(corpus, 'fullcorpus', 'ride.gpx'), '<gpx></gpx>');
  const golden = join(corpus, 'fullcorpus', '_bitwise_golden.txt');
  writeFileSync(golden, 'A stub 0\nperf_stub_ms 1\n');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'cargo'), STUB_CARGO);
  chmodSync(join(bin, 'cargo'), 0o755);
  return { root, corpus, bin, golden, log: join(root, 'cargo.log') };
}

function run(fail = '', extra: string[] = [], empty = '') {
  const f = fixture();
  const result = spawnSync(
    'bash',
    [SCRIPT, '--corpus', f.corpus, '--out', join(f.root, 'out'), '--no-geolife', ...extra],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${f.bin}:${process.env.PATH}`,
        STUB_LOG: f.log,
        STUB_GOLDEN: f.golden,
        STUB_FAIL: fail,
        STUB_EMPTY: empty,
        TRACEMATCH_CORPUS: '',
      },
    }
  );
  const calls = fileText(f.log).trim().split('\n');
  return { ...result, calls, corpus: f.corpus };
}

it.each(['drip_budget', 'attach_cost_band', 'lifecycle_cost_band'])(
  'fails the run when %s fails its band',
  (target) => {
    const { status, stdout } = run(target);
    expect(status).not.toBe(0);
    expect(stdout).toMatch(new RegExp(`=== band: ${target}[\\s\\S]*?band FAILED`));
  }
);

it('passes every band that ran one test', () => {
  const { status, stdout } = run();
  expect(status).toBe(0);
  expect(stdout).toMatch(/=== band: attach_cost_band[\s\S]*?band passed/);
});

it('fails the run when a band ran 0 tests, though cargo exited 0', () => {
  const { status, stdout } = run('', [], 'attach_cost_band');
  expect(status).not.toBe(0);
  expect(stdout).toMatch(/=== band: attach_cost_band[\s\S]*?band FAILED/);
});
