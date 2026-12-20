#!/usr/bin/env node
// Read the files the background Garmin measurement collected and print its report.
//
//   node scripts/lib/garmin-background-report.mjs STATE_DIR [--now EPOCH_MS]
//   node scripts/lib/garmin-background-report.mjs --batterystats FILE UID_OR_PACKAGE
//
// The state directory is the one `scripts/measure-garmin-background.sh` writes:
//
//   run.env                  start_ms, serial, idle_state, build_stamp, due_ms, flip_ms, ended_ms,
//                            forced_ms (the times the job was run by hand at the start, comma separated)
//   samples/day-N/meta.env   day=N, taken_ms, phase=on|off
//   samples/day-N/checks.tsv the app's garmin_checks rows, one header line, tab separated
//   samples/day-N/uid.env    the app uid's figures since the last batterystats reset
//
// A day with no sample is named, never filled in: a host restart ends the run
// without a message, and a report that stretched what it holds to a week would
// hide it.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ASKED_MIN_GAP = 2 * HOUR;
const ASKED_MAX_GAP = 3 * HOUR;

const FIGURES = [
  ['cpu_ms', 'CPU time', (v) => `${(v / 1000).toFixed(1)} s`],
  ['wakelock_ms', 'Wakelock time', (v) => `${(v / 1000).toFixed(1)} s`],
  ['job_count', 'Jobs run', (v) => `${v}`],
  ['job_ms', 'Job time', (v) => `${(v / 1000).toFixed(1)} s`],
  ['net_bytes', 'Network', (v) => `${(v / 1024).toFixed(1)} KiB`],
  ['est_mah', 'Estimated mAh', (v) => v.toFixed(3)],
];

/** `KEY=value` lines to an object, ignoring blanks and comments. */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (match) out[match[1]] = match[2];
  }
  return out;
}

const number = (value) => {
  if (value === undefined || value === null || value === '' || value === 'NULL') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** The rows of a `checks.tsv`, keyed by its header line. */
export function parseChecks(text) {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  if (lines.length < 2) return [];
  const header = lines[0].split('\t');
  return lines.slice(1).map((line) => {
    const cells = line.split('\t');
    const row = {};
    header.forEach((name, i) => {
      row[name] = cells[i] === undefined || cells[i] === '' ? null : cells[i];
    });
    return {
      startedMs: number(row.started_at),
      tookMs: number(row.took_ms),
      trigger: row.trigger,
      outcome: row.outcome,
      requests: number(row.requests) ?? 0,
      token: row.token,
      refusalStatus: number(row.refusal_status),
      refusalRequest: row.refusal_request,
      retryAfterSecs: number(row.retry_after_secs),
      ridesNew: number(row.rides_new) ?? 0,
      ridesPosted: number(row.rides_posted) ?? 0,
      fastestPostSecs: number(row.fastest_post_secs),
      slowestPostSecs: number(row.slowest_post_secs),
    };
  });
}

/** Read the state directory into the plain input `buildReport` takes. */
export function readState(dir, nowMs = Date.now()) {
  const runFile = join(dir, 'run.env');
  const run = existsSync(runFile) ? parseEnv(readFileSync(runFile, 'utf8')) : {};
  const samples = [];
  const root = join(dir, 'samples');
  const names = existsSync(root) ? readdirSync(root).filter((n) => /^day-\d+$/.test(n)) : [];
  for (const name of names) {
    const at = join(root, name);
    const metaFile = join(at, 'meta.env');
    if (!existsSync(metaFile)) continue;
    const meta = parseEnv(readFileSync(metaFile, 'utf8'));
    const checksFile = join(at, 'checks.tsv');
    const uidFile = join(at, 'uid.env');
    samples.push({
      day: number(meta.day),
      takenMs: number(meta.taken_ms),
      phase: meta.phase === 'off' ? 'off' : 'on',
      checks: existsSync(checksFile) ? parseChecks(readFileSync(checksFile, 'utf8')) : [],
      uid: existsSync(uidFile) ? parseEnv(readFileSync(uidFile, 'utf8')) : null,
    });
  }
  samples.sort((a, b) => a.day - b.day);
  return {
    run: {
      startMs: number(run.start_ms),
      serial: run.serial ?? null,
      idleState: run.idle_state ?? null,
      buildStamp: run.build_stamp ?? null,
      dueMs: number(run.due_ms),
      flipMs: number(run.flip_ms),
      endedMs: number(run.ended_ms),
      forcedMs: (run.forced_ms ?? '')
        .split(',')
        .map(number)
        .filter((ms) => ms !== null),
    },
    samples,
    nowMs,
  };
}

const iso = (ms) =>
  ms === null || ms === undefined
    ? 'unknown'
    : new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const hours = (ms) => (ms === null ? 'none' : `${(ms / HOUR).toFixed(2)} h`);

/** The window after a forced run in which a row is that run's, not the schedule's. */
const PROBE_WINDOW = 10 * 60_000;

const isProbe = (run, row) =>
  run.forcedMs.some((at) => row.startedMs >= at && row.startedMs < at + PROBE_WINDOW);

/**
 * Every background check across the samples, once each. The table keeps the
 * newest rows, so successive samples overlap and a row is told apart by its
 * start time.
 */
function backgroundChecks(samples) {
  const seen = new Map();
  for (const sample of samples) {
    for (const row of sample.checks) {
      if (row.trigger === 'background' && row.startedMs !== null) seen.set(row.startedMs, row);
    }
  }
  return [...seen.values()].sort((a, b) => a.startedMs - b.startedMs);
}

/** The days between the start and the later of the last sample and now, that no sample covers. */
export function missingDays(run, samples, nowMs) {
  if (run.startMs === null) return [];
  const have = new Set(samples.map((s) => s.day));
  const elapsed = Math.min(8, Math.floor((nowMs - run.startMs) / DAY));
  const last = Math.max(elapsed, ...samples.map((s) => s.day), 0);
  const missing = [];
  for (let day = 0; day <= last; day++) if (!have.has(day)) missing.push(day);
  return missing;
}

/** What the app uid used in each sample, as the change since the last sample on the same reset. */
function usage(samples) {
  const rows = [];
  let previous = null;
  for (const sample of samples) {
    if (!sample.uid) {
      rows.push({ day: sample.day, phase: sample.phase, figures: null, span: 0 });
      continue;
    }
    const figures = {};
    for (const [key] of FIGURES) {
      const now = number(sample.uid[key]);
      figures[key] = now;
    }
    const sameReset = previous && previous.phase === sample.phase;
    const span = sameReset
      ? sample.day - previous.day
      : sample.day === 0
        ? 0
        : sample.phase === 'off'
          ? 1
          : sample.day;
    const delta = {};
    for (const [key] of FIGURES) {
      const now = figures[key];
      const before = sameReset ? number(previous.uid[key]) : 0;
      delta[key] = now === null || before === null ? null : Math.max(0, now - before);
    }
    rows.push({ day: sample.day, phase: sample.phase, figures: delta, span });
    previous = sample;
  }
  return rows;
}

/** The report as markdown, from what `readState` returns. Pure. */
export function buildReport({ run, samples, nowMs }) {
  const lines = [];
  const all = backgroundChecks(samples);
  // A run forced by hand at the start proves the job works with the app closed.
  // The system did not choose its time, so it is out of the gaps and the daily counts.
  const probes = all.filter((row) => isProbe(run, row));
  const checks = all.filter((row) => !isProbe(run, row));
  const onChecks =
    run.flipMs === null ? checks : checks.filter((row) => row.startedMs < run.flipMs);
  const missing = missingDays(run, samples, nowMs);

  lines.push('# Background Garmin check, measured run', '');
  lines.push(`- Started: ${iso(run.startMs)}`);
  lines.push(`- Emulator: ${run.serial ?? 'unknown'}`);
  lines.push(`- Idle state: ${run.idleState ?? 'unknown'}`);
  lines.push(`- Build: ${run.buildStamp ?? 'unknown'}`);
  lines.push(`- Check turned off: ${run.flipMs === null ? 'not yet' : iso(run.flipMs)}`);
  lines.push(`- Report due: ${iso(run.dueMs)}`);
  lines.push(`- Samples: days ${samples.map((s) => s.day).join(', ') || 'none'}`);
  if (missing.length > 0) {
    lines.push(
      `- **No sample for day ${missing.join(', day ')}.** A host restart ends the run silently, so read these days as unmeasured.`
    );
  }
  lines.push('');

  lines.push('## Checks', '');
  if (onChecks.length === 0) {
    lines.push('No background check has a record yet.', '');
  } else {
    const gaps = [];
    for (let i = 1; i < onChecks.length; i++)
      gaps.push(onChecks[i].startedMs - onChecks[i - 1].startedMs);
    const inside = gaps.filter((g) => g >= ASKED_MIN_GAP && g <= ASKED_MAX_GAP).length;
    const shorter = gaps.filter((g) => g < ASKED_MIN_GAP).length;
    const longer = gaps.filter((g) => g > ASKED_MAX_GAP).length;
    lines.push(`- Background checks recorded: ${onChecks.length}`);
    lines.push(
      `- Gaps between them: ${gaps.length}, shortest ${hours(gaps.length ? Math.min(...gaps) : null)}, median ${hours(median(gaps))}, longest ${hours(gaps.length ? Math.max(...gaps) : null)}`
    );
    lines.push(
      `- Against the 2 to 3 hours asked: ${inside} inside, ${shorter} shorter, ${longer} longer`
    );
    const byOutcome = {};
    for (const row of onChecks) byOutcome[row.outcome] = (byOutcome[row.outcome] ?? 0) + 1;
    lines.push(
      `- Outcomes: ${Object.entries(byOutcome)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}`
    );
    lines.push('');

    lines.push(
      '| Day | Checks | Requests | Token exchanges | Refusals | Posted |',
      '|---|---|---|---|---|---|'
    );
    const days = new Map();
    for (const row of onChecks) {
      const day = Math.floor((row.startedMs - run.startMs) / DAY);
      const entry = days.get(day) ?? {
        checks: 0,
        requests: 0,
        exchanges: 0,
        refusals: 0,
        posted: 0,
      };
      entry.checks += 1;
      entry.requests += row.requests;
      entry.exchanges += row.token === 'exchanged' ? 1 : 0;
      entry.refusals += row.refusalStatus === null ? 0 : 1;
      entry.posted += row.ridesPosted;
      days.set(day, entry);
    }
    for (const day of [...days.keys()].sort((a, b) => a - b)) {
      const e = days.get(day);
      lines.push(
        `| ${day} | ${e.checks} | ${e.requests} | ${e.exchanges} | ${e.refusals} | ${e.posted} |`
      );
    }
    lines.push('');
    const total = [...days.values()];
    const count = Math.max(1, total.length);
    const sum = (key) => total.reduce((acc, e) => acc + e[key], 0);
    lines.push(
      `Over ${total.length} day${total.length === 1 ? '' : 's'} with checks: ${(sum('checks') / count).toFixed(1)} checks, ${(sum('requests') / count).toFixed(1)} requests and ${(sum('exchanges') / count).toFixed(1)} token exchanges a day.`,
      ''
    );
  }

  if (probes.length > 0) {
    lines.push('## Runs forced at the start', '');
    lines.push('| Time | Outcome | Requests | Token | Refusal |', '|---|---|---|---|---|');
    for (const row of probes) {
      const refusal =
        row.refusalStatus === null
          ? 'none'
          : `${row.refusalStatus} on ${row.refusalRequest ?? 'unknown'}`;
      lines.push(
        `| ${iso(row.startedMs)} | ${row.outcome} | ${row.requests} | ${row.token ?? 'none'} | ${refusal} |`
      );
    }
    lines.push('');
  }

  lines.push('## Refusals', '');
  const refused = all.filter((row) => row.refusalStatus !== null);
  if (refused.length === 0) {
    const requests = all.reduce((acc, row) => acc + row.requests, 0);
    lines.push(`None in ${requests} requests.`, '');
  } else {
    lines.push('| Time | Status | Request | Retry-After |', '|---|---|---|---|');
    for (const row of refused) {
      const retry = row.retryAfterSecs === null ? 'none sent' : `${row.retryAfterSecs} s`;
      lines.push(
        `| ${iso(row.startedMs)} | ${row.refusalStatus} | ${row.refusalRequest ?? 'unknown'} | ${retry} |`
      );
    }
    lines.push('');
  }

  lines.push('## Rides posted', '');
  const posted = checks.filter((row) => row.ridesPosted > 0);
  if (posted.length === 0) {
    lines.push('No ride was posted, so there is no delay from Garmin to the post to report.', '');
  } else {
    lines.push('| Time | Posted | Fastest post | Slowest post |', '|---|---|---|---|');
    for (const row of posted) {
      const secs = (v) => (v === null ? 'unknown' : `${v} s`);
      lines.push(
        `| ${iso(row.startedMs)} | ${row.ridesPosted} | ${secs(row.fastestPostSecs)} | ${secs(row.slowestPostSecs)} |`
      );
    }
    lines.push('');
  }

  lines.push('## App uid, check on beside check off', '');
  lines.push(
    'An emulator has no battery, so the mAh is the power profile estimate and the other columns come first.',
    ''
  );
  const rows = usage(samples);
  const head = FIGURES.map(([, label]) => label);
  lines.push(
    `| Phase | Days | ${head.join(' | ')} |`,
    `|---|---|${head.map(() => '---').join('|')}|`
  );
  for (const row of rows) {
    if (row.day === 0 && row.phase === 'on') continue;
    const label = row.phase === 'off' ? 'off' : 'on';
    const span =
      row.phase === 'off'
        ? `day ${row.day}`
        : row.span > 1
          ? `days ${row.day - row.span + 1} to ${row.day}`
          : `day ${row.day}`;
    if (!row.figures) {
      lines.push(`| ${label} | ${span} | ${FIGURES.map(() => 'no figures').join(' | ')} |`);
      continue;
    }
    const cells = FIGURES.map(([key, , format]) =>
      row.figures[key] === null ? 'n/a' : format(row.figures[key])
    );
    lines.push(`| ${label} | ${span} | ${cells.join(' | ')} |`);
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * The uid's figures out of one `dumpsys batterystats` text, as `KEY=value` lines.
 * `owner` is the label the dump gives the uid, such as `u0a123`.
 *
 * The lines it reads, as the dump writes them for a uid:
 *
 *   Total cpu time: u=2s 866ms s=7s 18ms
 *   Wake lock Name: 85ms partial (1 times) max=132 actual=132, 132ms background partial (1 times) ...
 *   Job @namespace@pkg/Service: 1s 618ms realtime (1 times), 1s 618ms background (1 times)
 *   Mobile network: 120B received, 0B sent (packets 1 received, 0 sent)
 *   Wi-Fi network: 2.5KB received, 1.1KB sent (packets 4 received, 3 sent)
 *   UID u0a123: 0.0299 ( sensors=0.0299 )
 */
export function parseBatterystats(text, owner) {
  const figures = { cpu_ms: 0, wakelock_ms: 0, job_count: 0, job_ms: 0, net_bytes: 0, est_mah: 0 };
  const UNIT_MS = { d: 86_400_000, h: 3_600_000, ms: 1, m: 60_000, s: 1000 };
  const duration = (token) => {
    let ms = 0;
    for (const [, n, unit] of token.matchAll(/(\d+)(d|h|ms|m|s)\b/g))
      ms += Number(n) * UNIT_MS[unit];
    return ms;
  };
  const BYTES = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
  const bytes = (n, unit) => Number(n) * (BYTES[unit.toUpperCase()] ?? 1);
  let inside = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const uid = /^UID (\S+?):? ([\d.]+)/.exec(line);
    if (uid && uid[1] === owner) figures.est_mah = Number(uid[2]);
    const header = /^(u\d+[a-z]+\d+|\d+):$/.exec(line);
    if (header) {
      inside = header[1] === owner;
      continue;
    }
    if (!inside) continue;
    let match;
    if (
      (match = /^(?:Mobile|Wi-Fi) network: ([\d.]+)\s*(\w+) received, ([\d.]+)\s*(\w+) sent/.exec(
        line
      ))
    ) {
      figures.net_bytes += bytes(match[1], match[2]) + bytes(match[3], match[4]);
    } else if ((match = /^Total cpu time: u=(.+?) s=(.+)$/.exec(line))) {
      figures.cpu_ms = duration(match[1]) + duration(match[2]);
    } else if ((match = /^Job (?!Completions)\S+: (.+?) realtime \((\d+) times\)/.exec(line))) {
      figures.job_ms += duration(match[1]);
      figures.job_count += Number(match[2]);
    } else if (
      (match = /^Wake lock .+?: (.+?) (?:partial|full|window|draw) \((\d+) times\)/.exec(line))
    ) {
      figures.wakelock_ms += duration(match[1]);
    }
  }
  return Object.entries(figures)
    .map(([k, v]) => `${k}=${Number.isInteger(v) ? v : v.toFixed(4)}`)
    .join('\n');
}

const args = process.argv.slice(2);
if (import.meta.url === `file://${process.argv[1]}`) {
  if (args[0] === '--batterystats') {
    process.stdout.write(`${parseBatterystats(readFileSync(args[1], 'utf8'), args[2])}\n`);
  } else if (args[0]) {
    const nowAt = args.indexOf('--now');
    const now = nowAt === -1 ? Date.now() : Number(args[nowAt + 1]);
    process.stdout.write(`${buildReport(readState(args[0], now))}\n`);
  } else {
    process.stderr.write('usage: garmin-background-report.mjs STATE_DIR [--now EPOCH_MS]\n');
    process.exit(2);
  }
}
