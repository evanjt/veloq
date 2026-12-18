import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const REPO = resolve(__dirname, '../../..');

const BUILD = join(REPO, 'scripts/build-connect-page.mjs');

const DOCS = join(REPO, 'site/static');

const COMMITTED_SCHEMA = join(REPO, 'web/connect/schema.json');

const METHODS = join(REPO, 'web/connect/methods.json');

const HOST = 'https://veloq.fit/';

const PAGES = ['index.html', 'privacy/index.html', 'terms/index.html', 'delete-data/index.html'];

let site: string;

function siteFile(url: URL): string | null {
  if (url.host !== 'veloq.fit') return null;
  const path = decodeURIComponent(url.pathname);
  const file = join(site, path);
  if (existsSync(file) && statSync(file).isFile()) return file;
  if (existsSync(join(file, 'index.html'))) return join(file, 'index.html');
  return null;
}

function linksOf(pagePath: string): URL[] {
  const html = readFileSync(join(DOCS, pagePath), 'utf8');
  return [...html.matchAll(/href="([^"]*)"/g)].map(
    (match) => new URL(match[1], `${HOST}${pagePath}`)
  );
}

const ROOT = resolve(__dirname, '../../..');

let out = '';

let page = '';

const read = (name: string) => readFileSync(join(out, name), 'utf8');

const firstOpenSheet = () => {
  const href = /<link rel="stylesheet" href="(connect-[^"]+\.css)"/.exec(page)?.[1];
  expect(href).toBeDefined();
  return read(href!);
};

const deferredSheet = (name: string) => {
  const names = JSON.parse(/id="deferred-sheets">([^<]*)</.exec(page)?.[1] ?? '{}') as Record<
    string,
    string
  >;
  expect(names[name]).toBeDefined();
  return read(names[name]!);
};

const ROOTConnectPageSelfHost = join(__dirname, '../../..');

type Step = { run?: string; uses?: string; with?: { files?: string } };

const yaml = require('js-yaml') as {
  load: (source: string) => { jobs: { cli: { steps: Step[] }; release: { steps: Step[] } } };
};

const dirs: string[] = [];

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'connect-self-host-'));
  dirs.push(dir);
  return dir;
}

function build(out: string, ...args: string[]): void {
  execFileSync(process.execPath, ['scripts/build-connect-page.mjs', '--out', out, ...args], {
    cwd: ROOTConnectPageSelfHost,
    stdio: 'pipe',
    env: gitFreeEnv(),
  });
}

const PAGE = 'open-export/index.html';

const LINK = 'https://veloq.fit/open-export';

const RELEASES = 'https://github.com/evanjt/veloq/releases';

const FOOTERS = [
  'index.html',
  'privacy/index.html',
  'terms/index.html',
  'delete-data/index.html',
  PAGE,
];

function siteFileOpenExportPage(url: URL): string | null {
  if (url.host !== 'veloq.fit') return null;
  const file = join(site, decodeURIComponent(url.pathname));
  if (existsSync(file) && statSync(file).isFile()) return file;
  if (existsSync(join(file, 'index.html'))) return join(file, 'index.html');
  return null;
}

function externalLinksOfSite(): Set<string> {
  return new Set(
    linksOf('delete-data/index.html')
      .filter((url) => url.host !== 'veloq.fit')
      .map((url) => url.href)
  );
}

describe('apiReferenceSite', () => {
  /**
   * Scenario: the link's API reference is published with the site it documents. The connect build
   * writes the schema the reference links, and every page of the site reaches the reference from its
   * footer.
   * Expected behaviour: the connect build writes `schema.json` beside the page and in its versioned
   * directory, equal to the committed schema; every `veloq.fit` link in the reference resolves to a
   * file of the site once the connect build is in place; and each site page links the reference from
   * its footer.
   */

  /** The site's pages that carry the footer, by their path in `site/static/`. */

  beforeAll(() => {
    site = mkdtempSync(join(tmpdir(), 'api-reference-site-'));
    cpSync(DOCS, site, { recursive: true });
    execFileSync('node', [BUILD, '--out', join(site, 'connect')], {
      stdio: 'pipe',
      env: gitFreeEnv(),
    });
  }, 300_000);

  afterAll(() => {
    if (site) rmSync(site, { recursive: true, force: true });
  });

  /**
   * The file of the site a `veloq.fit` URL names, a directory meaning its `index.html`, or null
   * when the URL leaves the site or names nothing there.
   */

  /** The `href` of each anchor in a page, resolved against the page's own address. */

  it('writes schema.json beside the page and in its versioned directory', () => {
    const { protocol } = JSON.parse(readFileSync(METHODS, 'utf8'));
    const committed = readFileSync(COMMITTED_SCHEMA);
    expect(readFileSync(join(site, 'connect/schema.json'))).toEqual(committed);
    expect(readFileSync(join(site, `connect/v${protocol}/schema.json`))).toEqual(committed);
  }, 60_000);

  it('resolves every veloq.fit link in the reference to a file of the site', () => {
    const missing = linksOf('api/index.html')
      .filter((url) => url.host === 'veloq.fit' && siteFile(url) === null)
      .map((url) => url.href);
    expect(missing).toEqual([]);
  });

  it('links the reference from the footer of every site page', () => {
    for (const page of PAGES) {
      const html = readFileSync(join(DOCS, page), 'utf8');
      const footer = /<footer[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
      const reference = [...footer.matchAll(/href="([^"]*)"/g)]
        .map((match) => new URL(match[1], `${HOST}${page}`))
        .filter((url) => siteFile(url) === join(site, 'api/index.html'));
      expect([page, reference.length]).toEqual([page, 1]);
    }
  });
});

vaultDescribe('connectPageDeferredPages', () => {
  /**
   * Scenario: a page that only one route draws keeps its stylesheet out of the first open. The
   * fitness and insights pages are such routes, and so are the compare pages, the recordings list and
   * a recording, so their rules reach the page as a deferred sheet that the pages' chunks load, and
   * the first open's stylesheet carries none of them.
   *
   * Expected behaviour: the built first-open stylesheet holds no rule of those pages, and the page's
   * `deferred-sheets` block names a `dashboard`, a `compare` and a `recordings` sheet that hold them.
   */

  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'connect-deferred-'));
    const program = `import { buildConnectPage } from ${JSON.stringify(join(ROOT, 'scripts/build-connect-page.mjs'))};
await buildConnectPage({ root: ${JSON.stringify(ROOT)}, out: ${JSON.stringify(out)} });`;
    execFileSync(process.execPath, ['--input-type=module', '-e', program], {
      cwd: ROOT,
      env: gitFreeEnv(),
    });
    page = readFileSync(join(out, 'index.html'), 'utf8');
  }, 120_000);

  afterAll(() => rmSync(out, { recursive: true, force: true }));

  describe('a page only one route draws', () => {
    it('keeps the fitness and insights rules out of the first-open stylesheet', () => {
      const href = /<link rel="stylesheet" href="(connect-[^"]+\.css)"/.exec(page)?.[1];
      expect(href).toBeDefined();
      const sheet = read(href!);
      expect(sheet).not.toContain('#fitness-page');
      expect(sheet).not.toContain('#insights-page');
    });

    it('names a dashboard sheet that holds them', () => {
      const names = JSON.parse(/id="deferred-sheets">([^<]*)</.exec(page)?.[1] ?? '{}') as Record<
        string,
        string
      >;
      expect(names.dashboard).toBeDefined();
      const sheet = read(names.dashboard);
      expect(sheet).toContain('#fitness-page');
      expect(sheet).toContain('#insights-page');
    });

    it('keeps the recordings rules out of the first-open stylesheet', () => {
      const sheet = firstOpenSheet();
      expect(sheet).not.toContain('.recordings-list');
      expect(sheet).not.toContain('#recording-map');
    });

    it('names a recordings sheet that holds them', () => {
      const sheet = deferredSheet('recordings');
      expect(sheet).toContain('.recordings-list');
      expect(sheet).toContain('#recording-map');
    });
  });

  describe('the compare pages', () => {
    it('keep their rules out of the first-open stylesheet', () => {
      const sheet = firstOpenSheet();
      expect(sheet).not.toContain('#compare-grid');
      expect(sheet).not.toContain('#section-compare-body');
    });

    it('load them from a compare sheet', () => {
      const sheet = deferredSheet('compare');
      expect(sheet).toContain('#compare-grid');
      expect(sheet).toContain('#compare-swatches');
      expect(sheet).toContain('#section-compare-body');
    });
  });

  /**
   * Scenario: every page's stylesheet but the activities list's stays out of the first open, so a
   * new page's rules do not grow what every open fetches.
   *
   * Expected behaviour: each page's own rule is absent from the first-open stylesheet and present in
   * the deferred sheet named for it, and the rules that pages the first open draws share stay in it.
   */

  describe('a page stylesheet other than the activities list', () => {
    const PAGE_RULES: Record<string, string> = {
      activity: '#activity-page',
      routes: '#routes-page',
      sections: '#sections-page',
      recordings: '#recordings-list',
      settings: '.settings-page',
    };
    const names = () =>
      JSON.parse(/id="deferred-sheets">([^<]*)</.exec(page)?.[1] ?? '{}') as Record<string, string>;
    const firstOpen = () =>
      read(/<link rel="stylesheet" href="(connect-[^"]+\.css)"/.exec(page)![1]);

    it.each(Object.entries(PAGE_RULES))(
      'holds the %s rules in its own sheet',
      (sheet, selector) => {
        expect(firstOpen()).not.toContain(selector);
        expect(names()[sheet]).toBeDefined();
        expect(read(names()[sheet])).toContain(selector);
      }
    );

    it('keeps the activities list rules in the first open', () => {
      expect(firstOpen()).toContain('#library');
    });

    it.each(['.swatch', '[data-trend=', '.detail-head', '.settings-row'])(
      'keeps the shared rule %s in the first open',
      (selector) => {
        expect(firstOpen()).toContain(selector);
      }
    );
  });
});

describe('connectPageSelfHost', () => {
  /**
   * Scenario: the connect page is built to run with its site down, and to be
   * served from a host the athlete runs.
   *
   * Expected behaviour: the build writes a service worker that precaches every
   * file the first open needs, the page registers it, a relay override changes
   * both the page's relay and its content security policy, and the self-host
   * package is a zip of a page that names no file outside itself. The release
   * workflow attaches that zip.
   */

  afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  describe('the built page', () => {
    jest.setTimeout(120_000);
    const out = scratch();
    beforeAll(() => build(out, '--plain'));

    it('writes a service worker naming every file the page loads', () => {
      const worker = readFileSync(join(out, 'sw.js'), 'utf8');
      const page = readFileSync(join(out, 'index.html'), 'utf8');
      const script = /src="(boot-[A-Z0-9]+\.js)"/.exec(page)?.[1];
      const sheet = /href="(connect-[A-Z0-9]+\.css)"/.exec(page)?.[1];
      expect(script && sheet).toBeTruthy();
      for (const name of [script, sheet, 'index.html']) expect(worker).toContain(`"${name}"`);
      const locale = readdirSync(join(out, 'locales'))[0];
      expect(worker).toContain(`"locales/${locale}"`);
      expect(worker).not.toMatch(/\.map"/);
    });

    it('lets the page start its worker from its own origin', () => {
      const page = readFileSync(join(out, 'index.html'), 'utf8');
      expect(page).toMatch(/worker-src 'self' blob:/);
      expect(
        readFileSync(
          join(
            out,
            readdirSync(out).find((f) => /^boot-.*\.js$/.test(f))!
          ),
          'utf8'
        )
      ).toContain('sw.js');
    });

    it('keeps the deployed relay when none is given', () => {
      const page = readFileSync(join(out, 'index.html'), 'utf8');
      expect(page).toContain('wss://auth.veloq.fit https://auth.veloq.fit');
      expect(page).toContain('<meta name="veloq-relay" content="https://auth.veloq.fit"');
    });
  });

  describe('the relay override', () => {
    jest.setTimeout(120_000);

    it('moves the page and its policy to the relay the host names', () => {
      const out = scratch();
      build(out, '--plain', '--relay', 'https://relay.example.net');
      const page = readFileSync(join(out, 'index.html'), 'utf8');
      expect(page).toContain('wss://relay.example.net https://relay.example.net');
      expect(page).toContain('<meta name="veloq-relay" content="https://relay.example.net"');
      expect(page).not.toContain('auth.veloq.fit');
    });

    it('refuses a relay that is not an origin', () => {
      expect(() => build(scratch(), '--plain', '--relay', 'relay.example.net/path')).toThrow();
    });
  });

  describe('the self-host package', () => {
    jest.setTimeout(180_000);

    it('is a zip whose page reads only files inside it', () => {
      const dir = scratch();
      const zip = join(dir, 'connect.zip');
      execFileSync(process.execPath, ['scripts/package-connect-page.mjs', '--out', zip], {
        cwd: ROOTConnectPageSelfHost,
        stdio: 'pipe',
        env: gitFreeEnv(),
      });
      expect(existsSync(zip)).toBe(true);
      const listed = execFileSync('unzip', ['-Z1', zip], {
        encoding: 'utf8',
        env: gitFreeEnv(),
      }).split('\n');
      expect(listed).toEqual(expect.arrayContaining(['index.html', 'sw.js', 'icon.png']));
      execFileSync('unzip', ['-q', zip, '-d', join(dir, 'unpacked')], { env: gitFreeEnv() });
      const page = readFileSync(join(dir, 'unpacked/index.html'), 'utf8');
      expect(page).not.toContain('../icon.png');
      expect(page).toContain('href="icon.png"');
    });
  });

  describe('the release workflow', () => {
    it('builds the self-host zip and attaches it to the release', () => {
      const workflow = yaml.load(
        readFileSync(join(ROOTConnectPageSelfHost, '.github/workflows/release.yml'), 'utf8')
      );
      const steps = workflow.jobs.release.steps;
      const packaged = steps.some((step) =>
        /scripts\/package-connect-page\.mjs/.test(step.run ?? '')
      );
      expect(packaged).toBe(true);
      const publish = steps.find((s) => s.uses?.includes('action-gh-release'));
      expect(publish?.with?.files).toContain('release/*');
      const packageStep = steps.find((s) => /package-connect-page/.test(s.run ?? ''))!;
      expect(packageStep.run).toMatch(/release\/veloq-connect-/);
    });

    it('packages the page before the veloq command builds, so a release build embeds it', () => {
      const workflow = yaml.load(
        readFileSync(join(ROOTConnectPageSelfHost, '.github/workflows/release.yml'), 'utf8')
      );
      const steps = workflow.jobs.cli.steps;
      const built = steps.findIndex((s) =>
        /cargo build --locked --release -p veloq-cli/.test(s.run ?? '')
      );
      const packaged = steps.findIndex((s) =>
        /scripts\/package-connect-page\.mjs --dir connect-page/.test(s.run ?? '')
      );
      expect(built).toBeGreaterThan(-1);
      expect(packaged).toBeGreaterThan(-1);
      expect(packaged).toBeLessThan(built);
    });
  });
});

describe('openExportPage', () => {
  /**
   * Scenario: an athlete who opens an exported backup on a computer follows the link the export's
   * warning gives, or a footer of the site.
   * Expected behaviour: the page is published in the site, links only to files of the site (the
   * connect build included), to the releases page, or to external links the other pages already
   * carry, and every footer that carries "Delete your data" carries a link to it.
   */

  /** The pages whose footer carries "Delete your data", and so this page's link. */

  beforeAll(() => {
    site = mkdtempSync(join(tmpdir(), 'open-export-site-'));
    cpSync(DOCS, site, { recursive: true });
    execFileSync('node', [BUILD, '--out', join(site, 'connect')], {
      stdio: 'pipe',
      env: gitFreeEnv(),
    });
  }, 300_000);

  afterAll(() => {
    if (site) rmSync(site, { recursive: true, force: true });
  });

  /** The file of the site a `veloq.fit` URL names, a directory meaning its `index.html`. */

  /** The `href` of each anchor in a page of `site/static/`, resolved against the page's own address. */

  /** The external links the rest of the site already carries, so this page adds no new host. */

  it('is published in the site', () => {
    expect(existsSync(join(DOCS, PAGE))).toBe(true);
  });

  it('links only to files of the site, the releases page and links the site already carries', () => {
    const known = externalLinksOfSite();
    const missing = linksOf(PAGE)
      .filter((url) =>
        url.host === 'veloq.fit' ? siteFileOpenExportPage(url) === null : !known.has(url.href)
      )
      .map((url) => url.href);
    expect(missing).toEqual([]);
  });

  it('links the releases page, where the command-line unsealer is published', () => {
    expect(linksOf(PAGE).map((url) => url.href)).toContain(RELEASES);
  });

  it('links Connect, the page that pairs a browser with the phone', () => {
    const connect = linksOf(PAGE).find((url) => url.href === 'https://veloq.fit/connect');
    expect(connect).toBeDefined();
    expect(siteFileOpenExportPage(connect!)).not.toBeNull();
  });

  it.each(FOOTERS)('links the page from the footer of %s', (page) => {
    const html = readFileSync(join(DOCS, page), 'utf8');
    const footer = /<footer[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
    const links = [...footer.matchAll(/href="([^"]*)"/g)].map(
      (match) => new URL(match[1], `${HOST}${page}`).href
    );
    expect([page, links.filter((href) => href === LINK).length]).toEqual([page, 1]);
  });
});

/**
 * Scenario: the connect page is TypeScript under web/connect/, built into
 * content-hashed files that the deploy uploads. A browser that holds a cached
 * module from one deploy must never be handed a module from another.
 *
 * Expected behaviour: every script and style in the output carries a hash of
 * its content in its name, the page names exactly those files, a rebuild of
 * the same source gives the same names, an edit moves the script's name and
 * leaves the stylesheet's, nothing from an earlier build survives, and the
 * content security policy reaches the output byte for byte. The map renderer is
 * the app's vendored copy: its script, stylesheet and licence ship under hashed
 * names with the app's bytes, the page loads the script before its module, and a
 * copy that is not the bytes the app pins is refused.
 */
vaultDescribe('connect page build, vault cases', () => {
  const ROOT = resolve(__dirname, '../../..');
  const BUILD = join(ROOT, 'scripts/build-connect-page.mjs');
  const GUARD = join(ROOT, 'scripts/check-connect-page-local.mjs');
  const RENDERER = 'modules/veloqrs/assets/basemap/renderer';

  /** The app's locale bundles and type module, which the build reads beside the page. */
  const I18N = resolve(__dirname, '../../i18n');
  /** The app's source, which the page imports through its alias. */
  const APP_SOURCE = resolve(__dirname, '../..');

  const roots: string[] = [];

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** A scratch repository root holding a copy of the page's source. */
  function scratch(): string {
    const root = mkdtempSync(join(tmpdir(), 'connect-build-'));
    roots.push(root);
    mkdirSync(join(root, 'web'), { recursive: true });
    cpSync(join(ROOT, 'web/connect'), join(root, 'web/connect'), { recursive: true });
    // The page's token stylesheet embeds the app's fonts by a path two levels up.
    cpSync(join(ROOT, 'assets/fonts'), join(root, 'assets/fonts'), { recursive: true });
    // The page reads the engine's track and series encodings with the app's own decoders.
    mkdirSync(join(root, 'modules/veloqrs/src'), { recursive: true });
    for (const decoder of ['coords.ts', 'series.ts']) {
      cpSync(
        join(ROOT, 'modules/veloqrs/src', decoder),
        join(root, 'modules/veloqrs/src', decoder)
      );
    }
    // The renderer the app ships is copied, so a test can alter it. The source the
    // page imports is linked, all but the locale bundles, which a test edits.
    mkdirSync(join(root, RENDERER), { recursive: true });
    cpSync(join(ROOT, RENDERER), join(root, RENDERER), { recursive: true });
    mkdirSync(join(root, 'src'));
    for (const entry of readdirSync(APP_SOURCE)) {
      if (entry !== 'i18n') symlinkSync(join(APP_SOURCE, entry), join(root, 'src', entry));
    }
    cpSync(I18N, join(root, 'src/i18n'), { recursive: true });
    // The page imports React, which the bundler resolves from the root it builds.
    symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'));
    return root;
  }

  function run(script: string, args: string[]): { status: number; output: string } {
    const result = spawnSync('node', [script, ...args], { env: gitFreeEnv(), encoding: 'utf8' });
    return { status: result.status ?? -1, output: `${result.stdout}${result.stderr}` };
  }

  const build = (root: string) => run(BUILD, ['--root', root]);
  const outputOf = (root: string) => join(root, 'site/dist/connect');
  const files = (root: string) => readdirSync(outputOf(root)).sort();
  const page = (root: string) => readFileSync(join(outputOf(root), 'index.html'), 'utf8');

  /** The script and style names the page refers to. */
  function references(html: string): { script: string; style: string } {
    const script = html.match(/<script type="module" src="([^"]+)"/)?.[1];
    const style = html.match(/<link rel="stylesheet" href="([^"]+)"/)?.[1];
    if (!script || !style) throw new Error('the built page names no script or no style');
    return { script, style };
  }

  /** The index of the brace that closes the block opened at `open`. */
  function blockEnd(css: string, open: number): number {
    let depth = 0;
    for (let at = open; at < css.length; at++) {
      if (css[at] === '{') depth++;
      if (css[at] === '}' && --depth === 0) return at;
    }
    throw new Error('the block is never closed');
  }

  describe('connect page build', () => {
    it('names every script and style by a hash of its content, and the page names those files', () => {
      const root = scratch();
      expect(build(root)).toMatchObject({ status: 0 });

      const built = files(root);
      // The service worker keeps one name, so the page can register it before it knows any hash.
      const hashed = built.filter((name) => /\.(js|css)$/.test(name) && name !== 'sw.js');
      expect(hashed.length).toBeGreaterThanOrEqual(2);
      for (const name of hashed) expect(name).toMatch(/^[A-Za-z]+-[A-Z0-9]{8}\.(js|css)$/);

      const { script, style } = references(page(root));
      expect(built).toContain(script);
      expect(built).toContain(style);
      expect(script).toMatch(/^boot-[A-Z0-9]{8}\.js$/);
      expect(existsSync(join(outputOf(root), 'qr.LICENSE.txt'))).toBe(true);
    });

    it("holds Mantine's styles in a layer, with the kit's rules outside it so they win", () => {
      const root = scratch();
      expect(build(root)).toMatchObject({ status: 0 });
      const css = readFileSync(join(outputOf(root), references(page(root)).style), 'utf8');

      const open = css.search(/@layer mantine\s*\{/);
      expect(open).toBeGreaterThanOrEqual(0);
      const close = blockEnd(css, css.indexOf('{', open));
      const layer = css.slice(open, close + 1);
      expect(layer).toContain('box-sizing:border-box');
      expect(layer).not.toContain('data-kit=button');
      expect(css.slice(close + 1)).toContain('data-kit=button');
    });

    it("ships the app's renderer, stylesheet and licence under hashed names, named in the page for its first map to add", () => {
      const root = scratch();
      expect(build(root)).toMatchObject({ status: 0 });
      const html = page(root);
      const named = JSON.parse(/id="renderer-files">([^<]*)</.exec(html)?.[1] ?? '{}');
      const script = named.script as string;
      const style = named.stylesheet as string;
      expect(script).toMatch(/^maplibre-[A-Z0-9]{8}\.js$/);
      expect(style).toMatch(/^maplibre-[A-Z0-9]{8}\.css$/);
      expect(html).not.toMatch(/<script src=|rel="stylesheet" href="maplibre/);

      const app = (name: string) => readFileSync(join(ROOT, RENDERER, name));
      expect(readFileSync(join(outputOf(root), script as string))).toEqual(
        app('maplibre-gl-5.19.0.js')
      );
      expect(readFileSync(join(outputOf(root), style as string))).toEqual(
        app('maplibre-gl-5.19.0.css')
      );
      const licence = files(root).find((name) => /^maplibre\.LICENSE-[A-Z0-9]{8}\.txt$/.test(name));
      expect(licence).toBeDefined();
      expect(readFileSync(join(outputOf(root), licence as string))).toEqual(app('LICENSE.txt'));
    });

    it("bundles the app's map styles without the native modules its theme index reaches", () => {
      const root = scratch();
      expect(build(root)).toMatchObject({ status: 0 });
      const own = files(root).filter((name) => /^(main|boot|chunk)-.*\.js$/.test(name));
      const bundled = own
        .map((name) => readFileSync(join(outputOf(root), name), 'utf8'))
        .join('\n');
      expect(bundled).toContain('https://tiles.openfreemap.org/planet');
      expect(bundled).not.toContain('react-native');
    });

    it("bundles the app's insight generators and formatting without the native modules they reach for", () => {
      const root = scratch();
      expect(build(root)).toMatchObject({ status: 0 });
      const own = files(root).filter((name) => name.endsWith('.js') && name !== 'sw.js');
      const bundled = own
        .map((name) => readFileSync(join(outputOf(root), name), 'utf8'))
        .join('\n');
      // A key only the generators and the formatting module carry.
      expect(bundled).toContain('insights.efficiencyTrend.quantity');
      expect(bundled).toContain('units.hoursMinutes');
      expect(bundled).not.toContain('react-native');
      expect(bundled).not.toContain('expo-localization');
    });

    it('refuses a renderer that is not the bytes the app pins', () => {
      const root = scratch();
      const renderer = join(root, RENDERER, 'maplibre-gl-5.19.0.js');
      writeFileSync(renderer, `${readFileSync(renderer, 'utf8')}\n`);
      const result = build(root);
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('is not the bytes');
    });

    it('refuses a renderer with no licence beside it', () => {
      const root = scratch();
      rmSync(join(root, RENDERER, 'LICENSE.txt'));
      const result = build(root);
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('LICENSE.txt is missing');
    });

    it("leaves the renderer's names alone on an edit to the page", () => {
      const root = scratch();
      build(root);
      const named = () => files(root).filter((name) => name.startsWith('maplibre'));
      const before = named();
      const link = join(root, 'web/connect/link.ts');
      writeFileSync(link, readFileSync(link, 'utf8').replace('= 110;', '= 111;'));
      build(root);
      expect(named()).toEqual(before);
    });

    it('gives the same names when the same source is built twice', () => {
      const root = scratch();
      build(root);
      const first = files(root);
      build(root);
      expect(files(root)).toEqual(first);
    });

    it('moves the script name on a one-byte edit and leaves the style name alone', () => {
      const root = scratch();
      build(root);
      const before = references(page(root));

      const link = join(root, 'web/connect/link.ts');
      writeFileSync(link, readFileSync(link, 'utf8').replace('= 110;', '= 111;'));
      expect(build(root)).toMatchObject({ status: 0 });
      const after = references(page(root));

      expect(after.script).not.toBe(before.script);
      expect(after.style).toBe(before.style);
    });

    it('removes what an earlier build left, so a stale file cannot ride along', () => {
      const root = scratch();
      mkdirSync(outputOf(root), { recursive: true });
      writeFileSync(join(outputOf(root), 'app-STALE123.js'), 'export {}');
      writeFileSync(join(outputOf(root), 'link.js'), 'export {}');
      expect(build(root)).toMatchObject({ status: 0 });
      expect(files(root)).not.toContain('app-STALE123.js');
      expect(files(root)).not.toContain('link.js');
    });

    it('carries the content security policy over byte for byte', () => {
      const root = scratch();
      build(root);
      const policy = (html: string) => html.match(/<meta[^>]*Content-Security-Policy[^>]*>/s)?.[0];
      const template = readFileSync(join(root, 'web/connect/index.html'), 'utf8');
      expect(policy(template)).toBeDefined();
      expect(policy(page(root))).toBe(policy(template));
    });

    it('refuses a template that does not load the entry script', () => {
      const root = scratch();
      const template = join(root, 'web/connect/index.html');
      writeFileSync(template, readFileSync(template, 'utf8').replace('boot.ts', 'missing.ts'));
      const result = build(root);
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('index.html does not load boot.ts');
    });
  });

  /** The protocol range the engine renders into the page's schema input. */
  const protocols = () => {
    const table = JSON.parse(readFileSync(join(ROOT, 'web/connect/methods.json'), 'utf8')) as {
      protocol: number;
      minProtocol: number;
    };
    return { max: table.protocol, min: table.minProtocol };
  };

  const builds = (root: string) =>
    JSON.parse(readFileSync(join(outputOf(root), 'builds.json'), 'utf8')) as {
      path: string;
      min: number;
      max: number;
    }[];

  describe('connect page versioned builds', () => {
    it('publishes the current build also at the path of its newest protocol', () => {
      const root = scratch();
      expect(build(root)).toMatchObject({ status: 0 });
      const { max } = protocols();
      const versioned = join(outputOf(root), `v${max}`);

      const here = references(page(root));
      const there = references(readFileSync(join(versioned, 'index.html'), 'utf8'));
      expect(there).toEqual(here);
      for (const name of [here.script, here.style]) {
        expect(readFileSync(join(versioned, name))).toEqual(
          readFileSync(join(outputOf(root), name))
        );
      }
    });

    it('reaches the shared icon from the versioned page, one directory further up', () => {
      const root = scratch();
      build(root);
      const { max } = protocols();
      const icon = (html: string) => html.match(/<link rel="icon"[^>]*href="([^"]+)"/)?.[1];
      expect(icon(page(root))).toBe('../icon.png');
      expect(icon(readFileSync(join(outputOf(root), `v${max}`, 'index.html'), 'utf8'))).toBe(
        '../../icon.png'
      );
    });

    it('lists the current build with the range it speaks, for the page to find an older one', () => {
      const root = scratch();
      build(root);
      const { min, max } = protocols();
      expect(builds(root)).toEqual([{ path: `v${max}/`, min, max }]);
    });

    it('leaves no versioned build from an earlier run', () => {
      const root = scratch();
      mkdirSync(join(outputOf(root), 'v1'), { recursive: true });
      writeFileSync(join(outputOf(root), 'v1/index.html'), '<html></html>');
      build(root);
      expect(existsSync(join(outputOf(root), 'v1'))).toBe(false);
    });

    /** The scratch root as a repository, with its page committed under a name. */
    function committed(root: string): string {
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: root, env: gitFreeEnv(), encoding: 'utf8' }).trim();
      git('init', '-q');
      mkdirSync(join(root, 'scripts'), { recursive: true });
      cpSync(BUILD, join(root, 'scripts/build-connect-page.mjs'));
      cpSync(join(ROOT, 'scripts/lib'), join(root, 'scripts/lib'), { recursive: true });
      git('add', 'web/connect', 'scripts', 'src', 'modules', 'assets');
      git('commit', '-q', '-m', 'the page as it was');
      return git('rev-parse', 'HEAD');
    }

    it('builds each kept page from its commit at its own path, and lists it', () => {
      const root = scratch();
      const ref = committed(root);
      const link = join(root, 'web/connect/link.ts');
      writeFileSync(link, readFileSync(link, 'utf8').replace('= 110;', '= 111;'));
      writeFileSync(
        join(root, 'web/connect/kept.json'),
        JSON.stringify([{ path: 'v1/', min: 1, max: 1, ref }])
      );

      expect(build(root)).toMatchObject({ status: 0 });
      const kept = join(outputOf(root), 'v1');
      const keptScript = references(readFileSync(join(kept, 'index.html'), 'utf8')).script;
      expect(existsSync(join(kept, keptScript))).toBe(true);
      expect(keptScript).not.toBe(references(page(root)).script);
      expect(builds(root).map((entry) => entry.path)).toEqual([`v${protocols().max}/`, 'v1/']);
      expect(builds(root)[1]).toEqual({ path: 'v1/', min: 1, max: 1 });
    });

    it('fails when a kept page names a commit that does not exist', () => {
      const root = scratch();
      committed(root);
      writeFileSync(
        join(root, 'web/connect/kept.json'),
        JSON.stringify([{ path: 'v1/', min: 1, max: 1, ref: 'deadbeef' }])
      );
      const result = build(root);
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('deadbeef');
    });

    it('refuses a kept page whose path would overwrite the current build', () => {
      const root = scratch();
      const ref = committed(root);
      writeFileSync(
        join(root, 'web/connect/kept.json'),
        JSON.stringify([{ path: `v${protocols().max}/`, min: 1, max: 1, ref }])
      );
      const result = build(root);
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('already');
    });
  });

  describe('connect page locale chunks', () => {
    const locales = () => JSON.parse(readFileSync(join(I18N, 'locales/en-GB.json'), 'utf8'));

    /** The manifest the page carries: tag to chunk path. */
    function manifest(html: string): Record<string, string> {
      const raw = html.match(
        /<script type="application\/json" id="locale-chunks">([^<]*)<\/script>/
      )?.[1];
      if (!raw) throw new Error('the built page carries no locale manifest');
      return JSON.parse(raw);
    }

    const leaves = (value: unknown, prefix = ''): string[] =>
      value && typeof value === 'object'
        ? Object.entries(value).flatMap(([key, child]) => leaves(child, `${prefix}${key}.`))
        : [prefix];

    it('emits one hashed chunk per supported locale, named by the page', () => {
      const root = scratch();
      expect(build(root)).toMatchObject({ status: 0 });
      const chunks = manifest(page(root));
      const { SUPPORTED_LOCALES } = jest.requireActual('../../i18n/types');
      expect(Object.keys(chunks).sort()).toEqual([...SUPPORTED_LOCALES].sort());
      const held = readdirSync(join(outputOf(root), 'locales')).sort();
      expect(held).toEqual(
        Object.values(chunks)
          .map((path) => path.replace('locales/', ''))
          .sort()
      );
      for (const path of Object.values(chunks)) {
        expect(path).toMatch(/^locales\/[A-Za-z0-9-]+-[0-9a-f]{8,}\.json$/);
      }
    });

    it('holds only the page namespaces, and every key en-GB holds, in each chunk', () => {
      const root = scratch();
      build(root);
      const names: string[] = JSON.parse(
        readFileSync(join(ROOT, 'web/connect/namespaces.json'), 'utf8')
      );
      expect(names).toContain('connectPage');
      const expected = leaves(locales().connectPage).sort();
      for (const path of Object.values(manifest(page(root)))) {
        const chunk = JSON.parse(readFileSync(join(outputOf(root), path), 'utf8'));
        expect(Object.keys(chunk)).toEqual(names);
        // A language with more plural forms than English holds extra forms, never fewer keys.
        const base = (key: string) => key.replace(/_(zero|one|two|few|many|other)\.$/, '.');
        const own = new Set(leaves(chunk.connectPage).map(base));
        expect(expected.map(base).filter((key) => !own.has(key))).toEqual([]);
      }
    });

    it('names a chunk by its content, so an edited string moves only that locale', () => {
      const root = scratch();
      build(root);
      const before = manifest(page(root));
      const file = join(root, 'src/i18n/locales/fr.json');
      writeFileSync(file, readFileSync(file, 'utf8').replace('Non associé', 'Non lié'));
      build(root);
      const after = manifest(page(root));
      expect(after.fr).not.toBe(before.fr);
      expect(after.ja).toBe(before.ja);
    });
  });

  describe('connect page local guard on the build', () => {
    it('reads the versioned builds too, and fails a foreign import in one', () => {
      const root = scratch();
      build(root);
      expect(run(GUARD, ['--root', root])).toMatchObject({ status: 0 });
      const versioned = join(outputOf(root), `v${protocols().max}`);
      const { script } = references(readFileSync(join(versioned, 'index.html'), 'utf8'));
      writeFileSync(
        join(versioned, script),
        `import 'https://cdn.example.com/x.js';\n${readFileSync(join(versioned, script), 'utf8')}`
      );
      expect(run(GUARD, ['--root', root])).toMatchObject({ status: 1 });
    });

    it('passes the built output, and the template it was built from', () => {
      const root = scratch();
      build(root);
      expect(run(GUARD, ['--root', root])).toMatchObject({ status: 0 });
    });

    it('fails when the template gains a script from another origin', () => {
      const root = scratch();
      build(root);
      const template = join(root, 'web/connect/index.html');
      writeFileSync(
        template,
        readFileSync(template, 'utf8').replace(
          '</head>',
          '<script src="https://cdn.example.com/x.js"></script></head>'
        )
      );
      const result = run(GUARD, ['--root', root]);
      expect(result.status).toBe(1);
      expect(result.output).toContain('cdn.example.com');
    });

    it('fails a built script that imports from another origin', () => {
      const root = scratch();
      build(root);
      const { script } = references(page(root));
      writeFileSync(
        join(outputOf(root), script),
        `import 'https://cdn.example.com/x.js';\n${readFileSync(join(outputOf(root), script), 'utf8')}`
      );
      expect(run(GUARD, ['--root', root])).toMatchObject({ status: 1 });
    });

    it('fails when there is no page to judge', () => {
      const root = mkdtempSync(join(tmpdir(), 'connect-empty-'));
      roots.push(root);
      expect(run(GUARD, ['--root', root])).toMatchObject({ status: 1 });
    });
  });
});
