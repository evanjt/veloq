/**
 * Scenario: the landing regenerates the files in scripts/lib/generated-files.txt, and a merge
 * keeps this side's text of one only when .gitattributes marks it `merge=regenerated`.
 * Expected behaviour: the guard passes when every listed path carries the attribute and names
 * each listed path that does not.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const GUARD = resolve(__dirname, '../../../scripts/check-generated-files.mjs');
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function run(list: string[], attributes: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'generated-files-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  writeFileSync(join(root, 'scripts/lib/generated-files.txt'), `${list.join('\n')}\n`);
  writeFileSync(join(root, '.gitattributes'), `${attributes.join('\n')}\n`);
  runGit(['init', '-q', '-b', 'main'], root);
  const result = spawnSync('node', [GUARD, '--root', root], {
    env: gitFreeEnv(),
    encoding: 'utf8',
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe('regenerated files guard', () => {
  it('passes when every listed path is marked', () => {
    const { status } = run(
      ['gen/a.json', 'gen/b.hpp'],
      ['gen/a.json merge=regenerated', 'gen/b.hpp merge=regenerated']
    );
    expect(status).toBe(0);
  });

  it('names a listed path with no attribute', () => {
    const { status, output } = run(['gen/a.json', 'gen/b.hpp'], ['gen/a.json merge=regenerated']);
    expect(status).toBe(1);
    expect(output).toContain('gen/b.hpp');
    expect(output).not.toContain('gen/a.json  ');
  });

  it('refuses an empty list', () => {
    expect(run([], []).status).toBe(1);
  });
});
