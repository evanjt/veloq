import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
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

const ROOTConnectPageSelfHost = join(__dirname, '../../..');

type Step = {
  run?: string;
  uses?: string;
  with?: { files?: string; name?: string; path?: string };
};

const yaml = require('js-yaml') as {
  load: (source: string) => {
    jobs: Record<'cli' | 'connect-zip' | 'attest' | 'release', { steps: Step[] }>;
  };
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

  it('carries the licence text of every node_modules package the bundle was built from', () => {
    const notices = readFileSync(join(site, 'connect/THIRD_PARTY_NOTICES.txt'), 'utf8');
    for (const name of ['@mantine/core', 'dayjs']) {
      expect(notices).toContain(`${name} `);
    }
    expect(notices).toContain('Permission is hereby granted');
  }, 60_000);

  it('reads the notice of each package off the metafile inputs', () => {
    const script =
      "import('./scripts/lib/licenceNotices.mjs').then((m) => {" +
      "const mf = { inputs: { 'node_modules/@mantine/core/esm/a.mjs': {}, 'node_modules/dayjs/esm/index.js': {}, 'node_modules/react-remove-scroll-bar/dist/es2015/index.js': {}, 'web/connect/boot.ts': {} } };" +
      'process.stdout.write(JSON.stringify([m.bundledPackages(mf), m.licenceNotices(mf, process.cwd())]));})';
    const [packages, text] = JSON.parse(
      execFileSync(process.execPath, ['-e', script], {
        cwd: REPO,
        encoding: 'utf8',
        env: gitFreeEnv(),
      })
    );
    expect(packages).toEqual([
      'node_modules/@mantine/core',
      'node_modules/dayjs',
      'node_modules/react-remove-scroll-bar',
    ]);
    expect(text).toContain('@mantine/core ');
    // A package with no licence file still states its licence and author from its manifest.
    expect(text).toMatch(
      /react-remove-scroll-bar [\d.]+\n-+\nLicence: MIT\nAuthor: Anton Korzunov/
    );
    expect(text).toContain('dayjs ');
  });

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
      // A job with no write access builds the zip, the attest job collects it with the other
      // release files, and the publishing job attaches everything it collected.
      const zipSteps = workflow.jobs['connect-zip'].steps;
      const packageStep = zipSteps.find((s) =>
        /scripts\/package-connect-page\.mjs/.test(s.run ?? '')
      );
      expect(packageStep?.run).toMatch(/veloq-connect-/);
      const collected = workflow.jobs.attest.steps.some(
        (s) => s.with?.name === 'connect-zip' && s.with?.path === 'release'
      );
      expect(collected).toBe(true);
      const publish = workflow.jobs.release.steps.find((s) =>
        s.uses?.includes('action-gh-release')
      );
      expect(publish?.with?.files).toContain('release/*');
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
