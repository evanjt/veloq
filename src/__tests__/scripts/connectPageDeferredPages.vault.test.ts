/**
 * Scenario: a page that only one route draws keeps its stylesheet out of the first open. The
 * fitness and insights pages are such routes, and so are the compare pages, the recordings list and
 * a recording, so their rules reach the page as a deferred sheet that the pages' chunks load, and
 * the first open's stylesheet carries none of them.
 *
 * Expected behaviour: the built first-open stylesheet holds no rule of those pages, and the page's
 * `deferred-sheets` block names a `dashboard`, a `compare` and a `recordings` sheet that hold them.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');

let out = '';
let page = '';

beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), 'connect-deferred-'));
  const program = `import { buildConnectPage } from ${JSON.stringify(join(ROOT, 'scripts/build-connect-page.mjs'))};
await buildConnectPage({ root: ${JSON.stringify(ROOT)}, out: ${JSON.stringify(out)} });`;
  execFileSync(process.execPath, ['--input-type=module', '-e', program], { cwd: ROOT });
  page = readFileSync(join(out, 'index.html'), 'utf8');
}, 120_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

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
  const firstOpen = () => read(/<link rel="stylesheet" href="(connect-[^"]+\.css)"/.exec(page)![1]);

  it.each(Object.entries(PAGE_RULES))('holds the %s rules in its own sheet', (sheet, selector) => {
    expect(firstOpen()).not.toContain(selector);
    expect(names()[sheet]).toBeDefined();
    expect(read(names()[sheet])).toContain(selector);
  });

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
