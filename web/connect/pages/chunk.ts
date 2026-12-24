// A page held as its own script. The shell draws the page its address names and fetches the others
// while idle, so a later page change finds its script already held. A page with deferred
// stylesheets fetches them beside the script and is drawn once both have arrived.

import { lazy, type ComponentType } from 'react';

import { whenDeferredNamespaces } from '../i18n';
import { browserEnvironment, healFailedLoad } from '../loader';
import { loadSheet, type DeferredSheet } from '../sheets';
import type { PageProps } from './types';

type PageModule = { default: ComponentType<PageProps> };

/** A page script that did not load and could not be fetched afresh: the page is out of date. */
export class ChunkLoadError extends Error {
  constructor(options?: { cause: unknown }) {
    super('a page script did not load', options);
    this.name = 'ChunkLoadError';
  }
}

export type PageChunk = {
  Component: ComponentType<PageProps>;
  /** Starts the fetch when it has not started. Resolves whether or not the script arrived. */
  preload: () => Promise<void>;
};

/**
 * One page's script. A failed load fetches the page again past the cache and reloads, once per
 * tab, as the entry's own failed load does; a tab that already tried shows the page as out of date.
 */
export function pageChunk(
  load: () => Promise<PageModule>,
  sheets: DeferredSheet | readonly DeferredSheet[] = []
): PageChunk {
  const names = typeof sheets === 'string' ? [sheets] : sheets;
  let loading: Promise<PageModule> | null = null;
  const loadPage = () =>
    names.length === 0
      ? load()
      : Promise.all([load(), ...names.map(loadSheet)]).then(([page]) => page);
  const fetchOnce = () =>
    (loading ??= loadPage().catch(async (cause: unknown) => {
      if (await healFailedLoad(browserEnvironment())) return new Promise<PageModule>(() => {});
      throw new ChunkLoadError({ cause });
    }));
  return {
    // Drawn after the deferred namespaces, which the preload does not wait for: it starts before the locale.
    Component: lazy(() => fetchOnce().then(async (page) => (await whenDeferredNamespaces(), page))),
    preload: () =>
      fetchOnce().then(
        () => undefined,
        () => undefined
      ),
  };
}
