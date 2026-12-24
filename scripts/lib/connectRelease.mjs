// Which commit the live Connect page is built from, and whether the live page still matches the
// hashes its build wrote. Both decisions are pure so the workflows only run them.
//
// The host supplies the page's code on each visit, so the page is a released artefact: built from
// the newest release tag that holds it, never from whatever main holds now. Until a tag holds the
// page, it is built from a named commit on main whose gates passed.

const RELEASE_TAG = /^v?(\d+)\.(\d+)\.(\d+)$/;

/** What a tag must hold to be a source of the page. */
export const CONNECT_ENTRY = 'web/connect/App.tsx';

/**
 * The commit to build the page from.
 *
 * `override` is a commit named by a manual run. Otherwise the newest release tag for which
 * `hasConnect` is true. With none, `fallback` is used, which is a main commit whose gates passed.
 *
 * @param {{tags: string[], hasConnect: (tag: string) => boolean, override?: string, fallback: string}} input
 * @returns {{ref: string, kind: 'commit' | 'tag' | 'fallback'}}
 */
export function pickConnectSource({ tags, hasConnect, override, fallback }) {
  if (override) return { ref: override, kind: 'commit' };
  const newest = tags
    .flatMap((raw) => {
      const match = RELEASE_TAG.exec(raw.trim());
      return match ? [{ tag: match[0], order: match.slice(1, 4).map(Number) }] : [];
    })
    .sort((a, b) => b.order[0] - a.order[0] || b.order[1] - a.order[1] || b.order[2] - a.order[2])
    .find(({ tag }) => hasConnect(tag));
  return newest ? { ref: newest.tag, kind: 'tag' } : { ref: fallback, kind: 'fallback' };
}

/**
 * The commit a deploy keeps the page at while the gates are red: the source the newest recent
 * successful deploy recorded beside its manifest. `runs` are those deploys, newest first, and
 * `readSource(id)` gives a run's recorded commit, or null when it kept none (no manifest, expired
 * after its retention, or unreadable). With none, `fallback` is built from, so a red gate with no
 * earlier manifest still deploys the docs.
 *
 * @param {{runs: string[], readSource: (id: string) => Promise<string | null>, fallback: string}} input
 * @returns {Promise<{ref: string, kind: 'previous' | 'fallback'}>}
 */
export async function pickKeptSource({ runs, readSource, fallback }) {
  for (const id of runs) {
    const source = ((await readSource(id)) ?? '').trim();
    if (source) return { ref: source, kind: 'previous' };
  }
  return { ref: fallback, kind: 'fallback' };
}

const HTML_FILE = /\.html?$/;

/**
 * Compares the live page with the manifest its build wrote.
 *
 * `fetchBytes(path)` returns the live bytes of a file under `/connect/`, or null when the host
 * serves none. `sha256(bytes)` hashes them. Every manifest file is read. `extraFiles` are paths
 * a live page names that the manifest does not, such as a script tag added to the page.
 *
 * @returns {Promise<string[]>} one line per difference, empty when the page matches
 */
export async function compareLivePage({ manifest, fetchBytes, sha256, referencedPaths }) {
  const problems = [];
  for (const [path, hash] of Object.entries(manifest)) {
    const bytes = await fetchBytes(path);
    if (bytes === null) problems.push(`${path} is missing from the live page`);
    else if (sha256(bytes) !== hash) problems.push(`${path} differs from its build`);
    else if (HTML_FILE.test(path) && referencedPaths) {
      for (const named of referencedPaths(path, bytes)) {
        if (!(named in manifest))
          problems.push(`${path} names ${named}, which is not in the manifest`);
      }
    }
  }
  return problems;
}

const BASE = 'https://connect.invalid/connect/';

/**
 * The files a page's `src` and `href` attributes name that are served beside it, as paths under
 * `/connect/`. Each is resolved against the page's own path, and one that leaves `/connect/`, such
 * as the shared icon above it, is not a file of the page and is left out.
 */
export function localReferences(html, page = 'index.html') {
  const names = new Set();
  const from = new URL(page, BASE);
  for (const [, value] of html.matchAll(/\b(?:src|href)="([^"#?]+)[^"]*"/g)) {
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(value)) continue;
    const resolved = new URL(value, from);
    if (resolved.origin !== new URL(BASE).origin || !resolved.pathname.startsWith('/connect/'))
      continue;
    names.add(resolved.pathname.slice('/connect/'.length));
  }
  return [...names];
}
