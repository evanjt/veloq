/**
 * @jest-environment jsdom
 *
 * Scenario: a list has just shown and nothing has focus, as on a fresh page load.
 *
 * Expected behaviour: the first `j` or arrow focuses the grid and activates its first row, a
 * second steps on, Enter opens the active row, a focused control keeps its own Enter, and the
 * keys do nothing once the list is gone. The list registers the keys it answers to for the
 * keys sheet.
 */

import { act } from '@testing-library/react';

import { driveListKey } from '../../../web/connect/listHandle';
import { keyAction } from '../../../web/connect/router';
import { listShortcuts } from '../../../web/connect/shortcuts';
import { DataTable, type Column } from '../../../web/connect/ui/DataTable';
import { renderConnect } from '../__shared__/connectMantine';

type Item = { id: string; name: string };
const rows: Item[] = [
  { id: 'a', name: 'Alpha' },
  { id: 'b', name: 'Beta' },
  { id: 'c', name: 'Gamma' },
];
const columns: Column<Item>[] = [{ key: 'name', header: 'Name', cell: (row) => row.name }];

/** What the shell does with a key pressed while the page has no focus. */
function press(key: string, target: Element = document.body) {
  const action = keyAction({ key, target: target as HTMLElement });
  return action ? driveListKey(action, target as HTMLElement) : false;
}

function mount(onOpen: (row: Item) => void = () => {}) {
  return renderConnect(
    <DataTable
      label="Items"
      tableId="items"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      onOpen={onOpen}
      storage={null}
    />
  );
}

const grid = () => document.querySelector('table[role="grid"]') as HTMLElement;

describe('list keys with nothing focused', () => {
  it('focuses the grid and activates the first row on j, then steps and opens', () => {
    const opened: string[] = [];
    mount((row) => opened.push(row.id));
    act(() => void press('j'));
    expect(document.activeElement).toBe(grid());
    expect(grid().getAttribute('aria-activedescendant')).toBe('items-row-a');
    act(() => void press('ArrowDown'));
    expect(grid().getAttribute('aria-activedescendant')).toBe('items-row-b');
    act(() => void press('k'));
    expect(grid().getAttribute('aria-activedescendant')).toBe('items-row-a');
    act(() => void press('Enter'));
    expect(opened).toEqual(['a']);
  });

  vaultIt('leaves Enter to a focused button and does nothing without a list', () => {
    const opened: string[] = [];
    const { unmount } = mount((row) => opened.push(row.id));
    const button = document.createElement('button');
    document.body.append(button);
    expect(press('Enter', button)).toBe(false);
    expect(opened).toEqual([]);
    button.remove();
    unmount();
    expect(press('j')).toBe(false);
  });

  vaultIt('registers the keys the list answers to while mounted', () => {
    const { unmount } = mount();
    const keys = listShortcuts().map((shortcut) => shortcut.keys.join(' '));
    expect(keys).toEqual(expect.arrayContaining(['j k', '↑ ↓', 'Enter']));
    unmount();
    expect(listShortcuts()).toHaveLength(0);
  });
});
