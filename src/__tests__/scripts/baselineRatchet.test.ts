/**
 * Scenario: a build beats a per-file baseline, then a later build returns to the old count.
 * Expected behaviour: a landing or a job's check passes the beaten count, `--lower` writes the
 * lower count down and drops a row the tree no longer holds, and the old count is then refused.
 * The commit hook and the daily run stay strict.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { fileText, removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const RATCHET = resolve(__dirname, '../../../scripts/lib/baselineRatchet.mjs');

afterAll(removeTrees);

const HARNESS = `
import { fileCountRatchet } from ${JSON.stringify(RATCHET)};
const counts = JSON.parse(process.env.COUNTS);
process.exit(fileCountRatchet({
  counts,
  baselineFile: process.env.BASELINE,
  label: 'sample',
  writeCommand: 'write',
}));
`;

function fixture(baseline: Record<string, number>) {
  const root = writeTree(
    { 'harness.mjs': HARNESS, 'baseline.json': JSON.stringify(baseline) },
    { prefix: 'ratchet-', repo: false }
  );
  const baselineFile = `${root}/baseline.json`;
  const run = (
    counts: Record<string, number>,
    args: string[] = [],
    env: Record<string, string> = {}
  ) =>
    runScript(`${root}/harness.mjs`, args, {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'test',
        COUNTS: JSON.stringify(counts),
        BASELINE: baselineFile,
        ...env,
      },
    });
  return { run, read: () => JSON.parse(fileText(baselineFile)), baselineFile };
}

describe('fileCountRatchet', () => {
  it('refuses a beaten count in the commit hook and the daily run', () => {
    const { run } = fixture({ 'a.ts': 5 });
    expect(run({ 'a.ts': 3 }).status).toBe(1);
  });

  it('passes a beaten count in a landing and in a job check', () => {
    const { run } = fixture({ 'a.ts': 5 });
    expect(run({ 'a.ts': 3 }, [], { VELOQ_LAND_BASE: 'abc' }).status).toBe(0);
    expect(run({ 'a.ts': 3 }, [], { VELOQ_JOB_GATE: '1' }).status).toBe(0);
  });

  it('still refuses a count above its baseline in a landing', () => {
    const { run } = fixture({ 'a.ts': 3 });
    expect(run({ 'a.ts': 4 }, [], { VELOQ_LAND_BASE: 'abc' }).status).toBe(1);
  });

  it('lowers a beaten count, drops a row the tree lost and leaves a count above its row', () => {
    const { run, read, baselineFile } = fixture({ 'a.ts': 5, 'b.ts': 3, 'c.ts': 2 });
    const result = run({ 'a.ts': 3, 'b.ts': 4 }, ['--lower']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(baselineFile);
    expect(read()).toEqual({ 'a.ts': 3, 'b.ts': 3 });
  });

  it('refuses the next build that returns to the old count', () => {
    const { run } = fixture({ 'a.ts': 5 });
    run({ 'a.ts': 3 }, ['--lower']);
    expect(run({ 'a.ts': 5 }, [], { VELOQ_LAND_BASE: 'abc' }).status).toBe(1);
  });

  it('writes nothing and names nothing when no count is beaten', () => {
    const { run, baselineFile } = fixture({ 'a.ts': 5 });
    writeFileSync(baselineFile, '{"a.ts":5}');
    const result = run({ 'a.ts': 5 }, ['--lower']);
    expect(result.stdout).toBe('');
    expect(fileText(baselineFile)).toBe('{"a.ts":5}');
  });
});
