/**
 * Scenario: parallel builds each add keys to the same locale object and a text
 * merge conflicts on the shared insertion point.
 *
 * Expected behaviour: the driver takes the union, takes a one-sided change,
 * keeps a one-sided delete, and exits non-zero without touching this side when
 * both changed one key differently. Registered drivers hold no absolute path.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';
import { fileText } from '../__shared__/scriptFixture';

const REPO = resolve(__dirname, '../../..');
const DRIVER = join(REPO, 'scripts/merge-locale-json.mjs');
const INSTALL = join(REPO, 'scripts/install-merge-drivers.mjs');

const boxes: string[] = [];
afterAll(() => {
  for (const box of boxes) rmSync(box, { recursive: true, force: true });
});
const box = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'locale-merge-')));
  boxes.push(dir);
  return dir;
};

function drive(base: unknown, ours: unknown, theirs: unknown) {
  const dir = box();
  const text = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
  writeFileSync(join(dir, 'base'), text(base));
  writeFileSync(join(dir, 'ours'), text(ours));
  writeFileSync(join(dir, 'theirs'), text(theirs));
  const r = spawnSync('node', [DRIVER, join(dir, 'base'), join(dir, 'ours'), join(dir, 'theirs')], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  const merged = fileText(join(dir, 'ours'));
  return { status: r.status, merged, ours: text(ours) };
}

describe('locale json merge driver', () => {
  it('merges different keys added under one object to the union, in order', () => {
    const base = { a: { one: '1', three: '3' } };
    const r = drive(
      base,
      { a: { one: '1', two: '2', three: '3' } },
      { a: { one: '1', three: '3', four: '4' } }
    );
    expect(r.status).toBe(0);
    expect(r.merged).toBe(
      JSON.stringify({ a: { one: '1', two: '2', three: '3', four: '4' } }, null, 2) + '\n'
    );
  });

  it('takes the change one side made and the delete one side made', () => {
    const base = { x: 'old', y: 'keep', z: 'gone' };
    const r = drive(base, { x: 'old', y: 'keep', z: 'gone' }, { x: 'new', y: 'keep' });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.merged)).toEqual({ x: 'new', y: 'keep' });
  });

  it('exits non-zero and leaves this side alone when both change a key differently', () => {
    const r = drive({ x: 'old' }, { x: 'mine' }, { x: 'theirs' });
    expect(r.status).not.toBe(0);
    expect(r.merged).toBe(r.ours);
  });

  it('unions a list of names, as the connect namespace file is', () => {
    const r = drive(['a', 'b'], ['a', 'b', 'c'], ['a', 'd', 'b']);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.merged)).toEqual(['a', 'd', 'b', 'c']);
  });
});

describe('merge driver registration', () => {
  it('registers every driver without an absolute path', () => {
    const dir = box();
    runGit(['init', '-q'], dir);
    const r = spawnSync('node', [INSTALL], { cwd: dir, encoding: 'utf8', env: gitFreeEnv() });
    expect(r.status).toBe(0);
    const config = runGit(['config', '--get-regexp', '^merge\\..*\\.driver$'], dir);
    const lines = config.trim().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) expect(line).not.toMatch(/(^|\s|')\//);
  });
});
