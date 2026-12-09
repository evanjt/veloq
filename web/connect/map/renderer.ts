// The map renderer is a classic script that sets the global `maplibregl`, and it has a stylesheet.
// Neither is in the page's head: they are added here, once, when the first map is wanted, from the
// built names in the template's `renderer-files` block. Both are the page's own files, so the
// content security policy's `script-src 'self'` holds. A load that fails goes through the page's
// reload path, like any other file of the page.

import { browserEnvironment, healFailedLoad } from '../loader';

type Files = { script: string; stylesheet: string };

let loading: Promise<void> | null = null;

function files(): Files {
  const block = document.getElementById('renderer-files');
  const parsed = JSON.parse(block?.textContent ?? '{}') as Partial<Files>;
  if (!parsed.script || !parsed.stylesheet) throw new Error('the page names no map renderer');
  return { script: parsed.script, stylesheet: parsed.stylesheet };
}

function start({ script, stylesheet }: Files): Promise<void> {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = stylesheet;
  document.head.appendChild(sheet);
  return new Promise<void>((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = script;
    tag.onload = () => {
      if (typeof maplibregl === 'undefined') reject(new Error('the map renderer did not load'));
      else resolve();
    };
    tag.onerror = () => reject(new Error(`the map renderer did not load: ${script}`));
    document.head.appendChild(tag);
  });
}

/**
 * Resolves once the renderer's global is set. The first call adds the files and every later call
 * shares that load; a load that failed reloads the page once, and a second failure rejects.
 */
export function loadRenderer(): Promise<void> {
  if (typeof maplibregl !== 'undefined') return Promise.resolve();
  if (!loading) {
    let named: Files;
    try {
      named = files();
    } catch (error) {
      // A page that names no renderer is not a stale page, so there is nothing to reload for.
      return Promise.reject(error);
    }
    loading = start(named).catch((error: unknown) => {
      void healFailedLoad(browserEnvironment());
      throw error;
    });
  }
  return loading;
}

/** Starts the load for a page that will draw a map, before its map mounts. */
export function preloadRenderer(): void {
  loadRenderer().catch(() => undefined);
}
