/**
 * The links the docs pages write, and the check that each one reaches a page the site serves.
 *
 * The docs are served under a base (`/docs`, or a release's own), so a link from one docs page to
 * another is written relative to the page: `in-five-minutes/` from a section's index, `../` from a
 * page one folder down. A root-absolute link to a docs page leaves the base out and names no page,
 * so the check refuses it. A root-absolute link is right only to a hand-written page the site
 * serves at its own address, such as the privacy policy under site/static.
 *
 * A page's address is the one the build writes it at, from its path under the content root:
 * `routes-and-sections/index.md` is `/routes-and-sections/`, and `advanced/tuning.md` is
 * `/routes-and-sections/advanced/tuning/`, the folder a relative link resolves against.
 */

import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { PAGES_DIR } from './docsFacts';
import { DOCS_LABEL_LOCALE, readPages, type DocPage } from './docsLabels';

export type { DocPage };

/** Where the hand-written pages live; each one is served at the address of its path. */
const STATIC_DIR = 'site/static';

/** A link target a page writes, as a Markdown link's address or an HTML href. */
export const LINK_TARGET = /(?:\]\(|href=")([^)\s"]*)/g;

/** A URL scheme, such as `https:` or `mailto:`. */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The address a docs page is served at, from its path under the content root. */
export function pageAddress(within: string): string {
  const folder = within.replace(/(^|\/)index\.mdx?$/, '').replace(/\.mdx?$/, '');
  return folder === '' ? '/' : `/${folder}/`;
}

/** The address a page at `path` (from the repository root) is served at. */
export function addressOfPage(path: string): string {
  const within = path.startsWith(`${PAGES_DIR}/`) ? path.slice(PAGES_DIR.length + 1) : path;
  return pageAddress(within);
}

/**
 * The addresses the docs pages are served at, from the pages read off the tree. A language serves
 * every English page too, in English with a notice, wherever it has no page of its own, so each
 * English address also exists under each language the tree holds a page for.
 */
export function docsAddresses(pages: DocPage[]): Set<string> {
  const addresses = new Set(pages.map((page) => addressOfPage(page.path)));
  const languages = new Set(
    pages
      .map((page) => addressOfPage(page.path).split('/')[1] ?? '')
      .filter((first) => Object.hasOwn(DOCS_LABEL_LOCALE, first))
  );
  for (const address of [...addresses]) {
    const first = address.split('/')[1] ?? '';
    if (Object.hasOwn(DOCS_LABEL_LOCALE, first)) continue;
    for (const language of languages) addresses.add(`/${language}${address}`);
  }
  return addresses;
}

/**
 * The address a link names, resolved against the page it is on, without its fragment or query.
 * Undefined for a link that leaves the site alone: an external one or a fragment.
 */
export function linkAddress(pageAt: string, url: string): string | undefined {
  if (url.startsWith('#') || url.startsWith('//') || SCHEME.test(url)) {
    return undefined;
  }
  return new URL(url, `https://docs.invalid${pageAt}`).pathname;
}

/** Whether a hand-written page under site/static is served at the address. */
export function staticAddress(root: string, address: string): boolean {
  const path = join(root, STATIC_DIR, address);
  if (address.endsWith('/')) return existsSync(join(path, 'index.html'));
  return existsSync(path) && statSync(path).isFile();
}

/**
 * Each link that names no page the site serves, once per page and link. A root-absolute link to a
 * docs page is refused even though its address exists, since it leaves the base out.
 */
export function linkProblems(
  pages: DocPage[],
  docs: Set<string>,
  isStatic: (address: string) => boolean
): string[] {
  const problems: string[] = [];
  for (const page of pages) {
    const pageAt = addressOfPage(page.path);
    const seen = new Set<string>();
    for (const [, url = ''] of page.body.matchAll(LINK_TARGET)) {
      if (seen.has(url)) continue;
      seen.add(url);
      if (url === '') {
        problems.push(`${page.path}: a link with no address names no page`);
        continue;
      }
      const target = linkAddress(pageAt, url);
      if (target === undefined) continue;
      const rooted = url.startsWith('/');
      if (docs.has(target)) {
        if (rooted) {
          problems.push(
            `${page.path}: the link ${url} is root-absolute and leaves out the docs' base; write it relative to this page`
          );
        }
        continue;
      }
      if (rooted && isStatic(target)) continue;
      problems.push(
        `${page.path}: the link ${url} names no docs page${rooted ? ' or hand-written page' : ''}`
      );
    }
  }
  return problems;
}

/** Everything wrong between the docs' links and the pages the tree holds, read from `root`. */
export function checkDocLinks(root: string): string[] {
  const pages = readPages(root);
  return linkProblems(pages, docsAddresses(pages), (address) => staticAddress(root, address));
}
