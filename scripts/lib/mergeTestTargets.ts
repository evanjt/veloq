/**
 * The two bitwise golden comparisons and the corpora they read, for the land gate and the canary.
 */

const TRACEMATCH = 'modules/veloqrs/rust/tracematch';

/** One shell word: the hook runs the line through `eval`, and `src/app/(tabs)/` is a path. */
function shellQuote(path: string): string {
  return `'${path.replace(/'/g, "'\\''")}'`;
}

/** Data directories the bitwise gates read, each present only when it exists on disk. */
export interface Corpora {
  geolife?: string | undefined;
  private?: string | undefined;
}

/**
 * A key under `[env]` in the nearest cargo config at or above `from`, if any.
 * Cargo takes `KEY = "value"` and `KEY = { value = "...", relative = true }`,
 * and a relative value is read against the directory holding `.cargo`, after following a symlink.
 */
function cargoConfigEnv(key: string, from: string): string | undefined {
  const fs = require('node:fs');
  const path = require('node:path');
  for (let dir = from; ; dir = path.dirname(dir)) {
    const link = path.join(dir, '.cargo', 'config.toml');
    if (fs.existsSync(link)) {
      // A symlinked config names its data beside the file it points to, not beside the link.
      const file: string = fs.realpathSync(link);
      const base = path.dirname(path.dirname(file));
      const text: string = fs.readFileSync(file, 'utf8');
      const plain = text.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm'));
      if (plain) return plain[1];
      const table = text.match(new RegExp(`^${key}\\s*=\\s*\\{([^}]*)\\}`, 'm'));
      const value = table?.[1]?.match(/value\s*=\s*"([^"]+)"/)?.[1];
      if (value)
        return /relative\s*=\s*true/.test(table?.[1] ?? '') ? path.resolve(base, value) : value;
    }
    if (path.dirname(dir) === dir) return undefined;
  }
}

/**
 * Where the two golden comparisons find their data on this machine. The shell
 * variable wins, then the cargo config that sets it for local runs, and a
 * directory that does not exist counts as absent. GeoLife is also looked for
 * inside the private corpus root, where the lab script fetches it.
 */
export function detectCorpora(
  env: NodeJS.ProcessEnv = process.env,
  from: string = require('node:path').join(__dirname, '../..')
): Corpora {
  const fs = require('node:fs');
  const path = require('node:path');
  const exists = (dir: string | undefined) =>
    dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : undefined;
  const priv = exists(env.TRACEMATCH_CORPUS ?? cargoConfigEnv('TRACEMATCH_CORPUS', from));
  const geolife = exists(
    env.LAB_GEOLIFE_DIR ??
      cargoConfigEnv('LAB_GEOLIFE_DIR', from) ??
      (priv && path.join(priv, 'geolife', 'Geolife Trajectories 1.3', 'Data'))
  );
  return { geolife, private: priv };
}

function bitwiseCommand(variable: string, dir: string | undefined, feature: string, test: string) {
  if (!dir) return `echo ${shellQuote(`skipped ${test}: ${variable} is unset or missing`)}`;
  return `${variable}=${shellQuote(dir)} cargo test --release --manifest-path ${TRACEMATCH}/Cargo.toml --features ${feature} --test ${test}`;
}

/**
 * The two bitwise golden comparisons, each a cargo command where its data exists and a skip line
 * where it does not. The merge suites and the canary's golden lane both take them from here.
 */
export function goldenCommands(corpora: Corpora = detectCorpora()): string[] {
  return [
    bitwiseCommand('LAB_GEOLIFE_DIR', corpora.geolife, 'public-corpus', 'geolife_bitwise'),
    bitwiseCommand('TRACEMATCH_CORPUS', corpora.private, 'real-corpus', 'full_corpus_bitwise'),
  ];
}
