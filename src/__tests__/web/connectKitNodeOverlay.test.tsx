/**
 * Scenario: a react-test-renderer suite opens and closes a kit menu, then removes the stub
 * `document` it installed. The kit's menu schedules a focus return 10 ms after it closes.
 *
 * Expected behaviour: that timer does nothing once the document is gone, so it cannot throw
 * inside whichever suite the worker runs next.
 */

import { act, type ReactTestRenderer } from 'react-test-renderer';

import { Menu } from '../../../web/connect/ui';
import { createWithKit } from '../__shared__/connectKit';

const event = { currentTarget: {}, preventDefault: () => {}, stopPropagation: () => {} };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('a kit menu closed in the node environment', () => {
  const uncaught: unknown[] = [];
  const record = (error: unknown) => uncaught.push(error);

  beforeEach(() => {
    uncaught.length = 0;
    process.on('uncaughtException', record);
    (globalThis as { document?: unknown }).document = {
      activeElement: null,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });
  afterEach(() => {
    process.off('uncaughtException', record);
  });

  vaultIt('leaves no focus return that throws after the document is removed', async () => {
    let root!: ReactTestRenderer;
    await act(async () => {
      root = createWithKit(
        <Menu
          label="Row actions"
          trigger="Actions"
          items={[{ id: 'a', label: 'A', onSelect: () => {} }]}
        />
      );
    });
    const trigger = root.root.findByProps({ 'aria-haspopup': 'menu' });
    await act(async () => trigger.props.onClick(event));
    expect(root.root.findAllByProps({ 'aria-label': 'Row actions' }).length).toBeGreaterThan(0);
    await act(async () => trigger.props.onClick(event));
    delete (globalThis as { document?: unknown }).document;
    await sleep(40);
    expect(uncaught).toEqual([]);
    (globalThis as { document?: unknown }).document = {
      activeElement: null,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    await act(async () => root.unmount());
    delete (globalThis as { document?: unknown }).document;
  });
});
