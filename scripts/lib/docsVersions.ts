// The docs the public site serves: the newest release at /docs/, and each older kept release
// at /docs/<minor>/, every one built from its own release tag so its text, labels and pictures
// stay together. The docs main describes are not released, so they are not among them.
//
// A release's tag is asked to build itself: `node site/build.mjs --docs-only --out DIR`, told in
// VELOQ_DOCS_VERSIONS which versions there are and in VELOQ_DOCS_VERSION which one it is. Every
// later release has to keep answering that, as each deploy rebuilds every kept release.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * How many releases keep their docs online. GitHub Pages takes a site of at most 1 GB, and one
 * version measured 48 MB with trial pictures (2026-12-17), so five are about a quarter of it.
 */
const KEPT_RELEASES = 5;

/** What makes a release's tree one with docs, and what builds them there. */
export const DOCS_CONFIG = 'site/astro.config.mjs';
export const DOCS_BUILD = 'site/build.mjs';

const RELEASE_TAG = /^v?(\d+)\.(\d+)\.(\d+)$/;
// Links in a page's text are written for the newest docs.
const NEWEST_LINK = /<a\b(?![^>]*\bdata-newest-docs\b)[^>]*?\bhref="\/docs\/(?!\d+\.\d+\/)/g;

export interface DocsRelease {
  /** The minor release, `0.5`. */
  release: string;
  /** Its newest release tag, which it is built from. */
  tag: string;
  /** Where its docs are served. */
  base: string;
}

/** The releases whose docs are served, newest first, passing over tags with no docs to build. */
export function keptDocsReleases(tags: string[], hasDocs: (tag: string) => boolean): DocsRelease[] {
  const releases = tags
    .flatMap((raw) => {
      const match = RELEASE_TAG.exec(raw.trim());
      if (!match) return [];
      const [tag, major, minor, patch] = match;
      return [{ tag, order: [Number(major), Number(minor), Number(patch)] as const }];
    })
    .sort(({ order: a }, { order: b }) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);

  const kept: DocsRelease[] = [];
  for (const { tag, order } of releases) {
    if (kept.length === KEPT_RELEASES) break;
    const release = `${order[0]}.${order[1]}`;
    if (kept.some((other) => other.release === release) || !hasDocs(tag)) continue;
    kept.push({ release, tag, base: kept.length === 0 ? '/docs' : `/docs/${release}` });
  }
  return kept;
}

export function tagHasDocs(
  repo: string,
  env: NodeJS.ProcessEnv = process.env
): (tag: string) => boolean {
  return (tag) => {
    try {
      execFileSync('git', ['cat-file', '-e', `${tag}:${DOCS_CONFIG}`], {
        cwd: repo,
        env,
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  };
}

function installSite(tree: string): void {
  execFileSync('npm', ['ci', '--prefix', 'site'], { cwd: tree, stdio: 'inherit' });
}

/** Keep an older version out of search, and its pages' links inside it. */
function markOlder(dir: string, base: string, outOfSearch: (html: string) => string): void {
  for (const entry of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    if (!entry.endsWith('.html')) continue;
    const path = join(dir, entry);
    const html = readFileSync(path, 'utf8').replace(NEWEST_LINK, (link) =>
      link.replace(/href="\/docs\/$/, `href="${base}/`)
    );
    writeFileSync(path, outOfSearch(html));
  }
}

export interface DocsBuild {
  repo: string;
  tags: string[];
  outOfSearch: (html: string) => string;
  install?: (tree: string) => void;
  /** What git and the releases' builds run with. */
  env?: NodeJS.ProcessEnv;
}

/** Replace `<site>/docs` with the released docs, or with nothing while no release has any. */
export function buildDocsVersions(
  site: string,
  { repo, tags, outOfSearch, install = installSite, env = process.env }: DocsBuild
): DocsRelease[] {
  const kept = keptDocsReleases(tags, tagHasDocs(repo, env));
  const versions = JSON.stringify(kept.map(({ release, base }) => ({ release, base })));
  rmSync(join(site, 'docs'), { recursive: true, force: true });
  // Newest first, so each older version is copied into the folder the newest has made.
  for (const { release, tag, base } of kept) {
    const tree = mkdtempSync(join(tmpdir(), 'docs-release-'));
    const archive = `${tree}.tar`;
    try {
      execFileSync('git', ['archive', '--format=tar', '-o', archive, tag], { cwd: repo, env });
      execFileSync('tar', ['-xf', archive, '-C', tree]);
      install(tree);
      const out = join(tree, 'docs-out');
      execFileSync(process.execPath, [DOCS_BUILD, '--docs-only', '--out', out], {
        cwd: tree,
        stdio: 'inherit',
        env: { ...env, VELOQ_DOCS_VERSION: release, VELOQ_DOCS_VERSIONS: versions },
      });
      const built = join(out, 'docs');
      if (!existsSync(join(built, 'index.html'))) throw new Error(`${tag} built no docs`);
      if (base !== '/docs') markOlder(built, base, outOfSearch);
      cpSync(built, join(site, base), { recursive: true });
    } finally {
      rmSync(tree, { recursive: true, force: true });
      rmSync(archive, { force: true });
    }
  }
  return kept;
}
