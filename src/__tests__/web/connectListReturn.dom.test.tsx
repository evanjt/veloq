/**
 * @jest-environment jsdom
 *
 * Scenario: a list of rows that open a detail page, with the address holding the row.
 *
 * Expected behaviour: a mouse click on a row tells the page which row it is on before it
 * navigates, as the keyboard does, so Back returns to that row. A table mounted with a selected
 * row far down the list has that row in its window.
 */

import { fireEvent, screen } from '@testing-library/react';

import { DataTable, type Column, type TableLabels } from '../../../web/connect/ui/DataTable';
import { renderConnect } from '../__shared__/connectMantine';

type Item = { id: string; name: string };

const items = (count: number): Item[] =>
  Array.from({ length: count }, (_, at) => ({ id: `r${at}`, name: `Row ${at}` }));

const columns: Column<Item>[] = [
  { key: 'name', header: 'Name', cell: (row) => row.name },
  { key: 'id', header: 'Id', cell: (row) => `id-${row.id}` },
];

const labels: TableLabels = {
  count: (rows) => `${rows} rows`,
  selected: (count) => `${count} selected`,
  clearSelection: 'Clear',
  selectAll: 'Select all',
  columns: 'Columns',
  resizeColumn: (name) => `Resize ${name}`,
  rowMenu: 'Row actions',
};

const table = (props: Partial<Parameters<typeof DataTable<Item>>[0]> = {}) => (
  <DataTable
    label="Items"
    tableId="items"
    labels={labels}
    columns={columns}
    rows={items(10)}
    rowKey={(row) => row.id}
    storage={null}
    rowAction="open"
    href={(row) => `#/item/${row.id}`}
    {...props}
  />
);

describe('opening a row with the mouse', () => {
  it('reports the row as active before the link the browser follows', () => {
    const calls: string[] = [];
    renderConnect(
      table({
        onActiveChange: (row) => calls.push(`active ${row.id}`),
        onNavigate: (href) => calls.push(`go ${href}`),
      })
    );
    fireEvent.click(screen.getByText('Row 3'));
    expect(calls).toEqual(['active r3']);
  });

  it('reports the row as active, then navigates to it, on a click beside the link', () => {
    const calls: string[] = [];
    renderConnect(
      table({
        onActiveChange: (row) => calls.push(`active ${row.id}`),
        onNavigate: (href) => calls.push(`go ${href}`),
      })
    );
    fireEvent.click(screen.getByText('id-r3'));
    expect(calls).toEqual(['active r3', 'go #/item/r3']);
  });
});

describe('a table mounted with a selected row', () => {
  vaultIt('has a row far down the list in its window', () => {
    renderConnect(table({ rows: items(10_000), selectedKey: 'r4000' }));
    expect(document.querySelector('tbody tr[data-row="r4000"]')).not.toBeNull();
  });

  vaultIt('has the first rows in its window when none is selected', () => {
    renderConnect(table({ rows: items(10_000) }));
    expect(document.querySelector('tbody tr[data-row="r0"]')).not.toBeNull();
    expect(document.querySelector('tbody tr[data-row="r4000"]')).toBeNull();
  });
});
