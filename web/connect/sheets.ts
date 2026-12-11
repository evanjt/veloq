// Stylesheets the first open does not carry, because only a deferred page or a component such a page
// draws reads them. The build writes each file under `sheets/` to its own hashed file and names it
// in the template's `deferred-sheets` block. A page's script loads its sheet beside it, and a kit
// component draws nothing until its sheet has loaded, so neither shows unstyled. A page with no
// such block, such as a test, has nothing to load.
//
// A kit sheet's rules sit in the kit's layer, which the page's stylesheet has already declared, so
// the page's own rules still win over them whenever the sheet is added.

import { useEffect, useState } from 'react';

import { browserEnvironment, healFailedLoad } from './loader';

/** The files under `sheets/`, by name without the extension. */
export type DeferredSheet =
  | 'calendar'
  | 'datePicker'
  | 'slider'
  | 'strength'
  | 'explore'
  | 'volume'
  | 'zones'
  | 'periods'
  | 'dashboard'
  | 'compare'
  | 'activity'
  | 'routes'
  | 'sections'
  | 'recordings'
  | 'settings'
  | 'library';

const loads = new Map<DeferredSheet, Promise<void>>();
const loaded = new Set<DeferredSheet>();

/**
 * The sheet's built file, or undefined when the page names none. A render with no page, such as the
 * server render the page's tests use, names none.
 */
function builtFile(name: DeferredSheet): string | undefined {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
    return undefined;
  }
  const block = document.getElementById('deferred-sheets');
  if (!block) return undefined;
  const names = JSON.parse(block.textContent || '{}') as Partial<Record<DeferredSheet, string>>;
  return names[name];
}

/**
 * Adds the sheet to the page once and resolves when it has loaded, or at once when the page names
 * none. A sheet that fails to load goes through the page's reload path and resolves anyway, so a
 * page that cannot reload still draws.
 */
export function loadSheet(name: DeferredSheet): Promise<void> {
  let held = loads.get(name);
  if (held) return held;
  const file = builtFile(name);
  if (file === undefined) return Promise.resolve();
  held = new Promise<void>((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = file;
    link.onload = () => resolve();
    link.onerror = () => {
      void healFailedLoad(browserEnvironment());
      resolve();
    };
    document.head.appendChild(link);
  }).then(() => {
    loaded.add(name);
  });
  loads.set(name, held);
  return held;
}

/** Whether a component may draw: true once its sheet has loaded, or when the page names none. */
export function useSheet(name: DeferredSheet): boolean {
  const [drawn, setDrawn] = useState(() => loaded.has(name) || builtFile(name) === undefined);
  useEffect(() => {
    if (drawn) return undefined;
    let live = true;
    void loadSheet(name).then(() => {
      if (live) setDrawn(true);
    });
    return () => {
      live = false;
    };
  }, [name, drawn]);
  return drawn;
}
