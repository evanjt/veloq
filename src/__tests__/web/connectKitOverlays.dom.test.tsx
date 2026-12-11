/**
 * @jest-environment jsdom
 *
 * Scenario: the connect page's dialogs, button menus, tooltips and tabs are the component kit's,
 * drawn behind the kit's own exports, so a page that imports `Dialog`, `Menu`, `Tooltip` or `Tabs`
 * from `ui/` gets the kit's overlay with the props it already passes.
 *
 * Expected behaviour: Escape closes a dialog and returns focus to the control that opened it; a
 * confirm runs its action once and closes; a button menu opens, chooses and closes on Escape; a
 * tooltip opens after 400 ms and Escape hides it; a tab change writes the hash and a page opened
 * on a hash shows the tab it names.
 */

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

import { ConfirmDialog, Dialog, Menu, PopoverFrame, Tabs, Tooltip } from '../../../web/connect/ui';
import { renderConnect } from '../__shared__/connectMantine';

const kit = (name: string) => document.querySelector(`.mantine-${name}`);

function Opener(props: { children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Dialog open={open} title="Rename" description="Pick a name" onClose={() => setOpen(false)}>
        {props.children}
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  vaultIt('draws the kit modal, closes on Escape and returns focus to its opener', async () => {
    renderConnect(
      <Opener>
        <input aria-label="Name" />
      </Opener>
    );
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Rename' });
    expect(kit('Modal-content')).not.toBeNull();
    expect(dialog.getAttribute('aria-describedby')).not.toBeNull();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  vaultIt('draws nothing while closed', () => {
    renderConnect(<Dialog open={false} title="Rename" onClose={jest.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ConfirmDialog', () => {
  it('runs its action once and closes, and cancel only closes', async () => {
    const onConfirm = jest.fn();
    const onClose = jest.fn();
    renderConnect(
      <ConfirmDialog
        open
        title="Delete"
        description="This removes it"
        confirmLabel="Remove"
        cancelLabel="Keep"
        onConfirm={onConfirm}
        onClose={onClose}
      />
    );
    await screen.findByRole('dialog', { name: 'Delete' });
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('Menu', () => {
  const pick = jest.fn();
  const items = [
    { id: 'a', label: 'Rename', onSelect: pick },
    { id: 'b', label: 'Delete', onSelect: jest.fn(), disabled: true },
  ];

  it('opens from its button on the kit menu, chooses an item and closes', () => {
    renderConnect(<Menu label="Actions" trigger="Actions" items={items} />);
    const button = screen.getByRole('button', { name: 'Actions' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menu', { name: 'Actions' }).classList).toContain(
      'mantine-Menu-dropdown'
    );
    expect(screen.getByRole('menuitem', { name: 'Delete' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(pick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  vaultIt('closes on Escape and returns focus to the button', async () => {
    renderConnect(<Menu label="Actions" trigger="Actions" items={items} />);
    const button = screen.getByRole('button', { name: 'Actions' });
    button.focus();
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});

describe('Tooltip', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  vaultIt('opens after 400 ms of hover, ties to its control and hides on Escape', () => {
    renderConnect(
      <Tooltip text="Save the draft">
        <button type="button">Save</button>
      </Tooltip>
    );
    const button = screen.getByRole('button', { name: 'Save' });
    fireEvent.mouseEnter(button);
    act(() => void jest.advanceTimersByTime(399));
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => void jest.advanceTimersByTime(1));
    expect(screen.getByRole('tooltip').textContent).toBe('Save the draft');
    expect(kit('Tooltip-tooltip')).not.toBeNull();
    fireEvent.keyDown(button, { key: 'Escape' });
    act(() => void jest.advanceTimersByTime(500));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  vaultIt('opens on keyboard focus too', () => {
    renderConnect(
      <Tooltip text="Hint">
        <button type="button">Go</button>
      </Tooltip>
    );
    fireEvent.focus(screen.getByRole('button', { name: 'Go' }));
    act(() => void jest.advanceTimersByTime(400));
    expect(screen.getByRole('tooltip')).not.toBeNull();
  });
});

describe('Tabs', () => {
  const items = [
    { id: 'summary', label: 'Summary', panel: <p>Summary body</p> },
    { id: 'laps', label: 'Laps', panel: <p>Laps body</p> },
  ];

  beforeEach(() => window.history.replaceState(null, '', '/#/activity/7'));

  vaultIt('draws the kit tabs and writes the chosen tab to the hash', () => {
    renderConnect(<Tabs label="Activity" items={items} />);
    expect(kit('Tabs-root')).not.toBeNull();
    expect(screen.getByRole('tab', { name: 'Summary' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Laps' }));
    expect(window.location.hash).toBe('#/activity/7?tab=laps');
    expect(screen.getByText('Laps body')).not.toBeNull();
  });

  it('opens on the tab a reload finds in the hash and follows a hash change', () => {
    window.history.replaceState(null, '', '/#/activity/7?tab=laps');
    renderConnect(<Tabs label="Activity" items={items} />);
    expect(screen.getByRole('tab', { name: 'Laps' }).getAttribute('aria-selected')).toBe('true');
    act(() => {
      window.history.replaceState(null, '', '/#/activity/7?tab=summary');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getByRole('tab', { name: 'Summary' }).getAttribute('aria-selected')).toBe('true');
  });

  vaultIt('steps with the arrow keys and tells onChange, leaving the hash alone when held', () => {
    const onChange = jest.fn();
    renderConnect(<Tabs label="Activity" items={items} value="summary" onChange={onChange} />);
    const first = screen.getByRole('tab', { name: 'Summary' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('laps');
    expect(window.location.hash).toBe('#/activity/7');
  });
});

describe('PopoverFrame', () => {
  function Frame() {
    const [open, setOpen] = useState(false);
    return (
      <PopoverFrame
        open={open}
        onOpenChange={setOpen}
        label="Details"
        trigger={
          <button type="button" onClick={() => setOpen(!open)}>
            Show
          </button>
        }
      >
        <p>Facts</p>
      </PopoverFrame>
    );
  }

  vaultIt('keeps Escape from the page, closes and returns focus to the control', async () => {
    const page = jest.fn();
    document.addEventListener('keydown', page);
    renderConnect(<Frame />);
    const trigger = screen.getByRole('button', { name: 'Show' });
    trigger.focus();
    fireEvent.click(trigger);
    const panel = screen.getByRole('dialog', { name: 'Show' });
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(page).not.toHaveBeenCalled();
    document.removeEventListener('keydown', page);
  });

  vaultIt('closes on a press outside', () => {
    renderConnect(<Frame />);
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByRole('dialog')).not.toBeNull();
    fireEvent.mouseDown(document.body);
    fireEvent.mouseUp(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
