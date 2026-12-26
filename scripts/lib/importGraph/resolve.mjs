// The tree both import-graph rules judge, read once, and one answer to "which file does this
// specifier name". Two copies of the resolver disagreed on `.mjs` and on the package name, so a
// module reached by one rule could stay dead under the other.

import { posix } from 'node:path';

import { treeSources } from '../indexedSources.mjs';

// Git reads a bare `*.js` anywhere in the tree, so the list covers every script
// either rule reads. A rule picks its own files out of the one read.
export const GRAPH_PATHSPEC = [
  'src',
  'modules',
  'scripts',
  'config',
  'web',
  '*.js',
  '*.mjs',
  '*.ts',
  'app.json',
  'app.config.js',
  'babel.config.js',
  'react-native.config.js',
  'metro.config.js',
  ':(exclude)modules/*/rust',
];

/** Path to Map<rel, Buffer>, read through the index for a checkout and off the disk for a fixture. */
export function readGraph(root) {
  return treeSources(root, GRAPH_PATHSPEC);
}

// The package the app imports by name, which resolves through node_modules to this module.
const PACKAGE_MAIN = new Map([['veloqrs', 'modules/veloqrs/src/index.ts']]);

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];
const INDEXES = ['/index.ts', '/index.tsx', '/index.js'];

/**
 * The tracked path a specifier names from `fromRel`, or null. `has` decides which candidate
 * exists for the calling rule: a rule that judges only code passes its own set of parsed files.
 */
export function resolveSpecifier(spec, fromRel, has) {
  if (PACKAGE_MAIN.has(spec)) {
    const main = PACKAGE_MAIN.get(spec);
    return has(main) ? main : null;
  }
  let base;
  if (spec.startsWith('@/')) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith('.')) base = posix.normalize(posix.join(posix.dirname(fromRel), spec));
  else return null;
  // A `.js` specifier in TypeScript source names the sibling `.ts` first.
  const stems = base.endsWith('.js')
    ? [`${base.slice(0, -3)}.ts`, `${base.slice(0, -3)}.tsx`, base]
    : [];
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...INDEXES.map((i) => base + i)];
  return [...stems, ...candidates].find((c) => has(c)) ?? null;
}

// Metro takes `x.native.ts`, `x.ios.ts` or `x.android.ts` in place of `x.ts` on a phone, and the
// web build keeps `x.ts`, so an import of `./x` reaches every one of them.
const PLATFORMS = ['', '.native', '.ios', '.android', '.web'];
const PLATFORM_FILE = /^(.*?)(?:\.(?:native|ios|android|web))?(\.(?:tsx?|jsx?|mjs))$/;

/** The files Metro may take in place of `rel` on another platform, `rel` itself left out. */
export function platformTwins(rel, has) {
  const stem = PLATFORM_FILE.exec(rel)?.[1];
  if (stem === undefined) return [];
  return PLATFORMS.flatMap((platform) =>
    EXTENSIONS.map((ext) => `${stem}${platform}${ext}`)
  ).filter((candidate) => candidate !== rel && has(candidate));
}
