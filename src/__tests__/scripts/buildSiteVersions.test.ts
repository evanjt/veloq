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
import { dirname, join } from 'node:path';

import { buildSiteVersions, outOfSearch, releasedFrom } from '../../../scripts/build-site-versions';
import { buildDocsVersions, DOCS_BUILD, DOCS_CONFIG } from '../../../scripts/lib/docsVersions';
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
});
