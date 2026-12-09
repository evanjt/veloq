/**
 * @jest-environment jsdom
 *
 * Scenario: a library of 10,000 rows is shown in the data table of a desktop page, with a
 * preview beside it.
 *
 * Expected behaviour: only a window of rows is in the document; arrow down moves the focused
 * row and the preview shows it; a right-click opens the row's menu, which carries the row's
 * actions and the bulk actions and acts on the selection when the row is in it; a column the
 * browser resized has the same width on the next mount.
 */

import { act, fireEvent, screen, within } from '@testing-library/react';

import { DataTable, type Column, type TableLabels } from '../../../web/connect/ui/DataTable';
import type { TableStorage } from '../../../web/connect/ui/tableModel';
import { renderConnect } from '../__shared__/connectMantine';

type Item = { id: string; name: string; metres: number };

const items = (count: number): Item[] =>
  Array.from({ length: count }, (_, at) => ({ id: `r${at}`, name: `Row ${at}`, metres: at * 10 }));

const columns: Column<Item>[] = [
  { key: 'name', header: 'Name', sortable: true, cell: (row) => row.name },
  { key: 'metres', header: 'Metres', numeric: true, cell: (row) => row.metres },
];

const labels: TableLabels = {
  count: (rows) => `${rows} rows`,
  selected: (count) => `${count} selected`,
  clearSelection: 'Clear',
  selectAll: 'Select all',
  columns: 'Columns',
  resizeColumn: (name) => `Resize ${name}`,
  rowMenu: 'Row actions',
  rowOpen: 'Open',
  rowCopyLink: 'Copy link',
  rowMore: (name) => `More actions for ${name}`,
};

const memory = (): TableStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
};

const rowsInDocument = () => document.querySelectorAll('tbody tr[data-row]');

function table(props: Partial<Parameters<typeof DataTable<Item>>[0]> = {}) {
  return (
    <DataTable
      label="Items"
      tableId="items"
      labels={labels}
      columns={columns}
      rows={items(10)}
      rowKey={(row) => row.id}
      storage={null}
      {...props}
    />
  );
}

describe('a table of 10,000 rows', () => {
  it('has under 300 rows in the document and a header that stays', () => {
    renderConnect(table({ rows: items(10_000) }));
    expect(rowsInDocument().length).toBeGreaterThan(0);
    expect(rowsInDocument().length).toBeLessThan(300);
    expect(screen.getByRole('status').textContent).toBe('10000 rows');
    expect(document.querySelector('thead')).not.toBeNull();
  });
});

describe('the preview slot', () => {
  const preview = {
    label: 'Preview',
    render: (row: Item | null) => (row ? <p>Previewing {row.name}</p> : <p>Nothing focused</p>),
  };

  it('follows the focused row as the arrow keys move it', () => {
    renderConnect(table({ rowAction: 'select', onRowClick: () => undefined, preview }));
    const grid = screen.getByRole('grid');
    const slot = screen.getByRole('complementary', { name: 'Preview' });
    expect(within(slot).getByText('Nothing focused')).toBeTruthy();
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(within(slot).getByText('Previewing Row 1')).toBeTruthy();
    fireEvent.keyDown(grid, { key: 'k' });
    expect(within(slot).getByText('Previewing Row 0')).toBeTruthy();
  });

  it('follows a click too, and is absent when the page gives none', () => {
    renderConnect(table({ onRowClick: () => undefined, preview }));
    fireEvent.click(screen.getByText('Row 3'));
    expect(screen.getByText('Previewing Row 3')).toBeTruthy();
  });

  it('draws no slot without a preview', () => {
    renderConnect(table({ onRowClick: () => undefined }));
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});

describe('the row menu', () => {
  const rowActions = (row: Item, run: (id: string) => void) => [
    { id: 'open', label: `Open ${row.name}`, onSelect: () => run(row.id) },
  ];

  it('opens on a right-click on a row with the row actions and the bulk actions', () => {
    const open = jest.fn();
    const bulk = jest.fn();
    renderConnect(
      table({
        selectable: true,
        rowActions: (row) => rowActions(row, open),
        bulkActions: [{ key: 'export', label: 'Export', run: bulk }],
      })
    );
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(screen.getByText('Row 2'), { clientX: 40, clientY: 60 });
    const menu = screen.getByRole('menu', { name: 'Row actions' });
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(names).toEqual(['Open Row 2', 'Export']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export' }));
    expect(bulk.mock.calls[0][0].map((row: Item) => row.id)).toEqual(['r2']);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('acts on the selection when the row is in it, with the bulk actions alone', () => {
    const bulk = jest.fn();
    renderConnect(
      table({
        selectable: true,
        rowActions: (row) => rowActions(row, () => undefined),
        bulkActions: [{ key: 'export', label: 'Export', run: bulk }],
      })
    );
    fireEvent.click(screen.getByText('Row 1'));
    fireEvent.click(screen.getByText('Row 3'), { ctrlKey: true });
    fireEvent.contextMenu(screen.getByText('Row 3'), { clientX: 1, clientY: 1 });
    const menu = screen.getByRole('menu', { name: 'Row actions' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Export']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export' }));
    expect(bulk.mock.calls[0][0].map((row: Item) => row.id)).toEqual(['r1', 'r3']);
  });

  it('moves the focus to the row it opens on, and leaves the header to the browser', () => {
    const moved: string[] = [];
    renderConnect(
      table({
        rowActions: (row) => rowActions(row, () => undefined),
        onActiveChange: (row) => moved.push(row.id),
      })
    );
    const header = fireEvent.contextMenu(screen.getByText('Name'));
    expect(header).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(screen.getByText('Row 4'));
    expect(moved).toEqual(['r4']);
    expect(screen.getByRole('menu', { name: 'Row actions' })).toBeTruthy();
  });

  it('opens on the focused row when the keyboard asks for the menu', () => {
    renderConnect(table({ rowActions: (row) => rowActions(row, () => undefined) }));
    fireEvent.contextMenu(screen.getByRole('grid'));
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'j' });
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'j' });
    fireEvent.contextMenu(screen.getByRole('grid'));
    const menu = screen.getByRole('menu', { name: 'Row actions' });
    expect(within(menu).getByRole('menuitem').textContent).toBe('Open Row 1');
  });

  it('is not drawn when the page gives no row actions', () => {
    renderConnect(table({ selectable: true }));
    fireEvent.contextMenu(screen.getByText('Row 2'));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('the row menu on rows with a link', () => {
  const linked = (extra: Partial<Parameters<typeof DataTable<Item>>[0]> = {}) =>
    table({
      rowActions: (row) => [
        { id: 'rename', label: `Rename ${row.name}`, onSelect: () => undefined },
      ],
      href: (row) => `#/item/${row.id}`,
      onNavigate: extra.onNavigate ?? (() => undefined),
      ...extra,
    });

  it('leaves a right-click on the link to the browser', () => {
    renderConnect(linked());
    const link = screen.getByText('Row 2').closest('a') as HTMLElement;
    expect(fireEvent.contextMenu(link)).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(fireEvent.contextMenu(screen.getByText('Name'))).toBe(true);
  });

  it('opens on any other cell with Open and Copy link before the row actions', () => {
    const navigate = jest.fn();
    renderConnect(linked({ onNavigate: navigate }));
    fireEvent.contextMenu(screen.getByText('20'), { clientX: 5, clientY: 5 });
    const menu = screen.getByRole('menu', { name: 'Row actions' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Open', 'Copy link', 'Rename Row 2']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open' }));
    expect(navigate).toHaveBeenCalledWith('#/item/r2');
  });

  it('gives each row a More actions button that opens the same menu', () => {
    renderConnect(linked());
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Row 3' }));
    const menu = screen.getByRole('menu', { name: 'Row actions' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Open', 'Copy link', 'Rename Row 3']);
  });

  it('opens on the focused row from Shift+F10 and the context-menu key', () => {
    renderConnect(linked());
    const grid = screen.getByRole('grid');
    fireEvent.keyDown(grid, { key: 'j' });
    fireEvent.keyDown(grid, { key: 'F10', shiftKey: true });
    expect(screen.getByRole('menuitem', { name: 'Rename Row 0' })).toBeTruthy();
  });
});

describe('resizable columns', () => {
  // jsdom has no PointerEvent, so a pointer event would reach the handler without its position.
  const Original = window.PointerEvent;
  beforeAll(() => {
    class PointerEventStandIn extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
      }
    }
    window.PointerEvent = PointerEventStandIn as unknown as typeof PointerEvent;
  });
  afterAll(() => {
    window.PointerEvent = Original;
  });

  const nameHeader = () => screen.getByRole('columnheader', { name: /Name/ });
  const handle = () => screen.getByRole('separator', { name: 'Resize Name' });

  function measured(width: number) {
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width,
      height: 32,
      top: 0,
      left: 0,
      right: width,
      bottom: 32,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  }

  afterEach(() => jest.restoreAllMocks());

  it('keeps a dragged width and applies it again after a reload', () => {
    measured(150);
    const storage = memory();
    const first = renderConnect(table({ storage }));
    fireEvent.pointerDown(handle(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(handle(), { clientX: 160, pointerId: 1 });
    expect(nameHeader().style.width).toBe('13.125rem');
    fireEvent.pointerUp(handle(), { clientX: 160, pointerId: 1 });
    expect(JSON.parse(storage.data.get('veloq-connect-column-widths:items') ?? '{}')).toEqual({
      name: 210,
    });
    first.unmount();
    renderConnect(table({ storage }));
    expect(nameHeader().style.width).toBe('13.125rem');
    const cell = document.querySelector<HTMLElement>('tbody td');
    expect(cell?.style.width).toBe('13.125rem');
  });

  it('gives each handle the width its column is measured at before any resize', () => {
    measured(150);
    renderConnect(table({ storage: memory() }));
    const handles = screen.getAllByRole('separator');
    expect(handles).toHaveLength(2);
    for (const handle of handles) {
      expect(handle.getAttribute('aria-valuenow')).toBe('150');
    }
  });

  it('never shrinks a column under its minimum and resizes from the keyboard', () => {
    measured(150);
    const storage = memory();
    renderConnect(table({ storage }));
    fireEvent.pointerDown(handle(), { clientX: 500, pointerId: 1 });
    fireEvent.pointerUp(handle(), { clientX: 0, pointerId: 1 });
    expect(nameHeader().style.width).toBe('3rem');
    fireEvent.keyDown(handle(), { key: 'ArrowRight' });
    expect(Number.parseFloat(nameHeader().style.width) * 16).toBeGreaterThan(48);
  });

  it('puts a column back to its natural width on a double-click', () => {
    measured(150);
    const storage = memory();
    renderConnect(table({ storage }));
    fireEvent.keyDown(handle(), { key: 'ArrowRight' });
    expect(nameHeader().style.width).not.toBe('');
    act(() => {
      fireEvent.doubleClick(handle());
    });
    expect(nameHeader().style.width).toBe('');
    expect(JSON.parse(storage.data.get('veloq-connect-column-widths:items') ?? '{}')).toEqual({});
  });

  it('draws no handle in a table with no id to keep widths under', () => {
    renderConnect(
      <DataTable
        label="Items"
        columns={columns}
        rows={items(10)}
        rowKey={(row) => row.id}
        storage={null}
      />
    );
    expect(screen.queryByRole('separator')).toBeNull();
  });
});

describe('one row model in every table', () => {
  const href = (row: Item) => `#/item/${row.id}`;

  it('pins the clicked row for the pane, and Enter or a double-click opens it', () => {
    const pinned: string[] = [];
    const opened: string[] = [];
    renderConnect(
      table({
        rowAction: 'preview',
        selectable: true,
        href,
        onNavigate: (to) => opened.push(to),
        onActiveChange: (row) => pinned.push(row.id),
      })
    );
    fireEvent.click(screen.getByText('30'));
    expect(pinned).toEqual(['r3']);
    expect(opened).toEqual([]);
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'Enter' });
    expect(opened).toEqual(['#/item/r3']);
    fireEvent.doubleClick(screen.getByText('50'));
    expect(opened).toEqual(['#/item/r3', '#/item/r5']);
  });

  it('shows a checkbox per row wherever rows are selectable, and Enter opens a row', () => {
    const opened: string[] = [];
    renderConnect(
      table({
        rowAction: 'select',
        selectable: true,
        href,
        onNavigate: (to) => opened.push(to),
      })
    );
    expect(document.querySelectorAll('tbody input[type="checkbox"]')).toHaveLength(10);
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'Enter' });
    expect(opened).toEqual(['#/item/r0']);
  });

  it('keeps the name link out of the tab order in every interactive table', () => {
    renderConnect(table({ rowAction: 'select', selectable: true, href }));
    expect(screen.getByText('Row 2').closest('a')?.getAttribute('tabindex')).toBe('-1');
  });
});

describe('a bulk action that navigates', () => {
  const compare = {
    key: 'compare',
    label: 'Compare',
    min: 2,
    max: 4,
    belowMinHint: 'Select 2 to compare',
    pastMaxLabel: (shown: number) => `Compare the first ${shown}`,
    href: (rows: readonly Item[]) => `#/compare?ids=${rows.map((row) => row.id).join(',')}`,
  };
  const select = (names: string[]) => {
    fireEvent.click(screen.getByText(names[0] ?? ''));
    for (const name of names.slice(1)) fireEvent.click(screen.getByText(name), { ctrlKey: true });
  };
  const bar = () => screen.getByRole('toolbar');

  it('is a disabled link with a hint below the minimum', () => {
    renderConnect(table({ selectable: true, bulkActions: [compare] }));
    select(['Row 1']);
    const link = within(bar()).getByText('Compare').closest('a');
    expect(link?.getAttribute('aria-disabled')).toBe('true');
    expect(link?.hasAttribute('href')).toBe(false);
    expect(link?.getAttribute('title')).toBe('Select 2 to compare');
  });

  it('is a link to the address its rows give at the minimum', () => {
    renderConnect(table({ selectable: true, bulkActions: [compare] }));
    select(['Row 1', 'Row 3']);
    const link = within(bar()).getByText('Compare').closest('a');
    expect(link?.getAttribute('href')).toBe('#/compare?ids=r1,r3');
    expect(link?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('names how many it takes past the maximum and addresses only that many', () => {
    renderConnect(table({ selectable: true, bulkActions: [compare] }));
    select(['Row 0', 'Row 1', 'Row 2', 'Row 3', 'Row 4']);
    const link = within(bar()).getByText('Compare the first 4').closest('a');
    expect(link?.getAttribute('href')).toBe('#/compare?ids=r0,r1,r2,r3');
  });

  it('is a link in the right-click menu too', () => {
    renderConnect(table({ selectable: true, rowActions: () => [], bulkActions: [compare] }));
    select(['Row 1', 'Row 2']);
    fireEvent.contextMenu(screen.getByText('Row 2'), { clientX: 1, clientY: 1 });
    const item = within(screen.getByRole('menu', { name: 'Row actions' })).getByRole('menuitem', {
      name: 'Compare',
    });
    expect(item.getAttribute('href')).toBe('#/compare?ids=r1,r2');
  });
});

describe('a bulk action that cannot run now', () => {
  it('is drawn disabled with its reason, and a click runs nothing', () => {
    const run = jest.fn();
    renderConnect(
      table({
        selectable: true,
        bulkActions: [{ key: 'hide', label: 'Hide', run, disabledReason: 'Phone needed' }],
      })
    );
    fireEvent.click(screen.getByText('Row 1'));
    const button = within(screen.getByRole('toolbar')).getByText('Hide').closest('button');
    expect(button?.getAttribute('aria-disabled')).toBe('true');
    expect(within(screen.getByRole('toolbar')).getByText('Phone needed')).toBeTruthy();
    fireEvent.click(button as HTMLElement);
    expect(run).not.toHaveBeenCalled();
  });

  it('is a disabled item in the row menu with the reason as its hint', () => {
    const run = jest.fn();
    renderConnect(
      table({
        selectable: true,
        rowActions: () => [],
        bulkActions: [{ key: 'hide', label: 'Hide', run, disabledReason: 'Phone needed' }],
      })
    );
    fireEvent.contextMenu(screen.getByText('Row 2'), { clientX: 1, clientY: 1 });
    const item = within(screen.getByRole('menu', { name: 'Row actions' })).getByRole('menuitem', {
      name: 'Hide',
    });
    expect(item.hasAttribute('disabled') || item.getAttribute('data-disabled') === 'true').toBe(
      true
    );
    expect(item.getAttribute('title')).toBe('Phone needed');
    fireEvent.click(item);
    expect(run).not.toHaveBeenCalled();
  });
});
