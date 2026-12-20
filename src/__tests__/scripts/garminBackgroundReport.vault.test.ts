/**
 * Scenario: a measured run holds samples for days 0, 1 and 3, and the check was
 * turned off at the end of day 2. Day 2 has no sample. One background check met a
 * 429 with a Retry-After, and an in-app check sits among the rows.
 *
 * Expected behaviour: the report names day 2 as unmeasured, carries the refusal with
 * its Retry-After, counts only background checks, and sets the off day beside the
 * days with the check on.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRIPT = path.resolve(__dirname, '../../../scripts/lib/garmin-background-report.mjs');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 21, 0, 0, 0);

const HEADER = [
  'started_at',
  'took_ms',
  'trigger',
  'outcome',
  'requests',
  'token',
  'refusal_status',
  'refusal_request',
  'retry_after_secs',
  'hold_until',
  'rides_listed',
  'rides_new',
  'rides_posted',
  'fastest_post_secs',
  'slowest_post_secs',
];

type Row = Partial<Record<(typeof HEADER)[number], string | number>>;

function tsv(rows: Row[]): string {
  const lines = rows.map((row) => HEADER.map((name) => String(row[name] ?? '')).join('\t'));
  return `${[HEADER.join('\t'), ...lines].join('\n')}\n`;
}

function sample(
  state: string,
  day: number,
  phase: 'on' | 'off',
  rows: Row[],
  uid: Record<string, number> | null
) {
  const dir = path.join(state, 'samples', `day-${day}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'meta.env'),
    `day=${day}\ntaken_ms=${START + day * DAY}\nphase=${phase}\n`
  );
  fs.writeFileSync(path.join(dir, 'checks.tsv'), tsv(rows));
  if (uid) {
    fs.writeFileSync(
      path.join(dir, 'uid.env'),
      Object.entries(uid)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
    );
  }
}

const CHECKS: Row[] = [
  {
    started_at: START + 1 * HOUR,
    trigger: 'background',
    outcome: 'checked',
    requests: 3,
    token: 'exchanged',
  },
  {
    started_at: START + 2 * HOUR,
    trigger: 'app',
    outcome: 'checked',
    requests: 30,
    token: 'reused',
  },
  {
    started_at: START + 3.5 * HOUR,
    trigger: 'background',
    outcome: 'refused',
    requests: 1,
    token: 'reused',
    refusal_status: 429,
    refusal_request: 'list',
    retry_after_secs: 120,
  },
  {
    started_at: START + 6 * HOUR,
    trigger: 'background',
    outcome: 'checked',
    requests: 2,
    token: 'reused',
    rides_posted: 1,
    fastest_post_secs: 40,
    slowest_post_secs: 40,
  },
  { started_at: START + 9.5 * HOUR, trigger: 'background', outcome: 'held' },
];

function build(rows: Row[]): string {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'garmin-report-'));
  fs.writeFileSync(
    path.join(state, 'run.env'),
    [
      `start_ms=${START}`,
      'serial=emulator-5562',
      'idle_state=forced deep idle',
      'build_stamp=abc123',
      `due_ms=${START + 8 * DAY}`,
      `flip_ms=${START + 2 * DAY}`,
    ].join('\n')
  );
  sample(state, 0, 'on', [], { cpu_ms: 0, job_count: 0 });
  sample(state, 1, 'on', rows, { cpu_ms: 60_000, job_count: 8, net_bytes: 2048, est_mah: 0.5 });
  // The table keeps the newest rows, so a later sample repeats the earlier ones.
  sample(state, 3, 'off', rows, { cpu_ms: 5000, job_count: 0, net_bytes: 0, est_mah: 0.1 });
  return state;
}

function report(state: string): string {
  const out = spawnSync('node', [SCRIPT, state, '--now', String(START + 3.5 * DAY)], {
    encoding: 'utf8',
  });
  expect(out.status).toBe(0);
  return out.stdout;
}

describe('background Garmin report', () => {
  it('names a day with no sample and carries a refusal with its Retry-After', () => {
    const text = report(build(CHECKS));
    expect(text).toMatch(/No sample for day 2/);
    expect(text).toMatch(/\| 2026-12-21T03:30:00Z \| 429 \| list \| 120 s \|/);
  });

  it('counts background checks once each, with their gaps and daily figures', () => {
    const text = report(build(CHECKS));
    expect(text).toMatch(/Background checks recorded: 4\b/);
    expect(text).toMatch(/Gaps between them: 3, shortest 2\.50 h, median 2\.50 h, longest 3\.50 h/);
    expect(text).toMatch(/2 inside, 0 shorter, 1 longer/);
    expect(text).toMatch(/\| 0 \| 4 \| 6 \| 1 \| 1 \| 1 \|/);
    expect(text).toMatch(/\| 2026-12-21T06:00:00Z \| 1 \| 40 s \| 40 s \|/);
  });

  it('sets the off day beside the days with the check on', () => {
    const text = report(build(CHECKS));
    expect(text).toMatch(/\| on \| day 1 \| 60\.0 s \|/);
    expect(text).toMatch(/\| off \| day 3 \| 5\.0 s \|/);
  });

  it('says none in N requests when no check was refused, and names a week with no rides', () => {
    const calm = CHECKS.filter((row) => row.refusal_status === undefined).map((row) => ({
      ...row,
      rides_posted: undefined,
    }));
    const text = report(build(calm));
    expect(text).toMatch(/None in 5 requests/);
    expect(text).toMatch(/No ride was posted/);
  });

  it('reads the app uid figures out of a batterystats dump, and no other uid', () => {
    const dump = [
      '  u0a999:',
      '    Mobile network: 900B received, 0B sent (packets 1 received, 0 sent)',
      '    Total cpu time: u=9s 0ms s=9s 0ms',
      '  u0a123:',
      '    Wake lock *job*/@ns@pkg/Service: 1s 625ms partial (1 times) max=1625 actual=1625, 1s 625ms background partial (1 times) max=1625 realtime',
      '    Wake lock Held realtime',
      '    Job @ns@pkg/Service: 1s 618ms realtime (2 times), 1s 618ms background (2 times)',
      '    Job Completions @ns@pkg/Service: canceled(1x)',
      '    Wi-Fi network: 2.0KB received, 1.0KB sent (packets 4 received, 3 sent)',
      '    Total cpu time: u=2s 19ms s=1m 2s 541ms ',
      '  Estimated power use (mAh):',
      '    UID u0a123: 0.5 ( cpu=0.5 )',
      '    UID u0a999: 7.0 ( cpu=7.0 )',
      '',
    ].join('\n');
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'garmin-bs-')),
      'batterystats.txt'
    );
    fs.writeFileSync(file, dump);
    const out = spawnSync('node', [SCRIPT, '--batterystats', file, 'u0a123'], { encoding: 'utf8' });
    expect(out.status).toBe(0);
    expect(out.stdout.trim().split('\n')).toEqual([
      'cpu_ms=64560',
      'wakelock_ms=1625',
      'job_count=2',
      'job_ms=1618',
      'net_bytes=3072',
      'est_mah=0.5000',
    ]);
  });

  it('keeps a run forced at the start out of the gaps and the daily counts', () => {
    const rows = [
      {
        started_at: START + 60_000,
        trigger: 'background',
        outcome: 'checked',
        requests: 2,
        token: 'exchanged',
      },
      ...CHECKS,
    ];
    const state = build(rows);
    fs.appendFileSync(path.join(state, 'run.env'), `\nforced_ms=${START + 59_000},\n`);
    const text = report(state);
    expect(text).toMatch(/Runs forced at the start/);
    expect(text).toMatch(/Background checks recorded: 4\b/);
    expect(text).toMatch(/Gaps between them: 3, shortest 2\.50 h/);
  });
});
