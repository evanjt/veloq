// Inert stand-ins for the browser globals a Mantine menu reads, for suites that render a page
// holding the period picker with react-test-renderer, which has no document of its own.

type Holder = { window?: unknown; document?: unknown };

export function installWindowStandIn(): void {
  const events = { addEventListener: () => undefined, removeEventListener: () => undefined };
  (globalThis as Holder).window = {
    innerWidth: 1280,
    location: { hash: '', assign: () => undefined },
    ...events,
  };
  (globalThis as Holder).document = events;
}

export function removeWindowStandIn(): void {
  delete (globalThis as Holder).window;
  delete (globalThis as Holder).document;
}
