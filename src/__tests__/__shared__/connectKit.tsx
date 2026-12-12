// The component kit's provider for the connect page's react-test-renderer suites, which run in the
// node environment. The kit's hooks read `window` timers, which that environment's `window` lacks,
// so they are given the global ones. The provider runs with `env="test"`, which draws a dropdown
// at once. A suite that opens portalled overlays uses `connectMantine.tsx` under jsdom instead.

import type { ReactElement } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ConnectProvider } from '../../../web/connect/ui/Provider';

function installTimers() {
  if (typeof window === 'undefined') return;
  const target = window as unknown as Record<string, unknown>;
  for (const name of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const) {
    if (typeof target[name] !== 'function') target[name] = globalThis[name];
  }
  // The kit's menu, popover and modal return focus on a timer 10 ms after they close, and the
  // timer reads `document`. A suite removes its stand-in document when a test ends, so a timer
  // scheduled while a document stood and firing after it went would throw inside whichever suite
  // the worker runs next. Such a timer does nothing. One scheduled with no document runs as usual.
  const plain = target.setTimeout as (...args: unknown[]) => unknown;
  if ((plain as { guarded?: boolean }).guarded) return;
  const guarded = (handler: unknown, delay?: unknown, ...args: unknown[]) => {
    const hadDocument = typeof document !== 'undefined';
    return plain(
      (...inner: unknown[]) => {
        if (hadDocument && typeof document === 'undefined') return;
        (handler as (...rest: unknown[]) => void)(...inner);
      },
      delay,
      ...args
    );
  };
  guarded.guarded = true;
  target.setTimeout = guarded;
}

// The kit's menu listens on `document` and tests nodes against `Element`, neither of which this
// environment has. Inert stand-ins let a menu open and render its items; a suite that needs real
// events or focus uses `connectMantine.tsx` under jsdom.
function installDocument() {
  const global = globalThis as unknown as Record<string, unknown>;
  // The kit's hooks listen on `window` for resize, scroll and keyboard events. This environment
  // has no `window`, or one without listeners, so a page that mounts a menu would throw.
  if (typeof global.window !== 'object' || global.window === null) global.window = {};
  const stand = global.window as Record<string, unknown>;
  for (const name of ['addEventListener', 'removeEventListener']) {
    if (typeof stand[name] !== 'function') stand[name] = () => {};
  }
  if (typeof stand.dispatchEvent !== 'function') stand.dispatchEvent = () => true;
  for (const name of ['Element', 'HTMLElement', 'Node']) {
    if (typeof global[name] !== 'function') global[name] = class {};
    const win = global.window as Record<string, unknown> | undefined;
    if (win && typeof win[name] !== 'function') win[name] = global[name];
  }
  if (typeof global.MutationObserver !== 'function') {
    global.MutationObserver = class {
      observe() {}
      disconnect() {}
    };
  }
  if (typeof global.document !== 'object') global.document = {};
  const doc = global.document as Record<string, unknown>;
  if (typeof doc.addEventListener !== 'function') {
    doc.addEventListener = () => {};
    doc.removeEventListener = () => {};
  }
}

/**
 * The node a test renderer hands a ref: a roving group reads its controls and listens on it, so
 * it needs the few element methods the group calls, and finds no controls.
 */
export const inertNode = () => ({
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
});

/** A page or control inside the kit's provider. */
export function withKit(node: ReactElement): ReactElement {
  installDocument();
  installTimers();
  return <ConnectProvider env="test">{node}</ConnectProvider>;
}

/** `create` from react-test-renderer, with the tree inside the kit's provider. */
export function createWithKit(
  node: ReactElement,
  options?: Parameters<typeof create>[1]
): ReactTestRenderer {
  return create(withKit(node), options);
}

/** The text a rendered node draws, whatever depth the kit nests it at. */
export function textContent(node: ReactTestInstance | string): string {
  return typeof node === 'string' ? node : node.children.map(textContent).join('');
}
