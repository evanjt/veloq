// A render wrapper for connect-page suites that open Mantine menus, popovers and modals. It
// runs only under the jsdom Jest project (`*.dom.test.tsx`). The kit reads four browser APIs
// jsdom lacks, so they are given inert stand-ins, and the provider runs with `env="test"`, which
// renders a dropdown at once, with no transition and no portal to wait on.

import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';

import { ConnectProvider } from '../../../web/connect/ui/Provider';

class InertResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function installBrowserApis() {
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList;
  }
  if (typeof window.ResizeObserver !== 'function') {
    window.ResizeObserver = InertResizeObserver;
  }
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {};
  }
  if (!('fonts' in document)) {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: Promise.resolve(),
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
  }
}

export function renderConnect(ui: ReactElement): RenderResult {
  installBrowserApis();
  const wrapped = (element: ReactNode) => <ConnectProvider env="test">{element}</ConnectProvider>;
  const result = render(wrapped(ui));
  return { ...result, rerender: (next) => result.rerender(wrapped(next)) };
}
