#!/usr/bin/env node
// Per-flow time and result from a Maestro debug log (maestro.log), so a run cut
// short still yields its finished flows. Maestro logs a missed optional step as
// WARNED and a hard failure as FAILED, and runs the flow's completion hooks
// after a failure, so a flow failed when any FAILED line falls inside it. The
// first failing command and whether the driver timed out (DEADLINE_EXCEEDED)
// are kept.
//
//   node measure/maestro-inventory/flow-times.mjs path/to/maestro.log
import fs from 'node:fs';
const lines = fs.readFileSync(process.argv[2], 'utf8').split('\n');
const secs = (t) => { const [h, m, s] = t.split(':'); return +h * 3600 + +m * 60 + parseFloat(s); };
const flows = [];
let cur = null;
for (const line of lines) {
  const ts = line.match(/^(\d\d:\d\d:\d\d\.\d+)/)?.[1];
  const start = line.match(/Running flow (\S+)/);
  if (start && ts) {
    if (cur) cur.end = secs(ts);
    cur = { flow: start[1], start: secs(ts), last: null, failedStep: null, deadline: false };
    flows.push(cur);
    continue;
  }
  if (!cur) continue;
  if (ts) cur.lastTs = secs(ts);
  if (line.includes('DEADLINE_EXCEEDED')) cur.deadline = true;
  const st = line.match(/TestSuiteInteractor\.runFlow\$lambda[^:]*: (.*) (RUNNING|COMPLETED|FAILED)$/);
  if (st) {
    cur.last = st[2];
    if (st[2] === 'FAILED' && !cur.failedStep) cur.failedStep = st[1];
  }
}
for (const f of flows) {
  let end = f.end ?? f.lastTs;
  // The log carries the time of day only, so a flow that crosses midnight wraps.
  if (end < f.start) end += 86400;
  const done = f.end !== undefined;
  const result = !done ? 'running' : f.failedStep ? (f.deadline ? 'fail-driver' : 'fail') : 'pass';
  console.log([f.flow, result, Math.round(end - f.start), result.startsWith('fail') ? f.failedStep : ''].join('\t'));
}
