/**
 * Scenario: the website is built from site/: the docs with their own package, the hand-written
 * pages in site/static/ and the connect page, put together into one directory the deploy uploads.
 * The stores, the app and other sites link to the hand-written pages by address.
 *
 * Expected behaviour: every address the site served before the docs keeps serving its page, the
 * docs answer at /docs/ in each of the site's languages with a search index, and the docs are
 * drawn from the token stylesheet.
 *
 * Scenario: the docs state figures the code owns (a constant, a default, a host, the oldest OS a
 * build installs on), and each page states claims a file in the tree proves. Typed by hand, they
 * went false when the code moved and nothing said so.
 *
 * Expected behaviour: the figures are read from the tree into one facts file, pages take them by
 * id, and the check fails when the file no longer matches the tree, when a page names a fact that
 * does not exist, when a page lists no claims, and when a claim cites a path or symbol that is gone.
 * The sweep lists the pages whose cited files changed after the page was last committed.
 *
 * Scenario: a docs page links to another docs page. The docs are served under a base, so the link
 * is written relative to the page, and a root-absolute address to a docs page, which leaves the base
 * out, reaches no page on the built site.
 *
 * Expected behaviour: the check passes relative links to docs pages and root-absolute links to
 * hand-written pages, and fails a root-absolute link to a docs page, a link with no address, and a
 * link to a page that is gone, naming the page and the link.
 */

import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';

import { outOfSearch } from '../../../scripts/build-site-versions';
import { buildDocsVersions } from '../../../scripts/lib/docsVersions';
import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';
import { SITE_HOOK_LOCALES } from '../../../scripts/site-copy';
import {
  FACTS_FILE,
  changedCitations,
  checkDocs,
  evalRustExpr,
  readFacts,
  rustConst,
  rustDefault,
  rustFnLiteral,
  rustNumberList,
  rustRange,
  rustTiers,
  substituteFacts,
  tsConst,
  tsNumberList,
  tsNumberObject,
  tsNumberProperty,
  textFact,
  writeFacts,
  type Facts,
  type FactSpec,
} from '../../../scripts/lib/docsFacts';
import {
  docsAddresses,
  linkAddress,
  linkProblems,
  type DocPage,
} from '../../../scripts/lib/docsLinks';
import { devAddress, docsPageAddresses, type DevSite } from '../../../site/src/devAddress';
import { factsIntegration, factsPlugin } from '../../../site/src/facts';
import { labelsIntegration, labelsPlugin } from '../../../site/src/labels';

const ROOT = resolve(__dirname, '../../..');
const STATIC = join(ROOT, 'site/static');

/** The addresses the site served before the docs, each a page with an index.html. */
const PAGES = [
  '/',
  '/privacy/',
  '/privacy/0.4/',
  '/terms/',
  '/delete-data/',
  '/open-export/',
  '/api/',
  '/api/start/',
  '/connect/',
];

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((entry) => join(dir, entry))
    .filter((path) => statSync(path).isFile())
    .map((path) => relative(dir, path));
}

/**
 * Each `href` and `src` in every built page that points inside the site and names no file the
 * build wrote. A slash address resolves to its index.html; external, fragment and mailto addresses
 * are skipped. `scope` limits the check to addresses under a prefix, for a build of the docs alone.
 */
function unresolvedLinks(dir: string, scope = '/'): string[] {
  const missing: string[] = [];
  for (const file of filesUnder(dir).filter((name) => name.endsWith('.html'))) {
    const pageAt = `/${file.replace(/index\.html$/, '')}`;
    const html = readFileSync(join(dir, file), 'utf8');
    for (const [, url = ''] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const address = linkAddress(pageAt, url.replace(/&amp;/g, '&'));
      if (address === undefined || !address.startsWith(scope)) continue;
      const path = join(dir, decodeURIComponent(address));
      const found = address.endsWith('/')
        ? existsSync(join(path, 'index.html'))
        : existsSync(path) && statSync(path).isFile();
      if (!found) missing.push(`${pageAt}: ${url}`);
    }
  }
  return [...new Set(missing)].sort();
}

describe('the site build', () => {
  let out = '';
  const at = (address: string) => join(out, address, address.endsWith('/') ? 'index.html' : '');
  const page = (address: string) => readFileSync(at(address), 'utf8');

  beforeAll(() => {
    if (!existsSync(join(ROOT, 'site/node_modules/.package-lock.json'))) {
      throw new Error('site/ has no install of its own: run npm ci --prefix site');
    }
    out = mkdtempSync(join(tmpdir(), 'site-build-'));
    // The command the deploy runs.
    const run = spawnSync('npm', ['run', '--silent', 'build:site', '--', '--out', out], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...gitFreeEnv(), ASTRO_TELEMETRY_DISABLED: '1' },
    });
    if (run.status !== 0) {
      throw new Error(`npm run build:site exited ${run.status}:\n${run.stdout}\n${run.stderr}`);
    }
  }, 300_000);

  afterAll(() => {
    if (out) rmSync(out, { recursive: true, force: true });
  });

  describe('the built site', () => {
    it.each(PAGES)('serves %s', (address) => {
      expect(existsSync(at(address))).toBe(true);
    });

    it('carries every file of the hand-written pages unchanged, at its own path', () => {
      const files = filesUnder(STATIC);
      expect(files).toEqual(expect.arrayContaining(['CNAME', '.nojekyll', 'icon.png']));
      for (const file of files) {
        expect({
          file,
          same: readFileSync(join(out, file)).equals(readFileSync(join(STATIC, file))),
        }).toEqual({ file, same: true });
      }
    });

    it('serves the connect page as its own build writes it', () => {
      expect(page('/connect/')).toContain('<div id="app">');
    });

    it('resolves every link and asset the pages point at inside the site', () => {
      expect(unresolvedLinks(out)).toEqual([]);
    });

    it('keeps the hand-written homepage at the root rather than a docs page', () => {
      expect(page('/')).toContain('data-i18n="hero.title"');
    });
  });

  describe('the docs', () => {
    const languages = Object.keys(SITE_HOOK_LOCALES).filter((lang) => lang !== 'en');

    it('answer at /docs/ in English', () => {
      expect(page('/docs/')).toMatch(/<html[^>]*\blang="en"/);
    });

    it.each(languages)('answer at /docs/%s/, in English with a notice until translated', (lang) => {
      const html = page(`/docs/${lang}/`);
      const pageLang = /<html[^>]*\blang="([^"]+)"/.exec(html)?.[1];
      const contentLang = /<main[^>]*\blang="([^"]+)"/.exec(html)?.[1];
      expect(pageLang?.split('-')[0]).toBe(lang);
      expect(contentLang).toBe('en');
      expect(html).toContain('Veloq, explained');
    });

    it('carry a search index in every language and a search field', () => {
      const index = JSON.parse(
        readFileSync(join(out, 'docs/pagefind/pagefind-entry.json'), 'utf8')
      );
      const indexed = Object.keys((index as { languages: object }).languages);
      expect(indexed.map((lang) => lang.split('-')[0]).sort()).toEqual(
        Object.keys(SITE_HOOK_LOCALES).sort()
      );
      expect(page('/docs/')).toContain('site-search');
    });

    it('take their colours and type from the token stylesheet', () => {
      const sheets = [...page('/docs/').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
        (match) => readFileSync(join(out, match[1]!), 'utf8')
      );
      const css = sheets.join('\n');
      expect(css).toContain('--colour-action-primary:');
      expect(css).toMatch(/--sl-color-accent:\s*var\(--colour-action-primary\)/);
      expect(css).toMatch(/url\([^)]*Manrope-Regular[^)]*\.woff2\)/);
    });
  });

  /**
   * Scenario: two releases carry docs, and the tree has moved on past them.
   *
   * Expected behaviour: each release's docs are built from its tag, both pickers list both, the older
   * one says so and links to the newest, and nothing written since the last tag appears in either.
   */
  describe('the released docs', () => {
    let repo = '';
    let dist = '';
    const text = (version: string) =>
      `---\ntitle: Veloq, explained\n---\n\n${version}\n\n[Start](/docs/)\n`;

    beforeAll(() => {
      repo = mkdtempSync(join(tmpdir(), 'docs-repo-'));
      dist = mkdtempSync(join(tmpdir(), 'docs-dist-'));
      // What a release's docs build reads.
      for (const path of ['site', 'scripts/lib', 'src/i18n', 'web/connect/tokens.generated.css']) {
        mkdirSync(dirname(join(repo, path)), { recursive: true });
        cpSync(join(ROOT, path), join(repo, path), {
          recursive: true,
          filter: (source) => !['node_modules', 'dist', '.astro'].includes(basename(source)),
        });
      }
      cpSync(join(ROOT, 'assets/fonts'), join(repo, 'assets/fonts'), { recursive: true });
      const git = (...args: string[]) => runGit(args, repo);
      const commit = (page: string, tag?: string) => {
        writeFileSync(join(repo, 'site/src/content/docs/index.md'), text(page));
        git('add', '-A', '-f');
        git('commit', '-q', '-m', page);
        if (tag) git('tag', tag);
      };
      git('init', '-q');
      commit('FIRSTRELEASE', '0.5.0');
      commit('SECONDRELEASE', '0.6.0');
      commit('UNRELEASEDTEXT');
      buildDocsVersions(dist, {
        repo,
        tags: ['0.5.0', '0.6.0'],
        outOfSearch,
        env: gitFreeEnv(),
        install: (tree) => {
          symlinkSync(join(ROOT, 'site/node_modules'), join(tree, 'site/node_modules'));
          symlinkSync(join(ROOT, 'node_modules'), join(tree, 'node_modules'));
        },
      });
    }, 600_000);

    afterAll(() => {
      for (const dir of [repo, dist]) if (dir) rmSync(dir, { recursive: true, force: true });
    });

    const read = (path: string) => readFileSync(join(dist, path, 'index.html'), 'utf8');

    it('serves each release from its own tag, with a picker listing both', () => {
      expect(read('docs')).toContain('SECONDRELEASE');
      expect(read('docs/0.5')).toContain('FIRSTRELEASE');
      for (const page of [read('docs'), read('docs/0.5'), read('docs/0.5/de')]) {
        expect(page).toMatch(/<option value="\/docs\/(de\/)?"[^>]*>0\.6</);
        expect(page).toMatch(/<option value="\/docs\/0\.5\/(de\/)?"[^>]*>0\.5</);
        expect(page).not.toContain('UNRELEASEDTEXT');
      }
    });

    it('resolves every link and asset inside each release, whatever its base', () => {
      expect(unresolvedLinks(dist, '/docs/')).toEqual([]);
    });

    it('marks only the older one, keeps its links inside it and links to the newest', () => {
      const [newest, older] = [read('docs'), read('docs/0.5')];
      expect(older).toContain('These docs describe Veloq 0.5.');
      expect(older).toMatch(/<a data-newest-docs[^>]*href="\/docs\/"/);
      expect(older).toContain('<a href="/docs/0.5/">Start</a>');
      expect(older).toContain('name="robots" content="noindex"');
      expect(read('docs/0.5/de')).toContain('Diese Dokumentation beschreibt Veloq 0.5.');
      expect(newest).not.toContain('older-notice"');
      expect(newest).not.toContain('noindex');
    });
  });
});

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'docs-facts-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) put(root, path, text);
  return root;
}

function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

const LOCK_RS = [
  '/// How long a locker stays shut.',
  'pub const LOCK_SECS: u64 = 2 * 60;',
  'pub(crate) const LOCKER_HOST: &str = "https://lockers.example.org";',
  '',
  'impl Default for Locker {',
  '    fn default() -> Self {',
  '        Self {',
  '            shelves: 4,',
  '            fill_ratio: 0.35,',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

const SPECS: FactSpec[] = [
  textFact('lockers.shutMinutes', 'src/locker.txt', rustConst('LOCK_SECS'), { times: 1 / 60 }),
  textFact('lockers.host', 'src/locker.txt', rustConst('LOCKER_HOST')),
  textFact('lockers.shelves', 'src/locker.txt', rustDefault('Locker', 'shelves')),
  textFact('lockers.fillPercent', 'src/locker.txt', rustDefault('Locker', 'fill_ratio'), {
    times: 100,
  }),
];

const PAGE = [
  '---',
  'title: Lockers',
  'claims:',
  '  - says: A locker opens with its own key.',
  '    proof: src/locker.txt#LOCK_SECS',
  '---',
  '',
  'A locker stays shut for {{fact lockers.shutMinutes}} minutes.',
  '',
].join('\n');

/** A tree with one source, its facts written, and one page using them. */
async function written(page = PAGE): Promise<string> {
  const root = tree({ 'src/locker.txt': LOCK_RS, 'site/src/content/docs/lockers.md': page });
  const { facts, problems } = await readFacts(root, SPECS);
  expect(problems).toEqual([]);
  writeFacts(root, facts);
  return root;
}

describe('evalRustExpr', () => {
  it.each([
    ['120', 120],
    ['30 * 86_400', 2_592_000],
    ['2 * 1024 * 1024 * 1024', 2 ** 31],
    ['(1 << 53) - 1', 2 ** 53 - 1],
    ['15.0', 15],
    ['0.25', 0.25],
    ['60 * 60 * 1000', 3_600_000],
    ['1_000u64', 1000],
    ['"wss://relay.example.org/link/"', 'wss://relay.example.org/link/'],
  ])('reads %s', (expr, value) => {
    expect(evalRustExpr(expr)).toBe(value);
  });

  it.each(['SourceKind::Intervals.as_str()', 'OTHER_CONST * 2', 'Duration::from_secs(3)'])(
    'refuses %s, which only the compiler can read',
    (expr) => {
      expect(() => evalRustExpr(expr)).toThrow(/cannot read/);
    }
  );
});

describe('readFacts', () => {
  it('reads constants and defaults, scaled, with the file and symbol each came from', async () => {
    const root = tree({ 'src/locker.txt': LOCK_RS });
    const { facts, problems } = await readFacts(root, SPECS);
    expect(problems).toEqual([]);
    expect(facts['lockers.shutMinutes']).toEqual({
      value: 2,
      from: 'src/locker.txt',
      symbol: 'LOCK_SECS',
    });
    expect(facts['lockers.host']?.value).toBe('https://lockers.example.org');
    expect(facts['lockers.shelves']).toEqual({
      value: 4,
      from: 'src/locker.txt',
      symbol: 'Locker.shelves',
    });
    expect(facts['lockers.fillPercent']?.value).toBe(35);
  });

  it('names the fact, file and symbol when a constant is gone', async () => {
    const root = tree({ 'src/locker.txt': LOCK_RS.replace(/^pub const LOCK_SECS.*$/m, '') });
    const { problems } = await readFacts(root, SPECS);
    expect(problems).toEqual([
      expect.stringMatching(/lockers\.shutMinutes.*src\/locker\.txt.*LOCK_SECS/),
    ]);
  });

  it('names the fact when its file is gone', async () => {
    const root = tree({});
    const { problems } = await readFacts(root, SPECS.slice(0, 1));
    expect(problems).toEqual([expect.stringMatching(/lockers\.shutMinutes.*src\/locker\.txt/)]);
  });
});

describe('source readers', () => {
  const noFiles = (): string => '';

  const TIERS_RS = [
    'pub fn visits_for(distance_meters: f64, total: usize) -> u32 {',
    '    let bonus: u32 = match total {',
    '        0..=90 => 0,',
    '        _ => 2,',
    '    };',
    '    let base = match distance_meters {',
    '        d if d < 50.0 => 9,',
    '        d if d < 75.0 => 7,',
    '        _ => 4,',
    '    };',
    '    base + bonus',
    '}',
    '',
    'fn default_share() -> f64 {',
    '    0.25',
    '}',
    '',
  ].join('\n');

  it('reads a function that returns one literal', () => {
    expect(rustFnLiteral('default_share').read(TIERS_RS, noFiles)).toBe(0.25);
    expect(() => rustFnLiteral('gone').read(TIERS_RS, noFiles)).toThrow(/no fn gone/);
  });

  it('reads the length tiers of a visit rule and the library bonus', () => {
    expect(rustTiers('visits_for').read(TIERS_RS, noFiles)).toEqual({
      edge1: 50,
      edge2: 75,
      visits1: 9,
      visits2: 7,
      visits3: 4,
      libraryOver: 90,
      libraryExtra: 2,
    });
  });

  it('reads the numbers of a constant array, leaves out a named item, and scales them', () => {
    const text = [
      'const SHELF_EDGES: [f64; 3] = [',
      '    0.5,',
      '    1_5.0,',
      '    SHELF_OPEN,',
      '];',
    ].join('\n');
    expect(rustNumberList('SHELF_EDGES').read(text, noFiles)).toEqual([0.5, 15]);
    expect(rustNumberList('SHELF_EDGES', 100).read(text, noFiles)).toEqual([50, 1500]);
    expect(() => rustNumberList('GONE').read(text, noFiles)).toThrow(/no const array GONE/);
  });

  it('reads a numeric property of an object literal, scaled, and refuses a missing one', () => {
    const text = ['export const SHELF = {', '  gap: 25,', '  share: 0.15,', '};'].join('\n');
    expect(tsNumberProperty('gap').read(text, noFiles)).toBe(25);
    expect(tsNumberProperty('share', 100).read(text, noFiles)).toBe(15);
    expect(() => tsNumberProperty('gone').read(text, noFiles)).toThrow(/no property gone/);
  });

  it('reads a TypeScript constant with an expression, scaled, and refuses a missing one', () => {
    const text = ['export const SHELF_WAIT_MS = 15 * 60_000;', 'const SHELF_FACTOR = 1.25;'].join(
      '\n'
    );
    expect(tsConst('SHELF_WAIT_MS').read(text, noFiles)).toBe(900_000);
    expect(tsConst('SHELF_FACTOR').read(text, noFiles)).toBe(1.25);
    expect(() => tsConst('GONE').read(text, noFiles)).toThrow(/no const GONE/);
  });

  it('reads the numbers of a TypeScript object or list constant, typed or not', () => {
    const text = [
      'export const SHELF_BOUNDS = { min: 10, max: 100 } as const;',
      'const SHELF_SPEEDS: Record<Kind, number> = {',
      '  slow: 0.5,',
      '  quick: 35,',
      '};',
      'const SHELF_STEPS = [0, 30, 60] as const;',
    ].join('\n');
    expect(tsNumberObject('SHELF_BOUNDS').read(text, noFiles)).toEqual({ min: 10, max: 100 });
    expect(tsNumberObject('SHELF_SPEEDS', 2).read(text, noFiles)).toEqual({ slow: 1, quick: 70 });
    expect(tsNumberList('SHELF_STEPS', 2).read(text, noFiles)).toEqual([0, 60, 120]);
    expect(() => tsNumberObject('GONE').read(text, noFiles)).toThrow(/no object GONE/);
    expect(() => tsNumberList('GONE').read(text, noFiles)).toThrow(/no list GONE/);
  });

  it('reads the ends of a Rust inclusive range constant', () => {
    const text = 'const SHELF_SPAN: std::ops::RangeInclusive<f64> = 15.0..=300.0;';
    expect(rustRange('SHELF_SPAN').read(text, noFiles)).toEqual({ min: 15, max: 300 });
    expect(() => rustRange('GONE').read(text, noFiles)).toThrow(/no range GONE/);
  });
});

describe('checkDocs', () => {
  it('passes a tree whose facts file matches it and whose pages cite what exists', async () => {
    const root = await written();
    expect(await checkDocs(root, SPECS)).toEqual([]);
  });

  it('fails when a constant changed and the facts file was not regenerated, until it is', async () => {
    const root = await written();
    put(root, 'src/locker.txt', LOCK_RS.replace('2 * 60', '3 * 60'));
    expect(await checkDocs(root, SPECS)).toEqual([
      expect.stringMatching(/lockers\.shutMinutes.*2.*3/),
    ]);
    writeFacts(root, (await readFacts(root, SPECS)).facts);
    expect(await checkDocs(root, SPECS)).toEqual([]);
  });

  it('fails when the facts file holds a fact the tree no longer has', async () => {
    const root = await written();
    const { facts } = await readFacts(root, SPECS);
    writeFacts(root, { ...facts, 'lockers.retired': { value: 1, from: 'x.txt', symbol: 'X' } });
    expect(await checkDocs(root, SPECS)).toEqual([expect.stringMatching(/lockers\.retired/)]);
  });

  it('keeps the command help entries, which the command line test owns', async () => {
    const root = await written();
    const { facts } = await readFacts(root, SPECS);
    writeFacts(root, {
      ...facts,
      'cli.locker': { value: 'Usage: locker', from: 'a.txt', symbol: 'Cli' },
    });
    expect(await checkDocs(root, SPECS)).toEqual([]);
  });

  it('fails a page whose cited symbol is removed, naming the page and the proof', async () => {
    const root = await written();
    put(root, 'src/locker.txt', LOCK_RS.replace(/LOCK_SECS/g, 'SHUT_SECS'));
    const problems = await checkDocs(root, [SPECS[1]!, SPECS[2]!, SPECS[3]!]);
    expect(problems).toContainEqual(
      expect.stringMatching(/site\/src\/content\/docs\/lockers\.md.*src\/locker\.txt#LOCK_SECS/)
    );
  });

  it('fails a page whose cited path is gone', async () => {
    const root = await written(PAGE.replace('src/locker.txt#LOCK_SECS', 'src/gone.txt'));
    expect(await checkDocs(root, SPECS)).toEqual([
      expect.stringMatching(/lockers\.md.*src\/gone\.txt/),
    ]);
  });

  it('fails a page that lists no claims, and passes one that lists none on purpose', async () => {
    const bare = '---\ntitle: Lockers\n---\n\nText.\n';
    expect(await checkDocs(await written(bare), SPECS)).toEqual([
      expect.stringMatching(/lockers\.md.*claims/),
    ]);
    const none = '---\ntitle: Lockers\nclaims: []\n---\n\nText.\n';
    expect(await checkDocs(await written(none), SPECS)).toEqual([]);
  });

  it('fails a claim with no proof', async () => {
    const page = PAGE.replace('    proof: src/locker.txt#LOCK_SECS\n', '');
    expect(await checkDocs(await written(page), SPECS)).toEqual([
      expect.stringMatching(/lockers\.md.*proof/),
    ]);
  });

  it('fails a page naming a fact that does not exist', async () => {
    const root = await written(PAGE.replace('lockers.shutMinutes', 'lockers.openMinutes'));
    expect(await checkDocs(root, SPECS)).toEqual([
      expect.stringMatching(/lockers\.md.*lockers\.openMinutes/),
    ]);
  });

  it('fails a typed figure with a unit, naming the page and the line', async () => {
    const page = PAGE + '\nA locker has six visits, 40 percent full, 12 m apart.\n';
    const problems = await checkDocs(await written(page), SPECS);
    expect(problems).toEqual([
      expect.stringMatching(/lockers\.md:\d+.*six visits/),
      expect.stringMatching(/lockers\.md:\d+.*40 percent/),
      expect.stringMatching(/lockers\.md:\d+.*12 m/),
    ]);
  });

  it('leaves figures in code, front matter and fact tokens alone', async () => {
    const page = [
      PAGE.replace('A locker opens with its own key.', 'A locker opens in 5 seconds.'),
      'Shut for {{fact lockers.shutMinutes}} minutes, `5 seconds` in code.',
      '',
      '```',
      '40 percent',
      '```',
      '',
    ].join('\n');
    expect(await checkDocs(await written(page), SPECS)).toEqual([]);
  });

  it('accepts a typed figure marked with a reason, and refuses a mark with none', async () => {
    const marked =
      PAGE + '\nOne locker, 3 metres tall. <!-- figure: a fixed fact of the fixture -->\n';
    expect(await checkDocs(await written(marked), SPECS)).toEqual([]);
    const bare = PAGE + '\nOne locker, 3 metres tall. <!-- figure: -->\n';
    expect(await checkDocs(await written(bare), SPECS)).toEqual([
      expect.stringMatching(/lockers\.md:\d+.*3 metres/),
    ]);
  });

  it('fails when the facts file is missing', async () => {
    const root = await written();
    unlinkSync(join(root, FACTS_FILE));
    expect(await checkDocs(root, SPECS)).toEqual([expect.stringMatching(/facts\.json/)]);
  });
});

describe('substituteFacts', () => {
  const FACTS: Facts = {
    'lockers.shutMinutes': { value: 2, from: 'a.txt', symbol: 'A' },
    'lockers.sizes': { value: ['small', 'large'], from: 'a.txt', symbol: 'B' },
    'lockers.kinds': { value: { steel: { shelves: 4 } }, from: 'a.txt', symbol: 'C' },
  };

  it('puts each fact in place, reaching into a table by its keys', () => {
    expect(
      substituteFacts(
        'Shut {{fact lockers.shutMinutes}} min, {{fact lockers.sizes.length}} sizes ' +
          '({{fact lockers.sizes}}), {{fact lockers.kinds.steel.shelves}} shelves.',
        FACTS
      )
    ).toBe('Shut 2 min, 2 sizes (small, large), 4 shelves.');
  });

  it('refuses a fact that does not exist', () => {
    expect(() => substituteFacts('{{fact lockers.openMinutes}}', FACTS)).toThrow(
      /lockers\.openMinutes/
    );
  });

  it('refuses a whole table, which has no one way to be written in a sentence', () => {
    expect(() => substituteFacts('{{fact lockers.kinds}}', FACTS)).toThrow(/lockers\.kinds/);
  });
});

describe('factsPlugin', () => {
  const FACTS: Facts = {
    'lockers.shutMinutes': { value: 2, from: 'a.txt', symbol: 'A' },
    'cli.locker': { value: 'Usage: locker [OPTIONS]', from: 'b.txt', symbol: 'Cli' },
    'hosts.lockers': { value: 'https://lockers.example.org', from: 'c.txt', symbol: 'C' },
  };
  const plugin = factsPlugin(FACTS);
  const set: [object, string, unknown][] = [];
  const context = {
    setProperty: (node: object, key: string, value: unknown) => set.push([node, key, value]),
  };

  it('gives back text, inline code and a code block with the facts in place', () => {
    expect(plugin.text({ type: 'text', value: 'Shut {{fact lockers.shutMinutes}} min' })).toEqual({
      type: 'text',
      value: 'Shut 2 min',
    });
    expect(plugin.inlineCode({ type: 'inlineCode', value: '{{fact hosts.lockers}}' })).toEqual({
      type: 'inlineCode',
      value: 'https://lockers.example.org',
    });
    expect(plugin.code({ type: 'code', lang: 'text', value: '{{fact cli.locker}}' })).toEqual({
      type: 'code',
      lang: 'text',
      value: 'Usage: locker [OPTIONS]',
    });
    expect(plugin.text({ type: 'text', value: 'No figure here.' })).toBeUndefined();
  });

  it('sets a link address in place, leaving the link and its text as they are', () => {
    const link = { type: 'link', url: '{{fact hosts.lockers}}', children: [] };
    expect(plugin.link(link, context)).toBeUndefined();
    expect(set).toEqual([[link, 'url', 'https://lockers.example.org']]);
  });

  it('fails the build of a page naming a fact that does not exist', () => {
    expect(() => plugin.text({ type: 'text', value: '{{fact lockers.gone}}' })).toThrow(
      /lockers\.gone/
    );
  });

  it('joins the processor the docs configure, and refuses one that takes no visitor plugins', () => {
    const mdastPlugins: unknown[] = [];
    const setup = factsIntegration(FACTS).hooks['astro:config:setup'];
    setup({ config: { markdown: { processor: { name: 'visitors', options: { mdastPlugins } } } } });
    expect(mdastPlugins).toHaveLength(1);
    expect(() =>
      setup({ config: { markdown: { processor: { name: 'other', options: {} } } } })
    ).toThrow(/other/);
  });
});

describe('labelsPlugin', () => {
  const bundles = {
    'en-GB': { common: { done: 'Done' }, onlyEnglish: 'Only English' },
    'de-DE': { common: { done: 'Fertig' } },
  };
  const plugin = labelsPlugin(bundles, '/repo');
  const page = (path: string) => ({
    fileURL: pathToFileURL(`/repo/${path}`),
    setProperty: jest.fn(),
  });
  const GERMAN = 'site/src/content/docs/de/start.md';
  const ENGLISH = 'site/src/content/docs/start.md';

  it('shows the label in the language of the page the text is on', () => {
    const text = { type: 'text', value: 'Tap {{label common.done}}' };
    expect(plugin.text(text, page(GERMAN))).toEqual({ type: 'text', value: 'Tap Fertig' });
    expect(plugin.text(text, page(ENGLISH))).toEqual({ type: 'text', value: 'Tap Done' });
  });

  it('falls back to English on a German page for a key only English holds', () => {
    const code = { type: 'code', lang: 'text', value: '{{label onlyEnglish}}' };
    expect(plugin.code(code, page(GERMAN))).toEqual({
      type: 'code',
      lang: 'text',
      value: 'Only English',
    });
    expect(
      plugin.inlineCode({ type: 'inlineCode', value: '{{label common.done}}' }, page(GERMAN))
    ).toEqual({ type: 'inlineCode', value: 'Fertig' });
  });

  it('sets a link address in place and leaves a page without a label alone', () => {
    const context = page(GERMAN);
    const link = { type: 'link', url: '#{{label common.done}}', children: [] };
    expect(plugin.link(link, context)).toBeUndefined();
    expect(context.setProperty).toHaveBeenCalledWith(link, 'url', '#Fertig');
    expect(plugin.text({ type: 'text', value: 'Nothing here' }, context)).toBeUndefined();
  });

  it('fails the build of a page naming a key no bundle in its chain holds, naming the page', () => {
    expect(() =>
      plugin.text({ type: 'text', value: '{{label common.gone}}' }, page(GERMAN))
    ).toThrow(new RegExp(GERMAN));
  });

  it('fails when the processor gives no page file', () => {
    expect(() =>
      plugin.text(
        { type: 'text', value: '{{label common.done}}' },
        { fileURL: undefined, setProperty: jest.fn() }
      )
    ).toThrow(/file/);
  });

  it('joins the processor the docs configure, and refuses one that takes no visitor plugins', () => {
    const mdastPlugins: unknown[] = [];
    const setup = labelsIntegration(bundles, '/repo').hooks['astro:config:setup'];
    setup({ config: { markdown: { processor: { name: 'visitors', options: { mdastPlugins } } } } });
    expect(mdastPlugins).toHaveLength(1);
    expect(() =>
      setup({ config: { markdown: { processor: { name: 'other', options: {} } } } })
    ).toThrow(/other/);
  });
});

describe('linkProblems', () => {
  const page = (path: string, body: string): DocPage => ({
    path: `site/src/content/docs/${path}`,
    body,
  });
  const DOCS = docsAddresses([
    page('index.md', ''),
    page('routes-and-sections/index.md', ''),
    page('routes-and-sections/in-five-minutes.md', ''),
    page('routes-and-sections/advanced/tuning.md', ''),
  ]);
  const isStatic = (address: string) => address === '/privacy/';

  it('passes relative links to docs pages at any depth, a hand-written page, and a fragment', () => {
    const pages = [
      page(
        'routes-and-sections/index.md',
        '- [Five](in-five-minutes/) and [tuning](advanced/tuning/#scale)\n' +
          '- [Routes](../) and [Privacy](/privacy/) and [here](#top)'
      ),
      page('routes-and-sections/advanced/tuning.md', 'Back to [the section](../../)'),
    ];

    expect(linkProblems(pages, DOCS, isStatic)).toEqual([]);
  });

  it('fails a root-absolute link to a docs page, which leaves out the base, naming the page and the link', () => {
    const pages = [
      page('routes-and-sections/index.md', '[Five](/routes-and-sections/in-five-minutes/)'),
    ];

    const problems = linkProblems(pages, DOCS, isStatic);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('site/src/content/docs/routes-and-sections/index.md');
    expect(problems[0]).toContain('/routes-and-sections/in-five-minutes/');
  });

  it('fails a relative link to a page that does not exist', () => {
    const pages = [page('routes-and-sections/index.md', '[Gone](gone/)')];

    const problems = linkProblems(pages, DOCS, isStatic);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('gone/');
  });

  it('fails a link with no address, which reaches no page', () => {
    const pages = [page('index.md', 'See [the docs]()')];

    expect(linkProblems(pages, DOCS, isStatic)).toEqual([
      'site/src/content/docs/index.md: a link with no address names no page',
    ]);
  });

  it('fails a root-absolute link to a page that is neither a docs page nor hand-written', () => {
    const pages = [page('index.md', '[Gone](/gone/)')];

    expect(linkProblems(pages, DOCS, isStatic)).toHaveLength(1);
  });

  it('fails a relative link that climbs out of the docs to a hand-written page', () => {
    const pages = [page('index.md', '[Privacy](../privacy/)')];

    expect(linkProblems(pages, DOCS, isStatic)).toHaveLength(1);
  });

  it('checks an HTML href as well as a Markdown link', () => {
    const pages = [page('index.md', '<a href="/routes-and-sections/">Routes</a>')];

    expect(linkProblems(pages, DOCS, isStatic)).toHaveLength(1);
  });

  it('reports each link on a page once, however many times the page writes it', () => {
    const pages = [page('index.md', '[a](/routes-and-sections/) and [b](/routes-and-sections/)')];

    expect(linkProblems(pages, DOCS, isStatic)).toHaveLength(1);
  });
});

describe('changedCitations', () => {
  it('lists a page whose cited file changed after the page was last committed, until it is committed again', async () => {
    const root = await written();
    initFixtureRepo(root);
    runGit(['commit', '-q', '-m', 'Add lockers'], root);
    expect(changedCitations(root)).toEqual([]);

    put(root, 'src/locker.txt', `${LOCK_RS}// A locker is cleaned weekly.\n`);
    runGit(['commit', '-q', '-am', 'Note cleaning'], root);
    expect(changedCitations(root)).toEqual([
      { page: 'site/src/content/docs/lockers.md', files: ['src/locker.txt'] },
    ]);

    put(root, 'site/src/content/docs/lockers.md', `${PAGE}\nRead again.\n`);
    runGit(['commit', '-q', '-am', 'Reread lockers'], root);
    expect(changedCitations(root)).toEqual([]);
  });
});

describe('the dev server mirrors the deployed addresses', () => {
  const pages = new Set(['/', '/routes-and-sections/', '/routes-and-sections/in-five-minutes/']);
  const held = new Set(['privacy', 'privacy/index.html', 'icon.png']);
  const dirs = new Set(['privacy']);
  const site: DevSite = {
    base: '/docs',
    isDocsPage: (address) => pages.has(address.slice('/docs'.length)),
    staticEntry: (path) =>
      path === '' || dirs.has(path) ? 'dir' : held.has(path) ? 'file' : undefined,
  };

  it('redirects a slashless address that names a docs page to its slash form', () => {
    expect(devAddress('/docs/routes-and-sections/in-five-minutes', site)).toEqual({
      kind: 'redirect',
      to: '/docs/routes-and-sections/in-five-minutes/',
    });
    expect(devAddress('/docs', site)).toEqual({ kind: 'redirect', to: '/docs/' });
  });

  it('passes a slash address, an asset and an unknown address to the docs', () => {
    expect(devAddress('/docs/routes-and-sections/', site)).toEqual({ kind: 'pass' });
    expect(devAddress('/docs/_astro/app.css', site)).toEqual({ kind: 'pass' });
    expect(devAddress('/docs/nowhere', site)).toEqual({ kind: 'pass' });
  });

  it('answers the docs favicon from the hand-written icon', () => {
    expect(devAddress('/docs/icon.png', site)).toEqual({ kind: 'static', file: 'icon.png' });
  });

  it('serves an address outside the base from static/, a directory by its index.html', () => {
    expect(devAddress('/privacy/', site)).toEqual({
      kind: 'static',
      file: join('privacy', 'index.html'),
    });
    expect(devAddress('/privacy', site)).toEqual({ kind: 'redirect', to: '/privacy/' });
    expect(devAddress('/icon.png', site)).toEqual({ kind: 'static', file: 'icon.png' });
    expect(devAddress('/missing/', site)).toEqual({ kind: 'pass' });
  });

  it.each(['/../etc/passwd', '/privacy/../../etc/passwd', '/%2e%2e/etc/passwd', '/a%00b', '/%zz'])(
    'refuses %s',
    (address) => {
      expect(devAddress(address, site)).toEqual({ kind: 'refuse' });
    }
  );

  it('knows each docs page of the tree in every language', () => {
    const root = tree({
      'site/src/content/docs/index.md': 'x',
      'site/src/content/docs/a/index.md': 'x',
      'site/src/content/docs/a/b.md': 'x',
    });
    const found = docsPageAddresses(join(root, 'site/src/content/docs'), ['de']);
    expect([...found].sort()).toEqual(['/', '/a/', '/a/b/', '/de/', '/de/a/', '/de/a/b/']);
  });
});
