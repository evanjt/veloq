#!/usr/bin/env node
// Records one canary run of the core Jest lane and judges the time budget (`lib/jestBudget.mjs`).
// It never fails a landing: any problem is printed and the exit status is 0.
//
// Usage: node scripts/jest-budget.mjs --history FILE --time LANE.time --results JEST.json [--file-item]
//   `--time` is the lane's `wall_seconds cpu_seconds` file, `--results` the file `jest --json
//   --outputFile` wrote, and `--file-item` files the one item through
//   `$VELOQ_FILE_ITEM_COMMAND`, which gets the title as `$1` and the body on stdin.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { judgeBudget, overBudgetItem, slowestFiles } from './lib/jestBudget.mjs';

const argv = process.argv.slice(2);
const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);

try {
  const history = resolve(flag('--history'));
  const [wall, cpu] = readFileSync(resolve(flag('--time')), 'utf8')
    .trim()
    .split(/\s+/)
    .map(Number);
  const results = JSON.parse(readFileSync(resolve(flag('--results')), 'utf8'));
  const files = results.testResults.map((entry) => ({
    file: entry.name.replace(`${process.cwd()}/`, ''),
    seconds: (entry.endTime - entry.startTime) / 1000,
  }));
  const runs = existsSync(history) ? JSON.parse(readFileSync(history, 'utf8')) : [];
  runs.push({ at: new Date().toISOString(), wall, cpu, slowest: slowestFiles(files) });

  const verdict = judgeBudget(runs);
  console.log(
    `jest budget: run ${runs.length}, cpu ${cpu.toFixed(1)}s, wall ${wall.toFixed(1)}s, ` +
      `budget ${verdict.budget === null ? 'not set until 10 runs' : `${verdict.budget.toFixed(1)}s`}`
  );
  console.log(
    `jest budget: slowest ${runs[runs.length - 1].slowest.map((e) => `${e.file} ${e.seconds.toFixed(1)}s`).join(', ')}`
  );
  if (verdict.file) {
    const item = overBudgetItem(runs, verdict);
    console.log(`jest budget: over budget. ${item.title}`);
    // The filing command comes from the environment so this script names no tracker.
    const fileCommand = process.env.VELOQ_FILE_ITEM_COMMAND;
    if (argv.includes('--file-item') && fileCommand) {
      execFileSync('sh', ['-c', fileCommand, 'sh', item.title], {
        input: `${item.body}\n\n**Release.** current: the landing gate slows for every build.\n`,
        stdio: ['pipe', 'inherit', 'inherit'],
      });
    } else if (argv.includes('--file-item')) {
      console.log(
        'jest budget: VELOQ_FILE_ITEM_COMMAND is unset, so the item is printed and not filed'
      );
      console.log(item.body);
    }
    runs[runs.length - 1].filed = true;
  }
  mkdirSync(dirname(history), { recursive: true });
  writeFileSync(history, `${JSON.stringify(runs, null, 2)}\n`);
} catch (error) {
  console.log(`jest budget: not recorded (${error.message})`);
}
