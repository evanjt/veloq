/**
 * Scenario: an npm entry in dependabot.yml points at a directory whose
 * manifest has no lockfile and only `*` ranges. Dependabot has nothing to bump
 * there, so the entry can never open a pull request, yet it still runs each
 * month and reads as if that directory's dependencies were watched.
 *
 * Expected behaviour: every npm directory dependabot watches has a
 * package-lock.json, or a manifest declaring at least one range other than `*`.
 *
 * Scenario: the github-actions entry names `/`, which reads only the workflows.
 * The composite actions under `.github/actions` pin third-party actions that no
 * pull request ever proposes, and a tracked lockfile in the Node link example
 * has no npm entry at all.
 *
 * Expected behaviour: every tracked package-lock.json directory is an npm entry,
 * and every composite action directory is covered by the github-actions entry's
 * `directory` or `directories`.
 *
 * Scenario: a group that takes several packages' minor and patch updates
 * together opens one pull request, and one failing member holds back the rest.
 * Auto-merge arms on the update type the metadata reports, which for a group is
 * one member's, so a patch-reported group can carry a minor or a major unread.
 *
 * Expected behaviour: every group declares its update types; a group of more
 * than one package takes patch updates only, and no group takes majors.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const yaml = require('js-yaml') as { load: (source: string) => unknown };

const ROOT = resolve(__dirname, '../../..');

interface Group {
  patterns?: string[];
  'update-types'?: string[];
}

interface Update {
  'package-ecosystem': string;
  directory?: string;
  directories?: string[];
  groups?: Record<string, Group>;
}

type Manifest = Record<string, unknown>;

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

function updates(): Update[] {
  const config = yaml.load(readFileSync(join(ROOT, '.github/dependabot.yml'), 'utf8')) as {
    updates: Update[];
  };
  return config.updates;
}

/** Every directory an entry names, whether through `directory` or `directories`. */
function directoriesOf(update: Update): string[] {
  return [...(update.directory ? [update.directory] : []), ...(update.directories ?? [])];
}

function npmDirectories(): string[] {
  return updates()
    .filter((update) => update['package-ecosystem'] === 'npm')
    .flatMap(directoriesOf);
}

/** The directory each tracked package-lock.json sits in, as dependabot names it. */
function trackedLockfileDirectories(): string[] {
  const listing = execFileSync('git', ['ls-files', '-z', '--', '*package-lock.json'], {
    cwd: ROOT,
    env: gitFreeEnv(),
    encoding: 'utf8',
  });
  return listing
    .split('\0')
    .filter(Boolean)
    .map((file) => {
      const dir = dirname(file);
      return dir === '.' ? '/' : `/${dir}`;
    });
}

/** Dependabot reads `*` in a directory as one path segment. */
function matchesDirectory(pattern: string, dir: string): boolean {
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]*');
  return new RegExp(`^${source}$`).test(dir);
}

/** Composite actions: each `.github/actions/<name>` holding an action.yml. */
function compositeActionDirectories(): string[] {
  return readdirSync(join(ROOT, '.github/actions'), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && existsSync(join(ROOT, '.github/actions', entry.name, 'action.yml'))
    )
    .map((entry) => `/.github/actions/${entry.name}`);
}

function githubActionsDirectories(): string[] {
  return updates()
    .filter((update) => update['package-ecosystem'] === 'github-actions')
    .flatMap(directoriesOf);
}

/** True when the group names one package exactly, so its PR carries one update. */
function isSinglePackage(group: Group): boolean {
  const patterns = group.patterns ?? [];
  return patterns.length === 1 && !patterns[0].includes('*');
}

/** Why a group could merge an update nobody read, or null when it cannot. */
function groupProblem(group: Group): string | null {
  const types = group['update-types'];
  if (types === undefined) return 'takes every update type, majors included';
  if (types.includes('major')) return 'takes majors';
  if (types.some((type) => type !== 'patch') && !isSinglePackage(group)) {
    return `takes ${types.join(' and ')} updates of several packages together`;
  }
  return null;
}

/** True when the directory gives dependabot something it could bump. */
function hasBumpableDependencies(dir: string): boolean {
  if (existsSync(join(dir, 'package-lock.json'))) return true;
  const manifestPath = join(dir, 'package.json');
  if (!existsSync(manifestPath)) return false;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
  return DEPENDENCY_FIELDS.some((field) =>
    Object.values((manifest[field] ?? {}) as Record<string, string>).some(
      (range) => range.trim() !== '*'
    )
  );
}

describe('dependabot npm entries', () => {
  it('watch only directories with a lockfile or a pinned range', () => {
    const directories = npmDirectories();
    expect(directories.length).toBeGreaterThan(0);
    expect(directories.filter((dir) => !hasBumpableDependencies(join(ROOT, dir)))).toEqual([]);
  });

  it('watch every tracked package-lock.json directory', () => {
    const watched = new Set(npmDirectories());
    expect(trackedLockfileDirectories().filter((dir) => !watched.has(dir))).toEqual([]);
  });
});

describe('dependabot github-actions entry', () => {
  it('covers every composite action under .github/actions', () => {
    const patterns = githubActionsDirectories();
    const composites = compositeActionDirectories();
    expect(composites.length).toBeGreaterThan(0);
    expect(
      composites.filter((dir) => !patterns.some((pattern) => matchesDirectory(pattern, dir)))
    ).toEqual([]);
  });
});

describe('dependabot groups', () => {
  it('group several packages for patch updates only, and never take majors', () => {
    const problems = updates().flatMap((update) =>
      Object.entries(update.groups ?? {}).flatMap(([name, group]) => {
        const problem = groupProblem(group);
        return problem === null ? [] : [`${update['package-ecosystem']} ${name}: ${problem}`];
      })
    );
    expect(problems).toEqual([]);
  });
});
