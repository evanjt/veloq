import { act } from 'react-test-renderer';

// A `window` with an address and no-op listeners, for a connect-page suite that mounts a page whose
// tab strip keeps its choice in the address. Call it at the top of the suite.

// A kit transition chains two animation frames, each a zero-delay timer that reads `window`, before
// its own timeout. One tick lets the first frame run and queues the second, so a single wait leaves
// a timer behind to fire after the globals go. Three ticks cover the chain.
export async function drainTransitionTimers(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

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
  afterEach(async () => {
    await drainTransitionTimers();
    if (previous === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = previous;
  });
}
