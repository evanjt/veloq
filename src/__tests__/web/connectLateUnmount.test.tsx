/**
 * Scenario: a suite swaps in a stand-in window, renders a page with react-test-renderer, unmounts
 * it outside `act` and puts the original window back before the queued unmount effects run.
 *
 * Expected behaviour: the original window takes the listener removal and the error event, so a
 * late effect does not throw inside whichever suite the worker runs next.
 */

import { useWindowEvent } from '@mantine/hooks';
import { create } from 'react-test-renderer';

function Listener() {
  useWindowEvent('resize', () => undefined);
  return null;
}

const holder = globalThis as { window?: unknown };

describe('a window listener that unmounts after the stand-in window is gone', () => {
  it('finds a window that takes the listener removal', async () => {
    const failures: unknown[] = [];
    const record = (error: unknown) => failures.push(error);
    process.on('uncaughtException', record);
    const original = holder.window;
    holder.window = { addEventListener: () => undefined, removeEventListener: () => undefined };
    const root = create(<Listener />);
    root.unmount();
    holder.window = original;
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    process.off('uncaughtException', record);
    expect(failures).toEqual([]);
  });

  it('has a window that takes listeners and an error event', () => {
    const target = holder.window as Record<string, unknown>;
    expect(
      ['addEventListener', 'removeEventListener', 'dispatchEvent'].map(
        (name) => typeof target[name]
      )
    ).toEqual(['function', 'function', 'function']);
  });
});
