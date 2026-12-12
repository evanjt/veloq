// The `--root` every guard under `scripts/` reads, parsed in one place.
//
// A guard judges the repository it is handed, and a guard run with no `--root`
// judges the repository its own script sits in. The working directory is not
// the answer: a guard started from a scratch directory would otherwise judge
// that directory and report it as the repository. A fixture test hands a guard
// a root with `--root`, and a relative root resolves against the working
// directory, the way a shell path does.
//
// `--root` given with no path is refused. Read as absent, it would silently
// judge the real repository in place of the fixture the caller meant.

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The value after `name` on the command line, or undefined when it is absent. */
export function flag(name) {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

/**
 * The repository a guard judges: the `--root` path when one is given, else the
 * repository the guard script at `importMetaUrl` sits in. Pass `import.meta.url`
 * from the guard itself.
 */
export function guardRoot(importMetaUrl) {
  if (!process.argv.includes('--root')) {
    return join(dirname(fileURLToPath(importMetaUrl)), '..');
  }
  const given = flag('--root');
  if (given === undefined || given === '') {
    throw new Error('--root needs a path');
  }
  return resolve(given);
}
