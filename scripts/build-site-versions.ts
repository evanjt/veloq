#!/usr/bin/env npx tsx
// Points each versioned page of the site at its newest released version.
//
// The site is published from main, which describes the next release before it is out. A page
// whose `index.html` names its release in `<meta name="veloq-release" content="0.5" />` is
// versioned: its folders named for a release (`0.4/`) hold its older versions, and the
// `index.html` is the newest. A version is released once a release tag (`x.y.z`) reaches it.
//
// The deploy writes every version to its own folder, out of search, and the newest released
// one to the page's address too. So the next release's page is online at its folder before the
// release, and its tag moves the address to it. A version shows the notice its state needs,
// written in the page as a hidden `data-version-notice="older"` or `"upcoming"` block: older
// below the address's version, upcoming above the newest tag. While no version is released the
// address serves the oldest, with its upcoming notice. Pages move between folders, so a link in
// one must be absolute.
//
// The docs are versioned by building each release's own tree instead, which lib/docsVersions.ts
// does with the same tags, replacing <site>/docs.
//
// Usage: npx tsx scripts/build-site-versions.ts <site> [--tags <file>] [--dry-run]
// The release tags come from `git tag --list`, or one per line from `--tags`.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { buildDocsVersions, keptDocsReleases, tagHasDocs } from './lib/docsVersions';

export type VersionState = 'current' | 'older' | 'upcoming';

export interface PageVersion {
  release: string;
  state: VersionState;
  source: string;
}

export interface VersionedPage {
  /** The page's folder under the site, `/` separated. */
  path: string;
  /** The version its address serves. */
  current: string;
  /** The newest release tag, which every version above is labelled as not reaching. */
  released: string | null;
  versions: PageVersion[];
}

const RELEASE_META = /<meta name="veloq-release" content="([^"]+)"\s*\/?>/;
const RELEASE = /^(\d+)\.(\d+)(?:\.(\d+))?$/;
const RELEASE_TAG = /^v?(\d+)\.(\d+)\.(\d+)$/;
// A notice holds no block of its own, so its first closing tag ends it.
const NOTICE = /[ \t]*<div\b([^>]*)\bdata-version-notice="(\w+)"([^>]*)>[\s\S]*?<\/div>[ \t]*\n?/g;
const RELATIVE_LINK = /\b(?:src|href)="(?![a-z][a-z0-9+.-]*:|\/|#)([^"]*)"/gi;
const NOINDEX = '<meta name="robots" content="noindex" />';
// An element naming a release, such as a changelog heading. Its label sits inside it, so the
// element itself must not be one the page's translations rewrite.
const RELEASE_ELEMENT =
  /(<([a-z][a-z0-9]*)\b[^>]*\bdata-release="([^"]+)"[^>]*>)([\s\S]*?)(<\/\2>)/gi;
const UNRELEASED_LABEL =
  ' <span class="unreleased" data-i18n="version.unreleased">unreleased</span>';

function parts(release: string): [number, number, number] {
  const match = RELEASE.exec(release) ?? RELEASE_TAG.exec(release);
  if (!match) throw new Error(`${release} is not a release`);
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

function compare(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The newest release among the tags, or null. Pre-releases and other tags do not count. */
export function releasedFrom(tags: string[]): string | null {
  const releases = tags.map((tag) => tag.trim()).filter((tag) => RELEASE_TAG.test(tag));
  const newest = releases.sort(compare).at(-1);
  return newest ? newest.replace(/^v/, '') : null;
}

function findPages(site: string): { path: string; newest: string; dir: string }[] {
  const found: { path: string; newest: string; dir: string }[] = [];
  const walk = (dir: string) => {
    const index = join(dir, 'index.html');
    const newest = existsSync(index) ? RELEASE_META.exec(readFileSync(index, 'utf8'))?.[1] : null;
    if (newest) found.push({ path: relative(site, dir).split('\\').join('/'), newest, dir });
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') {
        continue;
      }
      // A versioned page's release folders are its versions, not pages of their own.
      if (newest && RELEASE.test(entry.name)) continue;
      walk(join(dir, entry.name));
    }
  };
  walk(site);
  return found;
}

function noticesIn(html: string): Set<string> {
  return new Set([...html.matchAll(NOTICE)].map((match) => match[2] ?? ''));
}

/** Every versioned page under `site`, and where each version goes with `released` the newest tag. */
export function planSiteVersions(site: string, released: string | null): VersionedPage[] {
  return findPages(site).map(({ path, newest, dir }) => {
    const name = path || '/';
    const releases = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && RELEASE.test(entry.name))
      .map((entry) => entry.name);
    for (const release of releases) {
      if (compare(release, newest) >= 0) {
        throw new Error(`${name}/${release} is not older than the page's own release, ${newest}`);
      }
    }
    const sources = [
      ...releases.map((release) => ({ release, source: join(dir, release, 'index.html') })),
      { release: newest, source: join(dir, 'index.html') },
    ].sort((a, b) => compare(a.release, b.release));

    const reached = sources.filter(({ release }) => released && compare(release, released) <= 0);
    const current = (reached.at(-1) ?? sources[0])?.release ?? newest;
    const versions = sources.map(({ release, source }): PageVersion => {
      const order = compare(release, current);
      const isReleased = released !== null && compare(release, released) <= 0;
      const state: VersionState = order < 0 ? 'older' : isReleased ? 'current' : 'upcoming';
      return { release, state, source };
    });

    for (const { release, state, source } of versions) {
      if (!existsSync(source)) throw new Error(`${name}/${release} has no index.html`);
      const html = readFileSync(source, 'utf8');
      const named = RELEASE_META.exec(html)?.[1];
      if (named && compare(named, release) !== 0) {
        throw new Error(`${name}/${release} names its release as ${named}`);
      }
      const relativeLinks = [...html.matchAll(RELATIVE_LINK)].map((match) => match[1] ?? '');
      if (relativeLinks.length > 0) {
        throw new Error(
          `${name}/${release} has links relative to its folder, which break when it moves: ${relativeLinks.join(', ')}`
        );
      }
      for (const [, open = '', , named = ''] of html.matchAll(RELEASE_ELEMENT)) {
        parts(named);
        if (/\bdata-i18n=/.test(open)) {
          throw new Error(
            `${name}/${release} translates an element naming release ${named}, which would drop its label`
          );
        }
      }
      if (state !== 'current' && !noticesIn(html).has(state)) {
        throw new Error(`${name}/${release} has no ${state} notice, which it shows as ${state}`);
      }
    }
    return { path, current, released, versions };
  });
}

/** The page with only the notice for `state` left, and shown. */
function withNotice(html: string, state: VersionState): string {
  return html.replace(NOTICE, (block: string, _before: string, notice: string) =>
    notice === state ? block.replace(/^(\s*<div\b[^>]*?)\s+hidden(?=[\s>])/, '$1') : ''
  );
}

/** The page with every element naming a release above `released` labelled unreleased. */
function labelUnreleased(html: string, released: string | null): string {
  return html.replace(
    RELEASE_ELEMENT,
    (whole: string, open: string, _tag: string, release: string, inner: string, close: string) =>
      released !== null && compare(release, released) <= 0
        ? whole
        : `${open}${inner}${UNRELEASED_LABEL}${close}`
  );
}

export function outOfSearch(html: string): string {
  if (html.includes('name="robots"')) return html;
  return html.replace('</head>', `  ${NOINDEX}\n  </head>`);
}

/** Write the plan into `site`: each version to its folder, the current one to the address too. */
export function writeSiteVersions(site: string, plan: VersionedPage[]): void {
  const texts = new Map(
    plan.flatMap((page) =>
      page.versions.map(
        (version) => [version.source, readFileSync(version.source, 'utf8')] as const
      )
    )
  );
  for (const page of plan) {
    for (const version of page.versions) {
      const html = labelUnreleased(
        withNotice(texts.get(version.source) ?? '', version.state),
        page.released
      );
      const folder = join(site, page.path, version.release);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'index.html'), outOfSearch(html));
      if (version.release === page.current)
        writeFileSync(join(site, page.path, 'index.html'), html);
    }
  }
}

/** Plan, then write. Nothing is written when any page fails its checks. */
export function buildSiteVersions(site: string, released: string | null): VersionedPage[] {
  const plan = planSiteVersions(site, released);
  writeSiteVersions(site, plan);
  return plan;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--tags');
  const site = args.find((arg, i) => !arg.startsWith('--') && !(at >= 0 && i === at + 1));
  if (!site) {
    console.error('usage: build-site-versions <site> [--tags <file>] [--dry-run]');
    process.exit(2);
  }
  const tags =
    at >= 0
      ? readFileSync(args[at + 1] ?? '', 'utf8').split('\n')
      : execFileSync('git', ['tag', '--list'], { encoding: 'utf8' }).split('\n');
  const released = releasedFrom(tags);
  try {
    const plan = args.includes('--dry-run')
      ? planSiteVersions(site, released)
      : buildSiteVersions(site, released);
    console.log(`newest release tag: ${released ?? 'none'}`);
    for (const page of plan) {
      const rest = page.versions.map((version) => `${version.release} ${version.state}`);
      console.log(`/${page.path}/ serves ${page.current} (${rest.join(', ')})`);
    }
    const docs = args.includes('--dry-run')
      ? keptDocsReleases(tags, tagHasDocs(process.cwd()))
      : buildDocsVersions(site, { repo: process.cwd(), tags, outOfSearch });
    for (const { base, tag } of docs) console.log(`${base}/ serves the docs of ${tag}`);
    if (docs.length === 0) console.log('no release has docs, so none are served');
  } catch (error) {
    console.error(`build-site-versions: ${(error as Error).message}`);
    process.exit(1);
  }
}
