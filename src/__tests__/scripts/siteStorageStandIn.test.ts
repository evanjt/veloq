/**
 * Scenario: every page of the site except the connect page is served under a sandbox policy,
 * which refuses a script the browser's storage. A page that reads a saved language or theme then
 * throws on its first line and draws nothing.
 *
 * Expected behaviour: the stand-in script keeps what a page writes for that page's life when
 * storage refuses it, leaves working storage alone, and is the first script of each hand-written
 * page, byte for byte.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';

const SITE = resolve(__dirname, '../../../site');
const STAND_IN = readFileSync(join(SITE, 'storage-standin.js'), 'utf8');

function refused(): Record<string, unknown> {
  const window: Record<string, unknown> = {};
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(window, name, {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
  }
  window.window = window;
  vm.runInNewContext(STAND_IN, window);
  return window;
}

describe('storage stand-in', () => {
  it('holds a written value for the page when storage is refused', () => {
    const { localStorage, sessionStorage } = refused() as Record<
      string,
      {
        getItem(k: string): string | null;
        setItem(k: string, v: string): void;
        removeItem(k: string): void;
        length: number;
      }
    >;
    expect(localStorage.getItem('veloq-lang')).toBeNull();
    localStorage.setItem('veloq-lang', 'fr');
    expect(localStorage.getItem('veloq-lang')).toBe('fr');
    expect(localStorage.length).toBe(1);
    localStorage.removeItem('veloq-lang');
    expect(localStorage.getItem('veloq-lang')).toBeNull();
    expect(sessionStorage.getItem('veloq-lang')).toBeNull();
  });

  it('leaves working storage as it is', () => {
    const real = { getItem: () => 'kept' };
    const window: Record<string, unknown> = { localStorage: real, sessionStorage: real };
    window.window = window;
    vm.runInNewContext(STAND_IN, window);
    expect(window.localStorage).toBe(real);
  });
});

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    return name.endsWith('.html') ? [path] : [];
  });
}

describe('generated pages', () => {
  it('touch no storage, so a refusing sandbox cannot stop them', () => {
    for (const path of pages(join(SITE, 'static/api'))) {
      expect(readFileSync(path, 'utf8')).not.toMatch(/localStorage|sessionStorage/);
    }
  });
});

describe('hand-written pages', () => {
  // The link reference pages are written by `scripts/build-api-reference.mjs`.
  const found = pages(join(SITE, 'static')).filter((path) => !path.includes('/static/api/'));

  it('finds the pages', () => {
    expect(found.length).toBeGreaterThanOrEqual(6);
  });

  it.each(found.map((path) => [path.slice(SITE.length + 1), path]))(
    '%s carries the stand-in as the first script of its head',
    (_name, path) => {
      const html = readFileSync(path, 'utf8');
      const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
      const first = head.indexOf('<script');
      expect(first).toBeGreaterThan(-1);
      expect(head.slice(first)).toContain(`<script>\n${STAND_IN}</script>`);
      expect(head.slice(first).startsWith(`<script>\n${STAND_IN}</script>`)).toBe(true);
    }
  );
});
