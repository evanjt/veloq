/**
 * Scenario: `npm test` runs the `app` project and `npm run test:tooling` the
 * `tooling` one, split by the list in config/jest.tooling.js. A suite that
 * matched neither project would run nowhere and say nothing, and a guard over a
 * script left in `app` would bring back the cost the split exists to remove.
 *
 * Expected behaviour: every suite Jest finds is in exactly one project, every
 * suite whose code names a path under scripts/, config/, .husky/, .github/ or
 * .maestro/ is in `tooling`, and every suite the list names exists.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { getConfig } from '@testing-library/react-native/build/config';
import jestConfig from '../../../config/jest.config.js';
import { tmpdir } from 'node:os';
import { gitFreeEnv } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const CONFIG = join(ROOT, 'config/jest.config.js');
const { toolingDirectories, toolingSuites, namesToolingDirectory } = require(
  join(ROOT, 'config/jest.tooling.js')
) as {
  toolingDirectories: string[];
  toolingSuites: string[];
  namesToolingDirectory: (source: string) => boolean;
};

/** Suites that pin a cross-language contract name tooling paths on purpose. */
const CONTRACT_DIRECTORY = 'src/__tests__/contracts/';

/**
 * The same paths, also when reached through `./` or a sibling package such as
 * `modules/veloqrs/scripts/`. A suite in a tooling directory drives its script that way, so
 * the reverse check accepts it. The app check above stays as it was.
 */
const NAMES_TOOLING_PATH =
  /(\.\.\/|\.\/|[\w-]\/|['"`])(scripts|config|\.husky|\.github|\.maestro)(\/|['"`])/;

function listTests(...args: string[]): string[] {
  const out = execFileSync(
    process.execPath,
    [require.resolve('jest/bin/jest'), '--config', CONFIG, '--listTests', ...args],
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
  );
  return out
    .split('\n')
    .filter((line) => line.startsWith('/'))
    .map((path) => relative(ROOT, path))
    .sort();
}

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('the app, tooling and vault projects', () => {
  const all = listTests();
  const app = listTests('--selectProjects', 'app');
  const tooling = listTests('--selectProjects', 'tooling');
  const vault = listTests('--selectProjects', 'vault');
  const dom = listTests('--selectProjects', 'dom');

  it('puts every suite in exactly one project', () => {
    expect(app.filter((suite) => tooling.includes(suite))).toEqual([]);
    expect([...app, ...tooling, ...vault, ...dom].sort()).toEqual(all);
    expect(app.length).toBeGreaterThan(0);
    expect(tooling.length).toBeGreaterThan(0);
  });

  it('keeps no tooling suite under the per-bug directory', () => {
    expect(toolingSuites.filter((suite) => suite.startsWith('src/__tests__/bugs/'))).toEqual([]);
    expect(tooling.filter((suite) => suite.startsWith('src/__tests__/bugs/'))).toEqual([]);
  });

  it('leaves no suite that names a tooling path in app', () => {
    const misplaced = app
      .filter((suite) => !suite.startsWith(CONTRACT_DIRECTORY))
      .filter((suite) =>
        namesToolingDirectory(withoutComments(readFileSync(join(ROOT, suite), 'utf8')))
      );

    expect(misplaced).toEqual([]);
  });

  it('leaves no tooling-directory suite that names no tooling path', () => {
    const unnamed = tooling
      .filter((suite) => toolingDirectories.some((dir) => suite.startsWith(dir)))
      .filter(
        (suite) =>
          !NAMES_TOOLING_PATH.test(withoutComments(readFileSync(join(ROOT, suite), 'utf8')))
      );

    expect(unnamed).toEqual([]);
  });

  describe('the check that keeps tooling paths out of app', () => {
    it.each([
      ["join(ROOT, 'scripts/lint.mjs')"],
      ["require('../../../config/jest.tooling.js')"],
      ["readFileSync('modules/orchard/scripts/build.js')"],
      ['const path = `modules/orchard/scripts/`'],
    ])('flags %s', (source) => {
      expect(namesToolingDirectory(source)).toBe(true);
    });

    it.each([
      ["import { RULES } from '@/features/insights/lib/config';"],
      ["const label = 'modules/orchard/src/index.ts';"],
    ])('passes %s', (source) => {
      expect(namesToolingDirectory(source)).toBe(false);
    });
  });

  it('names only suites that exist', () => {
    expect(toolingSuites.filter((suite) => !existsSync(join(ROOT, suite)))).toEqual([]);
  });
});

describe('async wait budget', () => {
  // Scenario: several agents build on this machine at once, and at a load average
  // above twenty a `waitFor` polling a render that normally settles in
  // milliseconds missed the library's 1,000 ms default. It happened twice in
  // unrelated suites, on trees whose diffs could not explain it, and a red full
  // run that means "the machine was busy" cannot be told from one that means the
  // code is broken.
  //
  // Expected behaviour: the wait is patient enough for a loaded machine and still
  // short enough to fail inside the test budget, so a wait that will never settle
  // reports the library's message and names what it was waiting for.

  /** What the library ships, and what proved too short here. */
  const LIBRARY_DEFAULT_MS = 1000;

  describe('the async wait budget', () => {
    it('is more patient than the library default', () => {
      expect(getConfig().asyncUtilTimeout).toBeGreaterThan(LIBRARY_DEFAULT_MS);
    });

    it('fails inside the test budget, so the library reports rather than Jest', () => {
      expect(jestConfig.testTimeout).toBeGreaterThan(getConfig().asyncUtilTimeout);
    });

    it('still gives up, so a wait that never settles is a failure and not a hang', () => {
      expect(getConfig().asyncUtilTimeout).toBeLessThan(jestConfig.testTimeout);
      expect(Number.isFinite(getConfig().asyncUtilTimeout)).toBe(true);
    });
  });
});

describe('coverage includes screens', () => {
  // Scenario: the coverage gate excluded `src/app/**`, so 33 route files and
  // the activity detail screen could never appear in the number it reads, and
  // its thresholds sat twenty-five points under what the suite measured.
  //
  // Expected behaviour: the screens are counted, and the thresholds hold the
  // ground the tree has, so neither can be given back without this failing.

  const config = require(join(__dirname, '../../../config/jest.config.js')) as {
    collectCoverageFrom: string[];
    coverageThreshold: { global: Record<string, number> };
  };

  describe('the coverage number counts the screens', () => {
    it('does not exclude src/app from the counted tree', () => {
      const excludesApp = config.collectCoverageFrom.some((glob) => /^!src\/app\b/.test(glob));
      expect(excludesApp).toBe(false);
    });

    it('holds thresholds seeded at what the suite measures, not the old floor', () => {
      const { branches, functions, lines, statements } = config.coverageThreshold.global;
      expect(branches).toBeGreaterThanOrEqual(62);
      expect(functions).toBeGreaterThanOrEqual(69);
      expect(lines).toBeGreaterThanOrEqual(72);
      expect(statements).toBeGreaterThanOrEqual(71);
    });
  });
});

describe('jest cache off tmpfs', () => {
  // Scenario: `cacheDirectory` was unset, so Jest fell back to the system temp
  // directory, which on this machine is a 16 GB tmpfs. Every transform cache and
  // haste map was resident memory, the path is keyed on the project root so each
  // worktree got its own, and a removed worktree left its cache behind. Measured
  // at 8.4 GB across 354 directories with five sessions running, and three
  // sessions died within seven minutes of each other with `/tmp` full.
  //
  // Expected behaviour: the cache is written to disk under the repo, per
  // worktree so parallel runs still do not share one. The failure mode is a
  // silent default, so the config is what has to be asserted: nothing else would
  // notice it coming back.

  const REPO_ROOT = resolve(__dirname, '../../..');

  describe('where Jest writes its caches', () => {
    it('sets a cache directory rather than taking the default', () => {
      expect(typeof jestConfig.cacheDirectory).toBe('string');
      expect(jestConfig.cacheDirectory.length).toBeGreaterThan(0);
    });

    it('does not resolve under the system temp directory', () => {
      const cache = resolve(jestConfig.cacheDirectory);
      expect(cache.startsWith(resolve(tmpdir()) + sep)).toBe(false);
      expect(cache).not.toBe(resolve(tmpdir()));
    });

    it('writes under the repo the run was started from', () => {
      expect(resolve(jestConfig.cacheDirectory).startsWith(REPO_ROOT + sep)).toBe(true);
    });

    it('is ignored, so a cache never reaches a commit', () => {
      const { execFileSync } = require('node:child_process');
      const probe = resolve(jestConfig.cacheDirectory, 'probe');
      // `gitFreeEnv`, even for a read: a hook exports `GIT_DIR` and
      // `GIT_INDEX_FILE`, and they beat `cwd`, so the answer would be about
      // whatever those point at rather than about this repository.
      const ignored = execFileSync('git', ['check-ignore', probe], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: gitFreeEnv(),
      });

      expect(ignored.trim().length).toBeGreaterThan(0);
    });
  });
});

describe('jest worker cap', () => {
  // Scenario: `maxWorkers` was unset, so Jest took its default of cores-1, which
  // is 31 on the box this is developed on. The pre-commit hook runs `npm test` as
  // one of five parallel gates and several agent sessions run the suite at once,
  // so the default multiplied. The global OOM on 2026-09-05 killed processes
  // across the machine, and the kernel's own task dump held 74 `node-MainThread`
  // workers at 15.0 GB between them, against rustc's 1.8 GB.
  //
  // Expected behaviour: a run takes a bounded number of workers, and a leaked one
  // is recycled rather than held. Like `jestCacheOffTmpfs`, the failure mode is a
  // silent default, so the config is what has to be asserted: a run that takes 31
  // workers passes every test in the suite right up until the machine dies.

  /** The number the config commits to, with any operator override set aside. */
  function committedMaxWorkers(): unknown {
    const override = process.env.JEST_WORKERS;
    delete process.env.JEST_WORKERS;
    jest.resetModules();
    try {
      return require('../../../config/jest.config.js').maxWorkers;
    } finally {
      if (override !== undefined) process.env.JEST_WORKERS = override;
    }
  }

  /**
   * The ceiling is a number and not a fraction of the cores. It protects the
   * shared development box, so a CI runner's four cores say nothing about it:
   * against `cpus().length / 4` the committed 4 read as three times the budget
   * and failed a run that was taking two workers.
   */
  const CEILING = 4;

  describe('how many workers a run takes', () => {
    it('caps the count rather than taking the cores-1 default', () => {
      expect(typeof jestConfig.maxWorkers).toBe('number');
      expect(jestConfig.maxWorkers).toBeGreaterThan(0);
    });

    it('commits to a bounded number, whatever machine reads the config', () => {
      expect(committedMaxWorkers()).toBeLessThanOrEqual(CEILING);
    });

    it('recycles a leaked worker rather than holding it to the end of the run', () => {
      expect(jestConfig.workerIdleMemoryLimit).toBeDefined();
    });

    it('lets an idle machine have its cores back without editing the config', () => {
      const override = process.env.JEST_WORKERS;
      process.env.JEST_WORKERS = '7';
      jest.resetModules();
      try {
        expect(require('../../../config/jest.config.js').maxWorkers).toBe(7);
      } finally {
        if (override === undefined) delete process.env.JEST_WORKERS;
        else process.env.JEST_WORKERS = override;
      }
    });
  });
});
