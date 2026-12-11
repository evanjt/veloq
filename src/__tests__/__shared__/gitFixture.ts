/**
 * Shell out to git without inheriting the hook's git environment.
 *
 * `.husky/pre-commit` runs the gates from git, and git exports `GIT_DIR`,
 * `GIT_INDEX_FILE` and `GIT_WORK_TREE` to whatever it runs. Those beat `cwd`,
 * so a `git add -A` meant for a temporary fixture stages the fixture into the
 * repository's own index and marks every real file deleted. That is how a
 * commit of two files came out as 2,023 files changed.
 */

import { execFileSync } from 'node:child_process';

/** The variables git hands a hook, all of which override `cwd`. */
const INHERITED = [
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_WORK_TREE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_COMMON_DIR',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_PREFIX',
  'GIT_CEILING_DIRECTORIES',
  'GIT_REFLOG_ACTION',
];

/**
 * An identity for the fixture's own commits. A machine with no global
 * `user.name` refuses to commit at all, which is every CI runner, and the
 * failure names the identity rather than the fixture.
 */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'veloq fixture',
  GIT_AUTHOR_EMAIL: 'fixture@veloq.invalid',
  GIT_COMMITTER_NAME: 'veloq fixture',
  GIT_COMMITTER_EMAIL: 'fixture@veloq.invalid',
  // A fixed time, so two fixtures with the same files commit to the same id
  // however far apart they are made.
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};

/**
 * The session's own switches: `VELOQ_SKIP_GATES`, the lock-held markers, the
 * merge base. A fixture that inherits one runs the scripts under test as the
 * calling session asked, so a `VELOQ_SKIP_GATES=tsc` commit skipped `tsc`
 * inside the very fixture that asserts nothing is skipped. A fixture that
 * means one sets it after this call.
 */
const SESSION_SWITCH = /^VELOQ_/;

/**
 * A fixture's commits are never signed. A machine with `commit.gpgsign=true`
 * would otherwise ask for a key on every fixture commit and fail them all.
 */
const UNSIGNED = {
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
};

/** `process.env` with every inherited git pointer and session switch removed. */
export function gitFreeEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, ...IDENTITY, ...UNSIGNED };
  for (const key of INHERITED) delete env[key];
  for (const key of Object.keys(env)) if (SESSION_SWITCH.test(key)) delete env[key];
  return env;
}

/** Run git against `cwd` and nothing else. */
export function runGit(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, env: gitFreeEnv(), encoding: 'utf8' });
}

/** A temporary repository holding whatever is already in `root`. */
export function initFixtureRepo(root: string): void {
  runGit(['init', '-q'], root);
  runGit(['add', '-A'], root);
}
