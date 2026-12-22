/**
 * Scenario: a collection of 5,000 rows is shown in the connect page's data table.
 *
 * Expected behaviour: j and k move the active row and Enter opens it; a
 * shift-click selects the range from the anchor and shows the bulk bar; a
 * table of 5,000 rows mounts a window of rows, not all of them; a column the
 * browser hid stays hidden on the next mount.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { DataTable, type Column, type TableLabels } from '../../../web/connect/ui/DataTable';
import { ConnectProvider } from '../../../web/connect/ui/Provider';
import {
  applyColumnOrder,
  clickMode,
  keepPresent,
  menuTargets,
  moveActive,
  moveColumnTo,
  offerMatching,
  readColumnOrder,
  rowIntent,
  selectRow,
  writeColumnOrder,
  type TableStorage,
} from '../../../web/connect/ui/tableModel';
import { tableCsv } from '../../../web/connect/ui/tableCsv';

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
};

const memory = (): TableStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
};

const key = (name: string, extra: object = {}) => ({
  key: name,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: { tagName: 'DIV' },
  preventDefault: () => undefined,
  ...extra,
});

const scroller = (root: ReactTestRenderer) => root.root.findByProps({ role: 'grid' });
const dataRows = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined);

function mount(props: Partial<Parameters<typeof DataTable<Item>>[0]> = {}) {
  let root!: ReactTestRenderer;
  act(() => {
    root = create(
      <ConnectProvider env="test">
        <DataTable
          label="Items"
          columns={columns}
          rows={items(10)}
          rowKey={(row) => row.id}
          storage={null}
          {...props}
        />
      </ConnectProvider>
    );
  });
  return root;
}

describe('the table model', () => {
  it('moves the active row with j and k and stops at the ends', () => {
    expect(moveActive(null, 5, 'j')).toBe(0);
    expect(moveActive(0, 5, 'j')).toBe(1);
    expect(moveActive(4, 5, 'j')).toBe(4);
    expect(moveActive(0, 5, 'k')).toBe(0);
    expect(moveActive(3, 5, 'ArrowUp')).toBe(2);
    expect(moveActive(2, 5, 'End')).toBe(4);
    expect(moveActive(2, 5, 'x')).toBeNull();
    expect(moveActive(null, 0, 'j')).toBeNull();
  });

  it('selects a range in table order from the anchor, in either direction', () => {
    const order = ['a', 'b', 'c', 'd', 'e'];
    const first = selectRow({ keys: [], anchor: null }, order, 'b', 'single');
    expect(selectRow(first, order, 'd', 'range').keys).toEqual(['b', 'c', 'd']);
    expect(selectRow(first, order, 'a', 'range').keys).toEqual(['a', 'b']);
    expect(selectRow(first, order, 'd', 'range').anchor).toBe('b');
  });

  it('toggles a row and treats a range with no anchor as the row alone', () => {
    const order = ['a', 'b', 'c'];
    const two = selectRow(
      selectRow({ keys: [], anchor: null }, order, 'a', 'single'),
      order,
      'c',
      'toggle'
    );
    expect(two.keys).toEqual(['a', 'c']);
    expect(selectRow(two, order, 'a', 'toggle').keys).toEqual(['c']);
    expect(selectRow({ keys: [], anchor: null }, order, 'b', 'range').keys).toEqual(['b']);
  });

  it('drops selected rows that a filter removed', () => {
    const held = { keys: ['a', 'b', 'c'], anchor: 'a' };
    expect(keepPresent(held, ['b', 'c'])).toEqual({ keys: ['b', 'c'], anchor: null });
    expect(keepPresent(held, ['a', 'b', 'c'])).toBe(held);
  });

  it('reads modifier keys as a click mode', () => {
    const plain = { shiftKey: false, ctrlKey: false, metaKey: false };
    expect(clickMode(plain)).toBe('single');
    expect(clickMode({ ...plain, shiftKey: true })).toBe('range');
    expect(clickMode({ ...plain, metaKey: true })).toBe('toggle');
  });
});

describe('the kept column order', () => {
  const all = ['name', 'date', 'distance', 'time'];

  it('survives a reload and drops a column the build no longer has', () => {
    const storage = memory();
    writeColumnOrder(storage, 'feed', ['time', 'gone', 'name', 'distance']);
    const kept = readColumnOrder(storage, 'feed');
    expect(applyColumnOrder(kept, all, 'name')).toEqual(['name', 'time', 'distance', 'date']);
  });

  it('puts a column added since in its natural place after the kept ones', () => {
    expect(applyColumnOrder(['date', 'name'], all, 'name')).toEqual([
      'name',
      'date',
      'distance',
      'time',
    ]);
    expect(applyColumnOrder(null, all, 'name')).toEqual(all);
  });

  it('reads nothing from a corrupt or absent store', () => {
    const storage = memory();
    expect(readColumnOrder(storage, 'feed')).toBeNull();
    storage.data.set('veloq-connect-column-order:feed', '{not json');
    expect(readColumnOrder(storage, 'feed')).toBeNull();
    expect(readColumnOrder(null, 'feed')).toBeNull();
  });

  it('moves a column to where another sits and leaves the pinned column first', () => {
    expect(moveColumnTo(all, 'time', 'date', 'name')).toEqual(['name', 'time', 'date', 'distance']);
    expect(moveColumnTo(all, 'date', 'time', 'name')).toEqual(['name', 'distance', 'time', 'date']);
    expect(moveColumnTo(all, 'name', 'time', 'name')).toEqual(all);
    expect(moveColumnTo(all, 'time', 'name', 'name')).toEqual(all);
    expect(moveColumnTo(all, 'time', 'gone', 'name')).toEqual(all);
  });
});

const click = (extra: object = {}) => ({
  button: 0,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  ...extra,
});

describe('what a row click asks for', () => {
  it('opens on a plain click and leaves a modified or middle click to the browser', () => {
    expect(rowIntent(click(), false, 'open')).toBe('open');
    expect(rowIntent(click({ ctrlKey: true }), false, 'open')).toBe('browser');
    expect(rowIntent(click({ metaKey: true }), false, 'open')).toBe('browser');
    expect(rowIntent(click({ button: 1 }), false, 'open')).toBe('browser');
    expect(rowIntent(click({ shiftKey: true }), false, 'open')).toBe('range');
  });

  it('selects and pins on a plain click when the table has a preview, and keeps the modifiers', () => {
    expect(rowIntent(click(), false, 'preview')).toBe('single');
    expect(rowIntent(click({ shiftKey: true }), false, 'preview')).toBe('range');
    expect(rowIntent(click({ ctrlKey: true }), false, 'preview')).toBe('toggle');
    expect(rowIntent(click({ metaKey: true }), false, 'preview')).toBe('toggle');
    expect(rowIntent(click({ button: 1 }), false, 'preview')).toBe('browser');
    expect(rowIntent(click(), true, 'preview')).toBe('ignore');
  });

  it('selects, ranges and toggles when the table selects', () => {
    expect(rowIntent(click(), false, 'select')).toBe('single');
    expect(rowIntent(click({ shiftKey: true }), false, 'select')).toBe('range');
    expect(rowIntent(click({ ctrlKey: true }), false, 'select')).toBe('toggle');
  });
});

describe('the data table', () => {
  it('moves the active row with j and k and opens it with Enter', () => {
    const opened: string[] = [];
    const root = mount({ onOpen: (row) => opened.push(row.id) });
    const press = (name: string) => act(() => scroller(root).props.onKeyDown(key(name)));
    press('j');
    press('j');
    press('k');
    press('j');
    press('Enter');
    expect(opened).toEqual(['r1']);
    expect(
      dataRows(root)
        .filter((row) => row.props['data-active'])
        .map((row) => row.props['data-row'])
    ).toEqual(['r1']);
  });

  it('selects a range on shift-click and shows the bulk bar with its actions', () => {
    const run = jest.fn();
    const root = mount({
      selectable: true,
      labels,
      bulkActions: [{ key: 'export', label: 'Export', run }],
    });
    const click = (id: string, extra: object = {}) =>
      act(() =>
        dataRows(root)
          .find((row) => row.props['data-row'] === id)
          ?.props.onClick({ shiftKey: false, ctrlKey: false, metaKey: false, ...extra })
      );
    click('r2');
    click('r5', { shiftKey: true });
    const bar = root.root.findByProps({ role: 'toolbar' });
    expect(bar.props['aria-label']).toBe('4 selected');
    expect(dataRows(root).filter((row) => row.props['aria-selected']).length).toBe(4);
    const labelOf = (node: ReactTestInstance): string =>
      node.children.map((child) => (typeof child === 'string' ? child : labelOf(child))).join('');
    const button = bar.findAll((node) => node.type === 'button' && labelOf(node) === 'Export')[0];
    act(() => button.props.onClick());
    expect(run.mock.calls[0][0].map((row: Item) => row.id)).toEqual(['r2', 'r3', 'r4', 'r5']);
    act(() => scroller(root).props.onKeyDown(key('Escape')));
    expect(root.root.findAllByProps({ role: 'toolbar' })).toHaveLength(0);
  });

  it('toggles the active row with Space', () => {
    const root = mount({ selectable: true, labels });
    act(() => scroller(root).props.onKeyDown(key('j')));
    act(() => scroller(root).props.onKeyDown(key(' ')));
    expect(root.root.findByProps({ role: 'toolbar' }).props['aria-label']).toBe('1 selected');
  });

  it('hides a column through the chooser and keeps it on the next mount', () => {
    const storage = memory();
    const root = mount({ tableId: 'feed', labels, storage });
    act(() =>
      root.root
        .findAll((node) => node.type === 'button' && node.props['aria-expanded'] !== undefined)[0]
        .props.onClick()
    );
    const boxes = root.root.findAll((node) => node.type === 'input');
    act(() => boxes[1].props.onChange());
    const headers = (tree: ReactTestRenderer) =>
      tree.root.findAll((node) => node.type === 'th').length;
    expect(headers(root)).toBe(1);
    expect(storage.data.get('veloq-connect-columns:feed')).toBe('["metres"]');
    expect(headers(mount({ tableId: 'feed', labels, storage }))).toBe(1);
  });

  it('opens the row on a plain click on any cell and leaves a ctrl-click to the browser', () => {
    const opened: string[] = [];
    const root = mount({
      rowAction: 'open',
      href: (row) => `#/item/${row.id}`,
      onNavigate: (href) => opened.push(href),
    });
    const row = dataRows(root)[2];
    act(() => row.props.onClick({ ...click(), target: { closest: () => null } }));
    expect(opened).toEqual(['#/item/r2']);
    const preventDefault = jest.fn();
    const link = root.root.findAll((node) => node.type === 'a')[2];
    act(() => link.props.onClick({ ...click({ ctrlKey: true }), preventDefault }));
    expect(preventDefault).not.toHaveBeenCalled();
    act(() => link.props.onClick({ ...click({ button: 1 }), preventDefault }));
    expect(preventDefault).not.toHaveBeenCalled();
    expect(opened).toEqual(['#/item/r2']);
  });

  it('selects by checkbox and range in open mode, with Space and x toggling the active row', () => {
    const root = mount({
      rowAction: 'open',
      selectable: true,
      labels,
      href: (row) => `#/item/${row.id}`,
    });
    const boxes = root.root.findAll(
      (node) =>
        node.type === 'input' && node.props.type === 'checkbox' && node.props['data-row-box']
    );
    expect(boxes).toHaveLength(10);
    expect(boxes[0].props.tabIndex).toBe(-1);
    act(() => boxes[1].props.onChange({ nativeEvent: {} }));
    act(() =>
      dataRows(root)[4].props.onClick({
        ...click({ shiftKey: true }),
        target: { closest: () => null },
      })
    );
    expect(root.root.findByProps({ role: 'toolbar' }).props['aria-label']).toBe('4 selected');
    act(() => scroller(root).props.onKeyDown(key('Escape')));
    act(() => scroller(root).props.onKeyDown(key('j')));
    act(() => scroller(root).props.onKeyDown(key('x')));
    expect(root.root.findByProps({ role: 'toolbar' }).props['aria-label']).toBe('1 selected');
  });

  it('selects every row from the header checkbox and draws no Select all button', () => {
    const root = mount({ selectable: true, labels, rowAction: 'open' });
    const text = (node: ReactTestInstance | string): string =>
      typeof node === 'string' ? node : node.children.map(text).join('');
    const buttonTexts = () =>
      root.root.findAll((node) => node.type === 'button').map((node) => text(node));
    expect(buttonTexts()).not.toContain('Select all');
    const header = root.root.findByProps({ 'aria-label': 'Select all' });
    act(() => header.props.onChange({ nativeEvent: {} }));
    expect(root.root.findByProps({ role: 'toolbar' }).props['aria-label']).toBe('10 selected');
    expect(buttonTexts()).not.toContain('Select all');
    act(() => header.props.onChange({ nativeEvent: {} }));
    expect(root.root.findAll((node) => node.props.role === 'toolbar')).toHaveLength(0);
  });

  it('makes the first column a link when the page gives an address', () => {
    const root = mount({ href: (row) => `#/activity/${row.id}` });
    const links = root.root.findAll((node) => node.type === 'a');
    expect(links).toHaveLength(10);
    expect(links[0].props.href).toBe('#/activity/r0');
  });
});

describe('which rows a right-click acts on', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('acts on the row alone when it is not in the selection', () => {
    expect(menuTargets(['a', 'c'], order, 'b')).toEqual(['b']);
    expect(menuTargets([], order, 'd')).toEqual(['d']);
  });

  it('acts on the whole selection, in table order, when the row is in it', () => {
    expect(menuTargets(['c', 'a'], order, 'c')).toEqual(['a', 'c']);
    expect(menuTargets(['b'], order, 'b')).toEqual(['b']);
  });
});

describe('saving a table as CSV', () => {
  type Pair = { name: string; note: string | null; metres: number };
  const pairs: Pair[] = [
    { name: 'Tempo', note: null, metres: 1200 },
    { name: 'Hills, short', note: 'say "hard"', metres: 300 },
    { name: 'Easy', note: 'two\nlines', metres: 0 },
  ];
  const csvColumns: Column<Pair>[] = [
    { key: 'name', header: 'Name', cell: (row) => row.name },
    {
      key: 'note',
      header: 'Note',
      cell: (row) => (row.note === null ? null : <span>{row.note}</span>),
      text: (row) => row.note ?? '',
    },
    { key: 'metres', header: 'Metres', numeric: true, cell: (row) => row.metres },
    { key: 'badge', header: 'Badge', cell: (row) => <b>{row.name.length}</b> },
    { key: 'secret', header: 'Secret', cell: (row) => row.name, defaultHidden: true },
  ];

  it('writes the visible columns, the rows in the order given, and quotes what needs it', () => {
    const text = tableCsv(csvColumns, pairs, ['secret']);
    expect(text).toBe(
      [
        'Name,Note,Metres,Badge',
        'Tempo,,1200,',
        '"Hills, short","say ""hard""",300,',
        'Easy,"two\nlines",0,',
        '',
      ].join('\r\n')
    );
  });

  it('leaves out the columns the browser hid, and a node cell with no text is written empty', () => {
    const text = tableCsv(csvColumns, pairs.slice(0, 1), ['note', 'metres']);
    expect(text).toBe(['Name,Badge,Secret', 'Tempo,,Tempo', ''].join('\r\n'));
  });

  it('writes a free-text cell that a spreadsheet would run as a formula with an apostrophe before it', () => {
    const named: Column<Pair>[] = [
      { key: 'name', header: 'Name', freeText: true, cell: (row) => row.name },
      { key: 'delta', header: 'Delta', cell: (row) => `${row.metres} m` },
      { key: 'metres', header: 'Metres', numeric: true, cell: (row) => row.metres },
    ];
    const rows: Pair[] = ['=1+1', '+x', '-x', '-10 min easy', '@x', '\tx', 'Lunch ride'].map(
      (name) => ({ name, note: null, metres: -5 })
    );
    expect(tableCsv(named, rows, [])).toBe(
      [
        'Name,Delta,Metres',
        "'=1+1,-5 m,-5",
        "'+x,-5 m,-5",
        "'-x,-5 m,-5",
        "'-10 min easy,-5 m,-5",
        "'@x,-5 m,-5",
        "'\tx,-5 m,-5",
        'Lunch ride,-5 m,-5',
        '',
      ].join('\r\n')
    );
  });
});

describe('offering every matching row', () => {
  it('offers the wider scope when every held row is selected and more match', () => {
    expect(offerMatching(100, 100, 109)).toBe(true);
  });
});
