/**
 * @jest-environment jsdom
 *
 * Scenario: a Mantine Menu portals its dropdown out of the rendered tree and needs `matchMedia`,
 * `ResizeObserver`, `scrollIntoView` and `document.fonts`, none of which jsdom provides.
 *
 * Expected behaviour: through the shared render wrapper a closed Menu opens on a click, its
 * item is found in the document body, and clicking it runs the handler.
 */

import { Button, Menu } from '@mantine/core';
import { fireEvent, screen } from '@testing-library/react';

import { renderConnect } from '../__shared__/connectMantine';

describe('the connect Mantine render wrapper', () => {
  it('opens a portalled Menu and clicks its item', async () => {
    const onRename = jest.fn();
    renderConnect(
      <Menu>
        <Menu.Target>
          <Button>Actions</Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item onClick={onRename}>Rename</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    );

    expect(screen.queryByText('Rename')).toBeNull();
    fireEvent.click(screen.getByText('Actions'));
    const item = await screen.findByText('Rename');
    fireEvent.click(item);
    expect(onRename).toHaveBeenCalledTimes(1);
  });

  vaultIt('provides the browser APIs the kit reads and jsdom lacks', () => {
    renderConnect(<Button>Save</Button>);
    expect(window.matchMedia('(min-width: 1px)').matches).toBe(false);
    expect(typeof window.ResizeObserver).toBe('function');
    expect(typeof Element.prototype.scrollIntoView).toBe('function');
    expect(document.fonts).toBeDefined();
  });
});
