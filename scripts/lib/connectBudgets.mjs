// The size ceilings of the connect page's first open, read from a built output.
//
// A part is what the first open downloads for one reason: the entry script with every chunk it
// imports statically, the map renderer, which is zero because the page adds it with its first map, the stylesheets, the fonts those name,
// and the default locale's chunk. A sheet the page names in its `deferred-sheets` block is added by
// the page or component that draws it, so it is deferred like that page's chunk. `checkBudgets` gzips each file, sums them by part and returns a
// line for each part over its ceiling, and for each built file no part claims.

import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** The part names a budget table holds, and the sum of all of them. */
export const PARTS = ['script', 'renderer', 'fonts', 'stylesheet', 'locale'];
export const SUM = 'sum';

/** The locale whose chunk the first open fetches. */
const DEFAULT_LOCALE = 'en-GB';

/** Built files that carry no weight of the first open: maps, licences and the page itself. */
const NOT_LOADED = [
  /\.map$/,
  /LICENSE.*\.txt$/,
  /NOTICES\.txt$/,
  /^index\.html$/,
  /^(schema|builds)\.json$/,
  /^sw\.js$/,
  /^v\d+\//,
];

/** Headroom a written ceiling keeps over its measured size, in per cent. */
const HEADROOM_PERCENT = 2;
const KIB = 1024;

export const gzipSize = (bytes) => gzipSync(bytes, { level: 9 }).length;

/**
 * The ceiling table `--print` writes: each measured size plus the headroom, rounded up to a whole
 * KiB. The headroom lets a small change pass without a new table, so a ceiling caps growth.
 */
export function ceilingTable(sizes) {
  return Object.fromEntries(
    Object.entries(sizes).map(([part, bytes]) => [
      part,
      Math.ceil((bytes * (100 + HEADROOM_PERCENT)) / (100 * KIB)) * KIB,
    ])
  );
}

const attributes = (tag, name) => new RegExp(`\\b${name}="([^"]+)"`).exec(tag)?.[1];

/** The files the template names: module script, classic scripts and stylesheets. */
function templateFiles(page) {
  const found = { module: [], classic: [], stylesheets: [] };
  for (const [tag] of page.matchAll(/<script\b[^>]*>/g)) {
    const src = attributes(tag, 'src');
    if (!src) continue;
    (/type="module"/.test(tag) ? found.module : found.classic).push(src);
  }
  for (const [tag] of page.matchAll(/<link\b[^>]*>/g)) {
    const href = attributes(tag, 'href');
    if (/rel="stylesheet"/.test(tag) && href) found.stylesheets.push(href);
  }
  return found;
}

/**
 * Every output the first open runs: the entries, what they import statically, and what an entry
 * itself imports dynamically (the module that loads the page after the renderer is ready), each
 * with its own static imports. What only a deeper dynamic import reaches is deferred.
 */
function importGraph(metafile, entries) {
  const byName = new Map(
    Object.entries(metafile.outputs).map(([path, meta]) => [basename(path), meta])
  );
  const eager = new Set();
  const queue = [...entries];
  for (const entry of entries) {
    for (const edge of byName.get(entry)?.imports ?? []) {
      if (edge.kind === 'dynamic-import') queue.push(basename(edge.path));
    }
  }
  while (queue.length) {
    const name = queue.pop();
    if (eager.has(name)) continue;
    eager.add(name);
    for (const edge of byName.get(name)?.imports ?? []) {
      if (edge.kind === 'import-statement' && edge.external !== true)
        queue.push(basename(edge.path));
    }
  }
  const deferred = new Set(
    [...byName.keys()].filter(
      (name) => !eager.has(name) && byName.get(name).imports !== undefined && /\.js$/.test(name)
    )
  );
  return { eager, deferred };
}

/** The part each built file belongs to, keyed by its path under the output directory. */
function claims(dir, metafile) {
  const page = readFileSync(join(dir, 'index.html'), 'utf8');
  const { module, classic, stylesheets } = templateFiles(page);
  const { eager, deferred } = importGraph(metafile, module);
  const manifest = JSON.parse(/id="locale-chunks">([^<]*)</.exec(page)?.[1] ?? '{}');
  const renderer = JSON.parse(/id="renderer-files">([^<]*)</.exec(page)?.[1] ?? '{}');
  const sheets = JSON.parse(/id="deferred-sheets">([^<]*)</.exec(page)?.[1] ?? '{}');
  const claimed = new Map();
  for (const name of eager) claimed.set(name, 'script');
  for (const name of classic) claimed.set(name, 'renderer');
  for (const name of Object.values(renderer)) claimed.set(name, 'deferred');
  for (const name of Object.values(sheets)) claimed.set(name, 'deferred');
  for (const name of stylesheets) {
    claimed.set(name, 'stylesheet');
    const css = readFileSync(join(dir, name), 'utf8');
    for (const [, url] of css.matchAll(/url\(\s*["']?([^"')]+\.(?:ttf|otf|woff2?))["']?\s*\)/g)) {
      claimed.set(basename(url), 'fonts');
    }
  }
  if (manifest[DEFAULT_LOCALE]) claimed.set(manifest[DEFAULT_LOCALE], 'locale');
  for (const name of deferred) claimed.set(name, 'deferred');
  const later = JSON.parse(/id="deferred-locale-chunks">([^<]*)</.exec(page)?.[1] ?? '{}');
  for (const path of [...Object.values(manifest), ...Object.values(later)]) {
    if (!claimed.has(path)) claimed.set(path, 'deferred');
  }
  return claimed;
}

/** Every file under `dir`, as a path relative to it, for the files the build wrote at its top. */
function builtFiles(dir) {
  const files = [];
  const walk = (sub) => {
    for (const entry of readdirSync(join(dir, sub), { withFileTypes: true })) {
      const path = sub ? `${sub}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk('');
  return files;
}

/**
 * The gzip size of each part of the first open in the build at `dir`, and the lines for what is
 * wrong with it against `budgets`: a part over its ceiling, a part with no ceiling, and a built
 * file no part claims.
 */
export function checkBudgets({ dir, metafile, budgets }) {
  const claimed = claims(dir, metafile);
  const sizes = Object.fromEntries(PARTS.map((part) => [part, 0]));
  const problems = [];
  for (const path of builtFiles(dir)) {
    if (NOT_LOADED.some((pattern) => pattern.test(path))) continue;
    const part = claimed.get(path);
    if (!part) {
      problems.push(`${path} is built and no part of the first open claims it`);
      continue;
    }
    if (part === 'deferred') continue;
    sizes[part] += gzipSize(readFileSync(join(dir, path)));
  }
  sizes[SUM] = PARTS.reduce((total, part) => total + sizes[part], 0);
  for (const part of [...PARTS, SUM]) {
    const ceiling = budgets[part];
    if (!Number.isInteger(ceiling)) {
      problems.push(`${part} has no ceiling in the budget table`);
    } else if (sizes[part] > ceiling) {
      problems.push(`${part} is ${sizes[part]} bytes gzip, over its ceiling of ${ceiling}`);
    }
  }
  return { sizes, problems };
}
