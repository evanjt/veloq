/**
 * Scenario: the site is published from main, which describes the next release before it is
 * out, and a versioned page keeps its older versions in folders beside it.
 *
 * Expected behaviour: a page's address serves its newest released version, the one the newest
 * release tag reaches, and every version stays online at its own folder, out of search, showing
 * the notice its state needs.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import {
  buildSiteVersions,
  outOfSearch,
  planSiteVersions,
  releasedFrom,
} from '../../../scripts/build-site-versions';
import {
  buildDocsVersions,
  DOCS_BUILD,
  DOCS_CONFIG,
  keptDocsReleases,
} from '../../../scripts/lib/docsVersions';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

function page(body: string, notices: string[], release?: string): string {
  return [
    '<!doctype html>',
    '<html>',
    '  <head>',
    ...(release ? [`    <meta name="veloq-release" content="${release}" />`] : []),
    '    <link rel="icon" href="/icon.png" />',
    '  </head>',
    '  <body>',
    ...notices.map(
      (state) =>
        `    <div class="highlight-box" data-version-notice="${state}" hidden>\n      <p>NOTICE ${state}</p>\n    </div>`
    ),
    `    <p>${body}</p>`,
    '    <h3 data-release="0.5"><span>CHANGES 0.5</span></h3>',
    '    <h3 data-release="0.4"><span>CHANGES 0.4</span></h3>',
    '  </body>',
    '</html>',
    '',
  ].join('\n');
}

const policy = (): Record<string, string> => ({
  'policy/index.html': page('POLICY 0.5', ['older', 'upcoming'], '0.5'),
  'policy/0.4/index.html': page('POLICY 0.4', ['older']),
});

let made: string[] = [];
function site(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'site-versions-'));
  made.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
afterEach(() => {
  for (const root of made) rmSync(root, { recursive: true, force: true });
  made = [];
});

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');
/** The notices a page shows, with any left hidden marked so. */
const notices = (html: string) =>
  [...html.matchAll(/<div[^>]*data-version-notice="(\w+)"([^>]*)>/g)].map(([, state, rest]) =>
    /\bhidden\b/.test(rest) ? `${state} hidden` : state
  );
/** The releases whose headings carry the unreleased label. */
const labelled = (html: string) =>
  [...html.matchAll(/data-release="([^"]+)">((?:(?!<\/h3>)[\s\S])*)<\/h3>/g)]
    .filter(([, , inner]) => inner.includes('data-i18n="version.unreleased"'))
    .map(([, release]) => release);
const searchable = (html: string) => !html.includes('<meta name="robots" content="noindex" />');

describe('build-site-versions', () => {
  it('serves the newest released version at the address until the next release is tagged', () => {
    const before = site(policy());
    buildSiteVersions(before, releasedFrom(['0.3.8', '0.4.1', 'pre-squash-0.4.0', '0.5.0-rc.1']));

    expect(read(before, 'policy/index.html')).toContain('POLICY 0.4');
    expect(notices(read(before, 'policy/index.html'))).toEqual([]);
    expect(searchable(read(before, 'policy/index.html'))).toBe(true);
    expect(read(before, 'policy/0.5/index.html')).toContain('POLICY 0.5');
    expect(notices(read(before, 'policy/0.5/index.html'))).toEqual(['upcoming']);
    expect(notices(read(before, 'policy/0.4/index.html'))).toEqual([]);
    expect(searchable(read(before, 'policy/0.4/index.html'))).toBe(false);
    expect(searchable(read(before, 'policy/0.5/index.html'))).toBe(false);

    const after = site(policy());
    buildSiteVersions(after, releasedFrom(['0.4.1', '0.5.0']));

    expect(read(after, 'policy/index.html')).toContain('POLICY 0.5');
    expect(notices(read(after, 'policy/index.html'))).toEqual([]);
    expect(searchable(read(after, 'policy/index.html'))).toBe(true);
    expect(notices(read(after, 'policy/0.4/index.html'))).toEqual(['older']);
    expect(notices(read(after, 'policy/0.5/index.html'))).toEqual([]);
  });

  vaultIt('labels a version above the newest release tag as unreleased in every copy', () => {
    const before = site(policy());
    buildSiteVersions(before, '0.4.1');
    for (const copy of ['policy/index.html', 'policy/0.4/index.html', 'policy/0.5/index.html']) {
      expect(labelled(read(before, copy))).toEqual(['0.5']);
    }

    const after = site(policy());
    buildSiteVersions(after, '0.5.0');
    for (const copy of ['policy/index.html', 'policy/0.4/index.html', 'policy/0.5/index.html']) {
      expect(labelled(read(after, copy))).toEqual([]);
    }
  });

  vaultIt('takes the newest release tag and passes over pre-releases and other tags', () => {
    expect(releasedFrom(['0.4.1', '0.10.0', '0.9.9', '0.11.0-rc.1', 'pre-squash-0.4.0'])).toBe(
      '0.10.0'
    );
    expect(releasedFrom(['nightly'])).toBeNull();
  });

  vaultIt('serves the oldest version, with its notice, while no version is released', () => {
    const root = site({
      ...policy(),
      'policy/0.4/index.html': page('POLICY 0.4', ['older', 'upcoming']),
    });
    buildSiteVersions(root, releasedFrom(['0.3.8']));
    expect(read(root, 'policy/index.html')).toContain('POLICY 0.4');
    expect(notices(read(root, 'policy/index.html'))).toEqual(['upcoming']);
  });

  vaultIt('refuses a version without the notice its state needs, and writes nothing', () => {
    const root = site({ ...policy(), 'policy/0.4/index.html': page('POLICY 0.4', []) });
    expect(() => buildSiteVersions(root, '0.5.0')).toThrow(/policy\/0\.4.*older/);
    expect(read(root, 'policy/index.html')).toContain('POLICY 0.5');
  });

  vaultIt('refuses a link relative to the folder, which breaks when a version moves', () => {
    const root = site({
      ...policy(),
      'policy/0.4/index.html': page('<img src="../../icon.png" />', ['older']),
    });
    expect(() => planSiteVersions(root, '0.5.0')).toThrow(/relative.*\.\.\/\.\.\/icon\.png/);
  });

  vaultIt('refuses an older version at or above the newest', () => {
    const root = site({ ...policy(), 'policy/0.6/index.html': page('POLICY 0.6', ['older']) });
    expect(() => planSiteVersions(root, '0.4.1')).toThrow(/0\.6/);
  });

  vaultIt('resolves the pages in the tree before and after the next release', () => {
    const docs = resolve(__dirname, '../../../site/static');
    const privacy = (tags: string[]) =>
      planSiteVersions(docs, releasedFrom(tags)).find((entry) => entry.path === 'privacy');
    expect(privacy(['0.4.1'])?.current).toBe('0.4');
    expect(privacy(['0.4.1', '0.5.0'])?.current).toBe('0.5');
  });
});

/** A docs build that writes its page text and the versions it was told about. */
const STUB_BUILD = `
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const out = process.argv[process.argv.indexOf('--out') + 1] + '/docs';
mkdirSync(out, { recursive: true });
const text = readFileSync('site/page.txt', 'utf8');
writeFileSync(out + '/index.html', '<html><head></head><body>' + text
  + '<a href="/docs/topic/">topic</a><a data-newest-docs href="/docs/">newest</a>'
  + '<script type="application/json">' + process.env.VELOQ_DOCS_VERSIONS + '</script></body></html>');
`;

/** A repository with one commit a release: its tag, and the docs text it holds, if it has docs. */
function releases(history: [tag: string | null, docs: string | null][]): string {
  const repo = site({});
  const git = (...args: string[]) => runGit(args, repo);
  git('init', '-q');
  for (const [tag, docs] of history) {
    if (docs !== null) {
      mkdirSync(join(repo, 'site'), { recursive: true });
      writeFileSync(join(repo, DOCS_CONFIG), '');
      writeFileSync(join(repo, DOCS_BUILD), STUB_BUILD);
      writeFileSync(join(repo, 'site/page.txt'), docs);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', docs ?? 'none');
    if (tag) git('tag', tag);
  }
  return repo;
}

const tagsOf = (repo: string) => runGit(['tag', '--list'], repo).split('\n');

describe('the docs versions', () => {
  const built = (repo: string) => {
    const out = site({ 'docs/index.html': 'UNRELEASED from main' });
    buildDocsVersions(out, {
      repo,
      tags: tagsOf(repo),
      outOfSearch,
      install: () => {},
      env: gitFreeEnv(),
    });
    return out;
  };

  it('builds each kept release from its own tag, and nothing unreleased', () => {
    const out = built(
      releases([
        ['0.4.1', null],
        ['0.5.0', 'DOCS 0.5.0'],
        ['0.5.1', 'DOCS 0.5.1'],
        ['0.6.0', 'DOCS 0.6'],
        ['0.7.0-rc.1', 'UNRELEASED candidate'],
        [null, 'UNRELEASED head'],
      ])
    );

    const newest = read(out, 'docs/index.html');
    const older = read(out, 'docs/0.5/index.html');
    expect(newest).toContain('DOCS 0.6');
    expect(older).toContain('DOCS 0.5.1');
    expect(newest + older).not.toContain('UNRELEASED');
    expect(existsSync(join(out, 'docs/0.4'))).toBe(false);
    for (const page of [newest, older]) {
      expect(page).toContain(
        '[{"release":"0.6","base":"/docs"},{"release":"0.5","base":"/docs/0.5"}]'
      );
    }
    expect(searchable(newest)).toBe(true);
    expect(searchable(older)).toBe(false);
    expect(older).toContain('<a href="/docs/0.5/topic/">');
    expect(older).toContain('<a data-newest-docs href="/docs/">');
  });

  it('publishes no docs before a release has them', () => {
    const out = built(
      releases([
        ['0.4.1', null],
        [null, 'UNRELEASED head'],
      ])
    );
    expect(existsSync(join(out, 'docs'))).toBe(false);
  });

  vaultIt('keeps the newest five releases, each at its newest patch', () => {
    const tags = ['0.5.0', '0.6.0', '0.7.0', '0.8.0', '0.9.0', '0.10.0', '0.10.2', 'nightly'];
    expect(keptDocsReleases(tags, () => true).map((kept) => kept.tag)).toEqual([
      '0.10.2',
      '0.9.0',
      '0.8.0',
      '0.7.0',
      '0.6.0',
    ]);
  });
});
