// The deployed site's address rules, for the dev server to mirror. The site is the docs under a
// base beside the hand-written pages in static/, served by GitHub Pages: a directory's address
// without its trailing slash redirects to the slash form, and a directory answers with its
// index.html. Astro's dev server knows only the docs, so this rule answers the rest.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';

import type { IncomingMessage, ServerResponse } from 'node:http';

/** The part of an Astro integration this file builds, typed here so the root type check does not need `astro` installed. */
interface DevSiteIntegration {
  name: string;
  hooks: {
    'astro:config:setup': (options: {
      updateConfig: (config: {
        vite: {
          plugins: {
            name: string;
            configureServer: (server: {
              middlewares: { stack: { route: string; handle: unknown }[] };
            }) => () => void;
          }[];
        };
      }) => unknown;
    }) => void;
  };
}

/** The file the docs head names as the favicon, which the build copies under the docs' base. */
export const DOCS_ICON = 'icon.png';

export type DevAnswer =
  | { kind: 'pass' }
  | { kind: 'redirect'; to: string }
  | { kind: 'static'; file: string }
  | { kind: 'refuse' };

/** What the dev server can tell about an address, so the rule itself touches no disk. */
export interface DevSite {
  /** The docs' base, `/docs`. */
  base: string;
  /** Whether the docs serve a page at the slash address. */
  isDocsPage(address: string): boolean;
  /** What static/ holds at a path below it: a file, a directory, or nothing. */
  staticEntry(path: string): 'file' | 'dir' | undefined;
}

export function devAddress(pathname: string, site: DevSite): DevAnswer {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return { kind: 'refuse' };
  }
  if (path.includes('\0') || path.split(/[\\/]/).includes('..')) return { kind: 'refuse' };

  const { base } = site;
  if (path === base || path.startsWith(`${base}/`)) {
    if (path === `${base}/${DOCS_ICON}`) return { kind: 'static', file: DOCS_ICON };
    const named = !path.endsWith('/') && !/\.[^/]+$/.test(path);
    if (named && site.isDocsPage(`${path}/`)) return { kind: 'redirect', to: `${path}/` };
    return { kind: 'pass' };
  }

  const inside = path.replace(/^\/+/, '').replace(/\/+$/, '');
  const entry = site.staticEntry(inside);
  if (entry === 'file') return { kind: 'static', file: inside };
  if (entry === 'dir') {
    return path.endsWith('/')
      ? { kind: 'static', file: join(inside, 'index.html') }
      : { kind: 'redirect', to: `${path}/` };
  }
  return { kind: 'pass' };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * The addresses the docs serve, from the pages under the content root: `a/index.md` is `/a/`, and
 * every language folder serves the same pages, in English until translated.
 */
export function docsPageAddresses(contentDir: string, locales: string[]): Set<string> {
  const pages = new Set<string>();
  const walk = (dir: string, from: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name), `${from}${entry.name}/`);
      else if (/\.mdx?$/.test(entry.name)) {
        const name = entry.name.replace(/\.mdx?$/, '');
        pages.add(name === 'index' ? `/${from}` : `/${from}${name}/`);
      }
    }
  };
  walk(contentDir, '');
  const own = [...pages];
  for (const locale of locales) for (const address of own) pages.add(`/${locale}${address}`);
  return pages;
}

/** Serves the deployed site's other pages and addresses beside the docs in `astro dev`. */
export function devSiteIntegration(
  staticDir: string,
  contentDir: string,
  base: string,
  locales: string[]
): DevSiteIntegration {
  const root = resolve(staticDir);
  const entry = (path: string) => {
    const full = resolve(root, path);
    const back = relative(root, full);
    if (back.startsWith('..') || isAbsolute(back) || !existsSync(full)) return undefined;
    return statSync(full).isDirectory() ? 'dir' : 'file';
  };
  const handle = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const pages = docsPageAddresses(contentDir, locales);
    const site: DevSite = {
      base,
      isDocsPage: (address) => pages.has(address.slice(base.length)),
      staticEntry: entry,
    };
    const url = new URL(req.url ?? '/', 'http://localhost');
    const answer = devAddress(url.pathname, site);
    if (answer.kind === 'pass') {
      next();
    } else if (answer.kind === 'refuse') {
      res.statusCode = 400;
      res.end('refused');
    } else if (answer.kind === 'redirect') {
      res.statusCode = 301;
      res.setHeader('Location', answer.to + url.search);
      res.end();
    } else {
      res.setHeader('Content-Type', TYPES[extname(answer.file)] ?? 'application/octet-stream');
      res.end(readFileSync(resolve(root, answer.file)));
    }
  };
  return {
    name: 'veloq-dev-site',
    hooks: {
      'astro:config:setup': ({ updateConfig }) => {
        updateConfig({
          vite: {
            plugins: [
              {
                name: 'veloq-dev-site',
                // Astro puts its base and trailing-slash checks at the front of the stack in its
                // own post hook, so this one runs after it and goes in front of them.
                configureServer: (server) => () => {
                  server.middlewares.stack.unshift({ route: '', handle });
                },
              },
            ],
          },
        });
      },
    },
  };
}
