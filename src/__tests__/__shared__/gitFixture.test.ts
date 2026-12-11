/**
 * Scenario: two fixture repositories hold the same files and are committed
 * a second apart, as two trees built one after the other under load are.
 * Anything that hashes a commit id (a submodule's recorded commit) then
 * tells two identical trees apart.
 *
 * Expected behaviour: a fixture commit does not depend on when it is made.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { initFixtureRepo, runGit } from './gitFixture';

function commitAt(date: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-git-fixture-'));
  const saved = { author: process.env.GIT_AUTHOR_DATE, committer: process.env.GIT_COMMITTER_DATE };
  process.env.GIT_AUTHOR_DATE = date;
  process.env.GIT_COMMITTER_DATE = date;
  try {
    fs.writeFileSync(path.join(root, 'a.txt'), 'same\n');
    initFixtureRepo(root);
    runGit(['commit', '-qm', 'fixture'], root);
    return runGit(['rev-parse', 'HEAD'], root).trim();
  } finally {
    if (saved.author === undefined) delete process.env.GIT_AUTHOR_DATE;
    else process.env.GIT_AUTHOR_DATE = saved.author;
    if (saved.committer === undefined) delete process.env.GIT_COMMITTER_DATE;
    else process.env.GIT_COMMITTER_DATE = saved.committer;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('fixture repositories', () => {
  it('commit to the same id whenever they are made', () => {
    expect(commitAt('2026-01-01T00:00:00Z')).toBe(commitAt('2026-01-01T00:00:01Z'));
  });
});
