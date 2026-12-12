import { act, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { Menu, CloseButton, IconButton } from '../../../web/connect/ui';
import { createWithKit } from '../__shared__/connectKit';
import type { ReactElement } from 'react';

const event = { currentTarget: {}, preventDefault: () => {}, stopPropagation: () => {} };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function create(node: ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = createWithKit(node);
  });
  return tree;
}

const kit = (root: ReactTestInstance, name: string) =>
  root.findAll((n) => typeof n.type === 'string' && n.props['data-kit'] === name);

/**
 * Scenario: a react-test-renderer suite opens and closes a kit menu, then removes the stub
 * `document` it installed. The kit's menu schedules a focus return 10 ms after it closes.
 *
 * Expected behaviour: that timer does nothing once the document is gone, so it cannot throw
 * inside whichever suite the worker runs next.
 */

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

vaultDescribe('connectIconButtons', () => {
  /**
   * Scenario: a control with no text on the connect page is drawn by the kit, with an SVG icon
   * and the name as its accessible name, and a menu trigger shows it opens a menu.
   *
   * Expected behaviour: an icon button is a button named by its label and holds an svg and no typed
   * character; a close button is an icon button; a menu trigger carries `aria-haspopup` and a caret.
   */

  // The tooltip's positioning listens on `window`, which this environment draws without events.

  beforeAll(() => {
    const win = window as unknown as Record<string, unknown>;
    for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent']) {
      if (typeof win[name] !== 'function') win[name] = () => true;
    }
  });

  describe('the icon button', () => {
    it('is a button named by its label that draws an svg', () => {
      const tree = create(<IconButton label="Close preview" icon="close" onClick={() => {}} />);
      const buttons = tree.root.findAll(
        (n) => n.type === 'button' && n.props['aria-label'] === 'Close preview'
      );
      expect(buttons).toHaveLength(1);
      expect(buttons[0]!.findAllByType('svg')).toHaveLength(1);
    });

    it('draws the text beside an icon outside the universal set', () => {
      const tree = create(<IconButton label="Account" icon="person" text="Account" />);
      expect(JSON.stringify(tree.toJSON())).toContain('Account');
    });

    it('closes through the close button, named by its context', () => {
      const closed = jest.fn();
      const tree = create(<CloseButton label="Close insight" onClick={closed} />);
      const button = tree.root.findAll(
        (n) => n.type === 'button' && n.props['aria-label'] === 'Close insight'
      )[0]!;
      button.props.onClick();
      expect(closed).toHaveBeenCalledTimes(1);
    });
  });

  describe('the menu trigger', () => {
    it('announces a popup and draws a caret', () => {
      const tree = create(
        <Menu
          label="Actions"
          trigger="More actions"
          items={[{ id: 'a', label: 'A', onSelect: () => {} }]}
        />
      );
      const trigger = tree.root.findAll(
        (n) => n.type === 'button' && n.props['aria-haspopup'] === 'menu'
      );
      expect(trigger.length).toBeGreaterThan(0);
      expect(kit(trigger[0]!, 'menu-caret')).toHaveLength(1);
    });
  });
});
