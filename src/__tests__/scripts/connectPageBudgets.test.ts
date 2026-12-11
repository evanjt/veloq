/**
 * Scenario: the connect page's first open downloads a script with its static chunks, the map
 * renderer, stylesheets, the fonts they name and one locale chunk. Each part has a ceiling in gzip
 * bytes, and a built file no part claims is a file that would load unbudgeted.
 *
 * Expected behaviour: a part over its ceiling fails naming the part, its size and its ceiling; a
 * part at or under it passes; the sum has its own ceiling; a built file no part claims fails; a
 * chunk reached only by a dynamic import is not counted against the first open, and neither is a
 * stylesheet the page names for a deferred page or component to add with itself. The table the
 * `--print` mode writes gives each part headroom over its measured size, so a small change passes.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const MODULE = resolve(__dirname, '../../../scripts/lib/connectBudgets.mjs');

/** The module is an ES module, which Jest does not load, so it runs in a node process. */
function inNode<T>(body: string, input: unknown): T {
  const program = `import * as m from ${JSON.stringify(MODULE)};
const input = JSON.parse(process.argv[1]);
process.stdout.write(JSON.stringify(${body}));`;
  const out = execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    program,
    JSON.stringify(input),
  ]);
  return JSON.parse(out.toString());
}

type Budgets = Record<string, number>;
type Check = { sizes: Record<string, number>; problems: string[] };

/** Bytes that do not compress, so a file's gzip size is close to its length. */
function noise(seed: string, length: number): Buffer {
  let block = createHash('sha256').update(seed).digest();
  const out: Buffer[] = [];
  for (let have = 0; have < length; have += block.length) {
    out.push(block);
    block = createHash('sha256').update(block).digest();
  }
  return Buffer.concat(out).subarray(0, length);
}

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const PAGE = `<!doctype html><html><head>
<link rel="stylesheet" href="connect-AAA.css" />
<link rel="stylesheet" href="maplibre-BBB.css" />
<script src="maplibre-CCC.js"></script>
<script type="module" src="boot-DDD.js"></script>
</head><body><script type="application/json" id="locale-chunks">{"en-GB":"locales/en-GB-1.json","de-DE":"locales/de-DE-2.json"}</script></body></html>`;

const METAFILE = {
  outputs: {
    '../out/boot-DDD.js': {
      entryPoint: 'web/connect/boot.ts',
      imports: [{ path: '../out/chunk-EEE.js', kind: 'import-statement' }],
    },
    '../out/chunk-EEE.js': { imports: [{ path: '../out/lazy-FFF.js', kind: 'dynamic-import' }] },
    '../out/lazy-FFF.js': { imports: [] },
    '../out/connect-AAA.css': { entryPoint: 'web/connect/connect.css', imports: [] },
  },
};

function build(extra: Record<string, Buffer | string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'connect-budgets-'));
  dirs.push(dir);
  const files: Record<string, Buffer | string> = {
    'index.html': PAGE,
    'boot-DDD.js': noise('boot', 1000),
    'chunk-EEE.js': noise('chunk', 3000),
    'lazy-FFF.js': noise('lazy', 5000),
    'maplibre-CCC.js': noise('renderer', 7000),
    'maplibre-BBB.css': noise('rcss', 500),
    'connect-AAA.css': '@font-face{src:url(./Face-GGG.ttf)} body{margin:0}',
    'Face-GGG.ttf': noise('font', 2000),
    'boot-DDD.js.map': noise('map', 9000),
    'Face.LICENSE.txt': 'licence',
    'locales/en-GB-1.json': noise('en', 400),
    'locales/de-DE-2.json': noise('de', 450),
    ...extra,
  };
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), bytes);
  }
  return dir;
}

const size = (bytes: Buffer | string): number =>
  inNode<number>('m.gzipSize(Buffer.from(input, "base64"))', Buffer.from(bytes).toString('base64'));

function budgetsFor(check: Check, over: Budgets = {}): Budgets {
  return { ...check.sizes, ...over };
}

function run(dir: string, budgets: Budgets): Check {
  return inNode<Check>('m.checkBudgets(input)', { dir, metafile: METAFILE, budgets });
}

describe('the connect page first-open budgets', () => {
  it('sums the entry script with its static chunks and leaves the lazy chunk out', () => {
    const { sizes } = run(build(), {});
    expect(sizes.script).toBe(size(noise('boot', 1000)) + size(noise('chunk', 3000)));
    expect(sizes.renderer).toBe(size(noise('renderer', 7000)));
    expect(sizes.fonts).toBe(size(noise('font', 2000)));
    expect(sizes.locale).toBe(size(noise('en', 400)));
  });

  it('counts both stylesheets, and the sum is every part', () => {
    const { sizes } = run(build(), {});
    expect(sizes.stylesheet).toBe(
      size('@font-face{src:url(./Face-GGG.ttf)} body{margin:0}') + size(noise('rcss', 500))
    );
    expect(sizes.sum).toBe(
      sizes.script + sizes.renderer + sizes.fonts + sizes.stylesheet + sizes.locale
    );
  });

  it('passes when every part is at its ceiling', () => {
    const dir = build();
    const budgets = budgetsFor(run(dir, {}));
    expect(run(dir, budgets).problems).toEqual([]);
  });

  it('fails naming the part, its size and its ceiling when one is a byte over', () => {
    const dir = build();
    const first = run(dir, {});
    const { problems } = run(dir, budgetsFor(first, { script: first.sizes.script - 1 }));
    expect(problems).toEqual([
      `script is ${first.sizes.script} bytes gzip, over its ceiling of ${first.sizes.script - 1}`,
    ]);
  });

  it('fails the sum when the parts are each under and together over', () => {
    const dir = build();
    const first = run(dir, {});
    const { problems } = run(dir, budgetsFor(first, { sum: first.sizes.sum - 1 }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^sum is /);
  });

  it('fails a part the table has no ceiling for', () => {
    const dir = build();
    const budgets = budgetsFor(run(dir, {}));
    delete budgets.fonts;
    expect(run(dir, budgets).problems).toEqual(['fonts has no ceiling in the budget table']);
  });

  it('fails a built file no part claims', () => {
    const dir = build({ 'stray-HHH.js': noise('stray', 100) });
    const budgets = budgetsFor(run(dir, {}));
    expect(run(dir, budgets).problems).toEqual([
      'stray-HHH.js is built and no part of the first open claims it',
    ]);
  });

  it('leaves a sheet the page names for a deferred page out of the first open', () => {
    const page = PAGE.replace(
      '</body>',
      '<script type="application/json" id="deferred-sheets">{"picker":"picker-JJJ.css"}</script></body>'
    );
    const plain = run(build(), {});
    const dir = build({ 'index.html': page, 'picker-JJJ.css': noise('picker', 4000) });
    const check = run(dir, budgetsFor(plain));
    expect(check.problems).toEqual([]);
    expect(check.sizes.stylesheet).toBe(plain.sizes.stylesheet);
  });

  it('does not count the other locales, the source maps or the licences', () => {
    const { sizes } = run(build(), {});
    expect(sizes.locale).toBe(size(noise('en', 400)));
  });

  vaultIt('writes each ceiling 2 % over its measured size, rounded up to a whole KiB', () => {
    expect(inNode<Budgets>('m.ceilingTable(input)', { script: 10000, renderer: 0 })).toEqual({
      script: 10240,
      renderer: 0,
    });
  });

  vaultIt('passes a part one byte over its measured size when the table gives it headroom', () => {
    const first = run(build(), {});
    const budgets = inNode<Budgets>('m.ceilingTable(input)', first.sizes);
    const grown = run(build({ 'boot-DDD.js': noise('boot', 1001) }), budgets);
    expect(grown.sizes.script).toBeGreaterThan(first.sizes.script);
    expect(grown.problems).toEqual([]);
  });

  vaultIt('fails a part that grows past its headroom', () => {
    const first = run(build(), {});
    const budgets = inNode<Budgets>('m.ceilingTable(input)', first.sizes);
    const grown = run(build({ 'boot-DDD.js': noise('boot', 20000) }), budgets);
    expect(grown.problems).toContainEqual(expect.stringMatching(/^script is \d+ bytes gzip, over/));
  });
});
