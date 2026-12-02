// A `window` with an address and no-op listeners, for a connect-page suite that mounts a page whose
// tab strip keeps its choice in the address. Call it at the top of the suite.

export function installHashWindow(hash = '#/activity/ride-3'): void {
  let previous: unknown;
  beforeEach(() => {
    previous = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: { hash, assign: () => undefined },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  });
  afterEach(() => {
    if (previous === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = previous;
  });
}
