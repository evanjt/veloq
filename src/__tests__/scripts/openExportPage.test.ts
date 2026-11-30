/**
 * Scenario: an athlete who opens an exported backup on a computer follows the link the export's
 * warning gives, or a footer of the site.
 * Expected behaviour: the page is published in the site, links only to files of the site (the
 * connect build included), to the releases page, or to external links the other pages already
 * carry, and every footer that carries "Delete your data" carries a link to it.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO = resolve(__dirname, '../../..');
const BUILD = join(REPO, 'scripts/build-connect-page.mjs');
const DOCS = join(REPO, 'docs');
const HOST = 'https://veloq.fit/';
const PAGE = 'open-export/index.html';
const LINK = 'https://veloq.fit/open-export';
const RELEASES = 'https://github.com/evanjt/veloq/releases';
/** The pages whose footer carries "Delete your data", and so this page's link. */
const FOOTERS = [
  'index.html',
  'privacy/index.html',
  'terms/index.html',
  'delete-data/index.html',
  PAGE,
];

let site: string;

beforeAll(() => {
  site = mkdtempSync(join(tmpdir(), 'open-export-site-'));
  cpSync(DOCS, site, { recursive: true });
  execFileSync('node', [BUILD, '--out', join(site, 'connect')], { stdio: 'pipe' });
}, 300_000);

afterAll(() => {
  if (site) rmSync(site, { recursive: true, force: true });
});

/** The file of the site a `veloq.fit` URL names, a directory meaning its `index.html`. */
function siteFile(url: URL): string | null {
  if (url.host !== 'veloq.fit') return null;
  const file = join(site, decodeURIComponent(url.pathname));
  if (existsSync(file) && statSync(file).isFile()) return file;
  if (existsSync(join(file, 'index.html'))) return join(file, 'index.html');
  return null;
}

/** The `href` of each anchor in a page of `docs/`, resolved against the page's own address. */
function linksOf(pagePath: string): URL[] {
  const html = readFileSync(join(DOCS, pagePath), 'utf8');
  return [...html.matchAll(/href="([^"]*)"/g)].map(
    (match) => new URL(match[1], `${HOST}${pagePath}`)
  );
}

/** The external links the rest of the site already carries, so this page adds no new host. */
function externalLinksOfSite(): Set<string> {
  return new Set(
    linksOf('delete-data/index.html')
      .filter((url) => url.host !== 'veloq.fit')
      .map((url) => url.href)
  );
}

it('is published in the site', () => {
  expect(existsSync(join(DOCS, PAGE))).toBe(true);
});

it('links only to files of the site, the releases page and links the site already carries', () => {
  const known = externalLinksOfSite();
  const missing = linksOf(PAGE)
    .filter((url) => (url.host === 'veloq.fit' ? siteFile(url) === null : !known.has(url.href)))
    .map((url) => url.href);
  expect(missing).toEqual([]);
});

it('links the releases page, where the command-line unsealer is published', () => {
  expect(linksOf(PAGE).map((url) => url.href)).toContain(RELEASES);
});

it('links Connect, the page that pairs a browser with the phone', () => {
  const connect = linksOf(PAGE).find((url) => url.href === 'https://veloq.fit/connect');
  expect(connect).toBeDefined();
  expect(siteFile(connect!)).not.toBeNull();
});

it.each(FOOTERS)('links the page from the footer of %s', (page) => {
  const html = readFileSync(join(DOCS, page), 'utf8');
  const footer = /<footer[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
  const links = [...footer.matchAll(/href="([^"]*)"/g)].map(
    (match) => new URL(match[1], `${HOST}${page}`).href
  );
  expect([page, links.filter((href) => href === LINK).length]).toEqual([page, 1]);
});
