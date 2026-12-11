/**
 * Scenario: a control with no text on the connect page is drawn by the kit, with an SVG icon
 * and the name as its accessible name, and a menu trigger shows it opens a menu.
 *
 * Expected behaviour: an icon button is a button named by its label and holds an svg and no typed
 * character; a close button is an icon button; a menu trigger carries `aria-haspopup` and a caret.
 */

import type { ReactElement } from 'react';
import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { CloseButton, IconButton, Menu } from '../../../web/connect/ui';
import { createWithKit } from '../__shared__/connectKit';

// The tooltip's positioning listens on `window`, which this environment draws without events.
beforeAll(() => {
  const win = window as unknown as Record<string, unknown>;
  for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent']) {
    if (typeof win[name] !== 'function') win[name] = () => true;
  }
});

function create(node: ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = createWithKit(node);
  });
  return tree;
}

const kit = (root: ReactTestInstance, name: string) =>
  root.findAll((n) => typeof n.type === 'string' && n.props['data-kit'] === name);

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
