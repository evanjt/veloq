// A dense table: a sticky header with a sort affordance on sortable columns,
// right-aligned tabular figures on numeric ones, and a count line.
//
// One prop decides what a row does. With `rowAction: 'open'` the primary column
// carries the row's link, stretched over the row: a plain click or Enter
// navigates, and a ctrl, cmd or middle click is the browser's own. Selection is
// a checkbox column and shift-click. With `'select'` (the default) a click
// selects, shift-click selects a range and ctrl-click toggles.
//
// One keyboard model serves both: the table is the one tab stop, j and k, the
// arrows, Home and End move the active row, Enter opens it, Space or x toggles
// it, Escape clears the selection. A bar offers the bulk actions while rows are
// selected. A column chooser keeps what a browser hid, per table, and a handle on each header
// resizes its column, the width kept per table too. With `rowActions` a right-click on a row
// opens a menu of that row's actions and the bulk actions, acting on the whole selection when
// the row is in it. With `preview` the focused row fills a slot beside the table. Past
// `VIRTUALISE_PAST` rows only the rows in view are mounted, by the height of a
// rendered row.

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent,
  MouseEvent,
  PointerEvent,
  ReactNode,
} from "react";

import { UnstyledButton } from "@mantine/core";

import {
  browserStorage,
  clampWidth,
  dividerKey,
  draggedWidth,
} from "./behaviour";
import { registerList } from "../listHandle";
import { registerShortcuts } from "../shortcuts";
import { ActionLink, Button } from "./Button";
import { ListFilter, type ListFilterProps } from "./ListFilter";
import { ListHeader } from "./ListHeader";
import { ContextMenu, Menu, type MenuItem } from "./Menu";
import { saveText } from "../download";
import {
  COLUMN_KEY_STEP,
  DEFAULT_VIEWPORT,
  keepPresent,
  MAX_COLUMN_WIDTH,
  menuTargets,
  MIN_COLUMN_WIDTH,
  expansionKey,
  moveActive,
  NO_SELECTION,
  readWidths,
  ROW_HEIGHT,
  rowIntent,
  scrollToRow,
  offerMatching,
  selectAll,
  selectRow,
  storedHidden,
  applyColumnOrder,
  moveColumnTo,
  readColumnOrder,
  writeColumnOrder,
  toggleColumn,
  visibleWindow,
  writeHidden,
  writeWidths,
  type RowAction,
  type RowSelection,
  type TableStorage,
} from "./tableModel";
import { tableCsv } from "./tableCsv";
import { fromScreenPx, remLength, rootFontPx } from "./rootSize";

export type SortDirection = "asc" | "desc";

export type Column<Row> = {
  key: string;
  /** What the head shows; a node when the page fills it. */
  header: ReactNode;
  /**
   * The column's name for the chooser and for assistive technology, when the header is not
   * text. A column whose header is empty shows it as a visually hidden header.
   */
  label?: string;
  numeric?: boolean;
  /**
   * A text column whose cells clip with an ellipsis when the pane is narrower than the
   * text. The full text is the cell's title; a node cell takes its title from `cellProps`.
   */
  clip?: boolean;
  /** The column that carries the row's link in an `open` table; the first shown one when none does. */
  primary?: boolean;
  /** Hidden until the browser keeps a choice in the column chooser. */
  defaultHidden?: boolean;
  sortable?: boolean;
  /** A class on the column's head cell. */
  headerClass?: string;
  /** Extra attributes on the column's cell in a row, such as a `data-` hook the page styles by. */
  cellProps?: (row: Row) => Record<string, string | boolean | undefined>;
  cell: (row: Row) => ReactNode;
  /**
   * The value the column writes to a CSV file, in the figure and unit the cell shows. A cell that
   * is text or a number writes itself, so this is for a cell that is a node, such as a link.
   */
  text?: (row: Row) => string;
};

/**
 * An action on the selected rows. It either acts (`run`, drawn as a button) or navigates
 * (`href`, drawn as a link that opens in a new tab and shows its address).
 */
/**
 * One group of a grouped table: a head row that opens onto the rows beneath it. A row held by two
 * groups is listed under both, and is one row to the selection.
 */
export type RowGroup<Row> = {
  key: string;
  /** The head's spoken name. */
  name: string;
  /** What the head shows in the primary column. */
  label: ReactNode;
  /** How many rows the group holds, whether or not it is open. */
  count: number;
  /** What the head shows under each column keyed here. */
  totals?: Readonly<Partial<Record<string, ReactNode>>>;
  open: boolean;
  /** The rows listed under the head while it is open. */
  rows: readonly Row[];
  /** Whether the head's own checkbox is ticked. */
  selected: boolean;
};

/** A line of the body: a group's head, or a row, which sits in the table once per group holding it. */
type Line<Row> =
  | { kind: "head"; key: string; group: RowGroup<Row> }
  | { kind: "row"; key: string; rowKey: string; row: Row };

export type BulkAction<Row> = {
  key: string;
  label: string;
  /** May return a promise; the action reads as busy until it settles. Absent for a link. */
  run?: (rows: readonly Row[]) => void | Promise<void>;
  /** A run of this action is in flight: it shows busy and every bulk action is disabled. */
  busy?: boolean;
  /** What the running action reports, with its progress and a way to stop it. */
  running?: {
    status: string;
    done: number;
    total: number;
    cancel: { label: string; run: () => void };
  };
  /** Shown only when this holds for the rows it would act on; absent means always. */
  when?: (rows: readonly Row[]) => boolean;
  /** The address the rows lead to, or null when they lead nowhere. Given at most `max` rows. */
  href?: (rows: readonly Row[]) => string | null;
  /** Fewest rows the action takes; below it a link is disabled and carries `belowMinHint`. */
  min?: number;
  /** Most rows the action takes; past it only the first `max` are given to `href`. */
  max?: number;
  belowMinHint?: string;
  /** Why these rows lead nowhere, when the count is the reason; the link is then disabled. */
  refuse?: (rows: readonly Row[]) => string | null;
  /** The label once more rows are selected than `max`, given how many are used. */
  pastMaxLabel?: (used: number) => string;
  /** The label given how many rows a run acts on, for an action whose name carries the count. */
  countLabel?: (count: number) => string;
  /** Listed in the bar's More menu rather than beside the others. */
  secondary?: boolean;
  /** Why the action cannot run now: it is drawn disabled with this beside it. */
  disabledReason?: string | undefined;
};

type ResolvedAction = { label: string; href: string | null; hint?: string };

/** The label a run action shows for the rows it would act on: its count form when it has one. */
function bulkLabel<Row>(action: BulkAction<Row>, count: number): string {
  return action.countLabel ? action.countLabel(count) : action.label;
}

/** What a navigating bulk action shows for the rows selected: its label, address and why not. */
function resolveLink<Row>(
  action: BulkAction<Row>,
  rows: readonly Row[],
): ResolvedAction {
  const below = action.min !== undefined && rows.length < action.min;
  const past = action.max !== undefined && rows.length > action.max;
  const used = past ? rows.slice(0, action.max) : rows;
  const refusal = action.refuse?.(rows) ?? null;
  const href = below || refusal !== null ? null : (action.href?.(used) ?? null);
  const label =
    past && action.pastMaxLabel
      ? action.pastMaxLabel(used.length)
      : action.label;
  return {
    label,
    href,
    ...(refusal !== null
      ? { hint: refusal }
      : href === null && action.belowMinHint !== undefined
        ? { hint: action.belowMinHint }
        : {}),
  };
}

/** The words a table shows; the page supplies them, translated. */
export type TableLabels = {
  count: (rows: number) => string;
  selected: (count: number) => string;
  clearSelection: string;
  selectAll: string;
  /** The bar's count when every held row is selected and more match: "100 of 109 selected". */
  selectedOfMatching?: (selected: number, matched: number) => string;
  /** The button that widens the selection to every match: "Select all 109 matching". */
  selectMatching?: (matched: number) => string;
  /** The bar's count once the selection is every match: "All 109 matching selected". */
  allMatchingSelected?: (matched: number) => string;
  /** The text of a bulk action once it acts on every match: "Export GPX (109)". */
  actionOnMatching?: (action: string, matched: number) => string;
  columns: string;
  /** The name of a row's checkbox, given the row's own name. */
  selectRow?: (name: string) => string;
  /** The bulk bar's menu of secondary actions. */
  more?: string;
  /** The name of a column's resize handle, given the column's name. */
  resizeColumn?: (column: string) => string;
  /** The name of the right-click menu on a row. */
  rowMenu?: string;
  /** The first item of a linked row's menu, which goes to the row's page. */
  rowOpen?: string;
  /** The second item of a linked row's menu, which copies the row's address. */
  rowCopyLink?: string;
  /** The name of a row's overflow button, given the row's name; the button is drawn when set. */
  rowMore?: (name: string) => string;
  /** The name of the button that saves the table's rows as CSV. */
  saveCsv?: string;
};

/** The longest formatted value of each numeric column, in characters, so a window of rows never resizes it. */
function widestValues<Row>(
  rows: readonly Row[],
  columns: readonly Column<Row>[],
): Record<string, number> {
  const widest: Record<string, number> = {};
  for (const column of columns) {
    if (!column.numeric) continue;
    let longest = 0;
    for (const row of rows) {
      const value = column.cell(row);
      if (typeof value === "string" || typeof value === "number") {
        longest = Math.max(longest, String(value).length);
      }
    }
    widest[column.key] = longest;
  }
  return widest;
}

function initialHidden<Row>(
  storage: TableStorage | null,
  tableId: string | undefined,
  columns: readonly Column<Row>[],
): string[] {
  const kept = tableId ? storedHidden(storage, tableId) : null;
  return (
    kept ??
    columns.filter((column) => column.defaultHidden).map((column) => column.key)
  );
}

/** A cell's text when it is a string or a number, for a title; a node has none. */
function plainText(content: ReactNode): string | undefined {
  return typeof content === "string" || typeof content === "number"
    ? String(content)
    : undefined;
}

/** True when a header draws nothing, so the column needs a hidden name. */
function isBlank(content: ReactNode): boolean {
  return (
    content === null ||
    content === undefined ||
    content === false ||
    content === ""
  );
}

function headerText(content: ReactNode, label: string | undefined): ReactNode {
  if (!isBlank(content) || label === undefined) return content;
  return <span data-kit="visually-hidden">{label}</span>;
}

/** The inline size of a column the browser resized; none leaves the stylesheet's own. */
function sizeStyle(width: number | undefined): CSSProperties | undefined {
  return width === undefined
    ? undefined
    : { width: remLength(width), minWidth: remLength(width), maxWidth: remLength(width) };
}

function navigateTo(href: string) {
  window.location.assign(href);
}

/** True when the click landed on a control inside the row, which handles it itself. */
function onControl(target: EventTarget | null): boolean {
  const reach = target as { closest?: (selector: string) => unknown } | null;
  return Boolean(reach?.closest?.("a, button, input, label, select, textarea"));
}

/** The toolbar alone, or, for a list pane, the list header with the toolbar as its count line. */
function TableHead(props: {
  header: { filter?: ReactNode; views?: ReactNode; className?: string } | undefined;
  children: ReactNode;
}) {
  if (!props.header) return <>{props.children}</>;
  return (
    <ListHeader
      className={props.header.className}
      filter={props.header.filter}
      views={props.header.views}
    >
      {props.children}
    </ListHeader>
  );
}

export function DataTable<Row>(props: {
  label: string;
  /** A class the page names for its own layout rules, on the frame round the table. */
  className?: string;
  /** A class the page names for its own cell rules, on the table itself. */
  tableClassName?: string;
  /** A leading cell on every row, before the first column; it has no sort and no chooser entry. */
  marker?: { header: ReactNode; label?: string; cell: (row: Row) => ReactNode };
  /** Extra attributes for a row, such as `data-` hooks the page styles by. */
  rowProps?: (row: Row) => Record<string, string | boolean | undefined>;
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  sort?: { key: string; direction: SortDirection };
  onSort?: (key: string) => void;
  selectedKey?: string | null;
  /** Marks several rows selected at once; takes the place of `selectedKey`. */
  isSelected?: (row: Row) => boolean;
  /** Called for a click that selects or is not a navigation; not for one that opens the row. */
  onRowClick?: (row: Row, event: MouseEvent) => void;
  onRowHover?: (row: Row | null) => void;
  /**
   * The key of a row a map or chart is pointing at. The row is marked `data-lit` and, when it
   * is out of view, scrolled to and mounted.
   */
  litKey?: string | null;
  /**
   * What a plain click does: `open` navigates to its `href`, `select` selects it, `preview`
   * selects it and pins it in a preview pane. Enter and a double-click open the row's `href`
   * in the last two.
   */
  rowAction?: RowAction;
  /**
   * Rows that open onto more beneath them. Right opens the active row and Left closes it; the
   * page holds which are open and draws what they open onto.
   */
  expand?: {
    isOpen: (row: Row) => boolean;
    onToggle: (row: Row, open: boolean) => void;
    render: (row: Row) => ReactNode;
  };
  /**
   * Rows set under head rows. `rows` is then every row the selection and the bulk actions can
   * reach, not what is drawn: the body draws each head, and under an open one its `rows`. Right
   * opens the active head and Left closes it, Enter toggles it, and Space ticks its checkbox.
   */
  groups?: {
    heads: readonly RowGroup<Row>[];
    onToggle: (key: string, open: boolean) => void;
    onSelect: (key: string) => void;
    /** The checkbox of a head, named for its group. */
    selectLabel: (name: string) => string;
    /** The head's toggle, named for its group. */
    toggleLabel: (name: string, open: boolean) => string;
  };
  /** Called by Enter on the active row of a table with no `href`. */
  onOpen?: (row: Row) => void;
  /** The row's page, carried by the primary column's link. */
  href?: (row: Row) => string;
  /** Takes a plain click or Enter on a row to its page; the default sets the address. */
  onNavigate?: (href: string) => void;
  /** Called when a key moves the active row, so a page can follow the cursor. */
  onActiveChange?: (row: Row) => void;
  /** Rows the table selects and counts itself; the bulk bar shows while any is selected. */
  selectable?: boolean;
  /**
   * The keys of the selected rows when the page holds the selection, so a chart or a map can
   * select a row too. The table still tells `onSelectionChange` what a click chose.
   */
  selectedKeys?: readonly string[];
  bulkActions?: readonly BulkAction<Row>[];
  /**
   * For a table that loads its rows in pages: how many rows the filter matches, and how to read
   * them all. The bar then offers every match once every held row is selected, and a bulk action
   * on that scope runs over what `collect` returns, or nothing when it returns null. `scope`
   * names the filter, so a new filter drops the choice.
   */
  matching?: {
    count: number | undefined;
    scope: string;
    collect: () => Promise<readonly Row[] | null>;
    /** Called when the selection widens to every match, or is narrowed back to the rows held. */
    onWide?: (wide: boolean) => void;
  };
  /**
   * The actions of one row, shown in a right-click menu on it above the bulk actions. Giving
   * this turns the menu on; the bulk actions then run on the selection when the row is in it.
   */
  rowActions?: (row: Row) => readonly MenuItem[];
  /**
   * A slot beside the table that the page fills with the focused row, or null when none is
   * focused. The arrow keys, a click and a right-click all move the focus.
   */
  preview?: { label: string; render: (row: Row | null) => ReactNode };
  onSelectionChange?: (rows: readonly Row[]) => void;
  /** Names the table for the column chooser's kept choice; without it the chooser is off. */
  tableId?: string;
  /**
   * The file a save as CSV writes the table's rows to, with the table and period in its name. The
   * bar shows the save button while it is set and the labels name it.
   */
  exportName?: string;
  labels?: TableLabels;
  /** The row's own name, for its checkbox and overflow button; the primary text cell when absent. */
  rowName?: (row: Row) => string;
  /**
   * The list's filter, drawn at the start of the toolbar. Its "N of M" count takes the place of
   * the toolbar's row count, and the toolbar stays while the filter leaves no rows.
   */
  filter?: ListFilterProps;
  /**
   * What the body says when `rows` is empty: one full-width status row, the toolbar kept. `filtered`
   * is given only while a filter (text or chips) is on; it replaces the page's own copy and offers
   * one control that clears every filter together.
   */
  empty?: {
    title: string;
    detail?: string;
    /** The action that fills the list, shown when no filter is on. */
    action?: ReactNode;
    filtered?: { title: string; detail?: string; clearLabel: string; onClear: () => void };
  };
  /** Controls the page puts in the toolbar, after the filter, so the list has one bar. */
  toolbar?: ReactNode;
  /**
   * The list pane's head, for a list set beside a map: the filter row and the views above the
   * toolbar, which becomes the header's count line. `count` takes the place of the row count.
   */
  header?: { filter?: ReactNode; views?: ReactNode; count?: ReactNode; className?: string };
  /** A one-line toolbar and a shorter header row, for a page whose list is the page. */
  dense?: boolean;
  /**
   * `selection` keeps the bar off the table while nothing is selected, for a page whose filter
   * row sits in its page header: the bar then holds only the selection and its actions.
   */
  bar?: 'selection';
  /** A last row pinned under the rows, such as the count or totals of what is listed. */
  foot?: ReactNode;
  /**
   * With `totals`, the foot row is one cell per shown column: `foot` sits under the primary column
   * and each column keyed here holds its figure, so a total reads under the column it adds up.
   * Without it the foot is one cell across the table.
   */
  totals?: Readonly<Partial<Record<string, ReactNode>>>;
  storage?: TableStorage | null;
  /**
   * The shown columns a page keeps in its address. Keys, when not null, are the columns on show
   * in their order and win over the browser's kept choice for as long as they stand, and an edit
   * made under them is not written to the browser. `onShown` hears the columns on show, in order,
   * once at mount and after each change.
   */
  shownColumns?: { keys: readonly string[] | null; onShown: (keys: string[]) => void };
}) {
  const { rows, columns } = props;
  const storage =
    props.storage === undefined ? browserStorage() : props.storage;
  const [localHidden, setHidden] = useState<string[]>(() =>
    initialHidden(storage, props.tableId, columns),
  );
  const [localOrder, setKeptOrder] = useState<string[] | null>(() =>
    props.tableId ? readColumnOrder(storage, props.tableId) : null,
  );
  const [dragged, setDragged] = useState<string | null>(null);
  const [sizes, setSizes] = useState<Record<string, number>>(() =>
    props.tableId ? readWidths(storage, props.tableId) : {},
  );
  const [measured, setMeasured] = useState<Record<string, number>>({});
  const [drag, setDrag] = useState<{
    key: string;
    x: number;
    width: number;
  } | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const menuTarget = useRef<string | null>(null);
  const [selection, setSelection] = useState<RowSelection>(NO_SELECTION);
  const [wideScope, setWideScope] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);
  const grouping = props.groups;
  const keyOf = props.rowKey;
  const lines = useMemo((): Line<Row>[] => {
    if (grouping === undefined)
      return rows.map((row) => {
        const rowKey = keyOf(row);
        return { kind: "row", key: rowKey, rowKey, row };
      });
    return grouping.heads.flatMap((group): Line<Row>[] => [
      { kind: "head", key: `group:${group.key}`, group },
      ...(group.open
        ? group.rows.map((row): Line<Row> => {
            const rowKey = keyOf(row);
            return { kind: "row", key: `${group.key}\u0000${rowKey}`, rowKey, row };
          })
        : []),
    ]);
  }, [rows, grouping, keyOf]);
  const lineRowKey = (at: number): string => {
    const line = lines[at];
    return line?.kind === "row" ? line.rowKey : "";
  };
  const lineRow = (at: number | null): Row | undefined => {
    const line = at === null ? undefined : lines[at];
    return line?.kind === "row" ? line.row : undefined;
  };
  const indexOfKey = (key: string | null | undefined): number | null => {
    if (key === undefined || key === null) return null;
    const at = lines.findIndex((line) => line.kind === "row" && line.rowKey === key);
    return at >= 0 ? at : null;
  };
  const [active, setActive] = useState<number | null>(() =>
    indexOfKey(props.selectedKey),
  );
  const [syncedKey, setSyncedKey] = useState(props.selectedKey);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState<number | undefined>(undefined);
  const scroller = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLTableElement | null>(null);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [rowHeight, setRowHeight] = useState(ROW_HEIGHT);
  const chooserButton = useRef<HTMLButtonElement | null>(null);
  const action: RowAction = props.rowAction ?? "select";
  const opens = action === "open";
  const interactive =
    opens ||
    Boolean(
      props.selectable || props.onOpen || props.onRowClick || props.rowActions,
    ) ||
    props.isSelected !== undefined ||
    props.selectedKey !== undefined;
  const navigate = props.onNavigate ?? navigateTo;

  const order = useMemo(() => rows.map(props.rowKey), [rows, props.rowKey]);
  const keyAt = (at: number): string => order[at] ?? "";
  // A first column that carries the row's link stays first and pinned when the table scrolls.
  const pinned = columns[0]?.primary ? columns[0].key : undefined;
  const named = props.shownColumns?.keys ?? null;
  const hidden = useMemo(
    () =>
      named === null
        ? localHidden
        : columns
            .filter((column) => column.key !== pinned && !named.includes(column.key))
            .map((column) => column.key),
    [named, localHidden, columns, pinned],
  );
  const keptOrder = named === null ? localOrder : named;
  const ordered = useMemo(() => {
    const at = applyColumnOrder(
      keptOrder,
      columns.map((column) => column.key),
      pinned,
    );
    return at.flatMap((key) => columns.filter((column) => column.key === key));
  }, [columns, keptOrder, pinned]);
  const shown = ordered.filter((column) => !hidden.includes(column.key));
  const widths = useMemo(() => widestValues(rows, columns), [rows, columns]);
  const kept = keepPresent(
    props.selectedKeys
      ? { keys: props.selectedKeys, anchor: selection.anchor }
      : selection,
    order,
  );
  const selectedKeys = new Set(kept.keys);
  const selectedRows = rows.filter((row, at) => selectedKeys.has(keyAt(at)));

  useEffect(() => {
    const height = scroller.current?.clientHeight;
    if (height) setViewport(height);
  }, [lines.length]);

  const windowStart = visibleWindow(
    lines.length,
    scrollTop,
    viewport,
    rowHeight,
  ).start;
  useEffect(() => {
    const first =
      scroller.current?.querySelector?.<HTMLElement>("tbody tr[data-row]");
    const height = first?.getBoundingClientRect().height;
    if (height && Math.abs(height - rowHeight) > 0.5) setRowHeight(height);
  }, [lines.length, windowStart, rowHeight]);

  // The cursor follows the page's selected row when that row changes, so the ring and
  // the selection are never on different rows.
  if (props.selectedKey !== syncedKey) {
    setSyncedKey(props.selectedKey);
    const at = indexOfKey(props.selectedKey);
    if (at !== null) setActive(at);
  }

  const { start, end } = visibleWindow(
    lines.length,
    scrollTop,
    viewport,
    rowHeight,
  );
  const virtual = lines.length > end - start;

  // A row pointed at from outside is brought into the window; one already in it stays put.
  const [syncedLit, setSyncedLit] = useState(props.litKey);
  if (props.litKey !== syncedLit) {
    setSyncedLit(props.litKey);
    const at = indexOfKey(props.litKey);
    if (at !== null && virtual && (at < start || at >= end)) {
      // The header is about a row tall; the measured viewport is state, set once the box has rendered.
      const next = scrollToRow(
        at,
        scrollTop,
        viewport ?? DEFAULT_VIEWPORT,
        rowHeight,
        rowHeight,
      );
      setScrollTop(next);
    }
  }
  // The page's selected row is in the window once it is loaded, on first mount and when it changes.
  const [shownKey, setShownKey] = useState<string | null>(null);
  const selectedAt = indexOfKey(props.selectedKey);
  if (
    props.selectedKey &&
    props.selectedKey !== shownKey &&
    selectedAt !== null
  ) {
    setShownKey(props.selectedKey);
    if (virtual && (selectedAt < start || selectedAt >= end)) {
      setScrollTop(
        scrollToRow(
          selectedAt,
          scrollTop,
          viewport ?? DEFAULT_VIEWPORT,
          rowHeight,
          rowHeight,
        ),
      );
    }
  }
  useEffect(() => {
    const box = scroller.current;
    if (box && box.scrollTop !== scrollTop) box.scrollTop = scrollTop;
  }, [scrollTop]);

  // The wider scope holds only while it is the filter it was chosen under and every held row is
  // still selected; any other change of selection goes back to explicit keys.
  const matchedCount = props.matching?.count;
  const wide =
    props.matching !== undefined &&
    wideScope === props.matching.scope &&
    matchedCount !== undefined &&
    rows.length > 0 &&
    kept.keys.length === rows.length;
  const onWide = props.matching?.onWide;
  useEffect(() => {
    onWide?.(wide);
  }, [onWide, wide]);

  const choose = (next: RowSelection) => {
    setWideScope(null);
    setSelection(next);
    const keys = new Set(next.keys);
    props.onSelectionChange?.(rows.filter((row, at) => keys.has(keyAt(at))));
  };

  const activate = (index: number) => {
    setActive(index);
    const row = lineRow(index);
    if (row !== undefined) props.onActiveChange?.(row);
    const box = scroller.current;
    if (box && virtual) {
      const header = box.querySelector("thead")?.clientHeight ?? 0;
      const next = scrollToRow(
        index,
        box.scrollTop,
        box.clientHeight,
        header,
        rowHeight,
      );
      if (next !== box.scrollTop) box.scrollTop = next;
    }
  };

  const openRow = (row: Row) => {
    if (props.href && (opens || !props.onOpen)) navigate(props.href(row));
    else props.onOpen?.(row);
  };

  // The shell drives the newest mounted list from the document, with nothing focused.
  const drive = useRef({
    step: (_direction: "next" | "previous") => {},
    open: () => {},
  });
  useEffect(() => {
    drive.current = {
      step: (direction) => {
        gridRef.current?.focus();
        const moved = moveActive(
          active,
          lines.length,
          direction === "next" ? "ArrowDown" : "ArrowUp",
        );
        if (moved !== null) activate(active === null ? 0 : moved);
      },
      open: () => {
        const row = lineRow(active);
        if (row && (props.href || props.onOpen)) openRow(row);
      },
    };
  });

  const clears = Boolean(props.preview || props.selectable);
  useEffect(() => {
    if (!interactive) return undefined;
    const off = registerList({
      step: (direction) => drive.current.step(direction),
      open: () => drive.current.open(),
    });
    const offKeys = registerShortcuts([
      { keys: ["↑", "↓"], label: "connectPage.keys.step", group: "page" },
      { keys: ["j", "k"], label: "connectPage.keys.step", group: "page" },
      { keys: ["Enter"], label: "connectPage.keys.open", group: "page" },
      ...(clears
        ? [
            {
              keys: ["Esc"],
              label: "connectPage.keys.close" as const,
              group: "page" as const,
            },
          ]
        : []),
    ]);
    return () => {
      off();
      offKeys();
    };
  }, [interactive, clears]);

  // The menu opens through a right-click event on the row, so one path serves the pointer, the
  // overflow button and the keyboard.
  const askMenu = (at: number) => {
    const key = lineRowKey(at);
    const row = Array.from(
      scroller.current?.querySelectorAll("[data-row]") ?? [],
    ).find((candidate) => candidate.getAttribute("data-row") === key);
    if (!row) return;
    const box = row.getBoundingClientRect();
    row.dispatchEvent(
      new globalThis.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: box.left + 8,
        clientY: box.bottom,
      }),
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.shiftKey &&
      event.key === "F10" &&
      props.rowActions &&
      active !== null
    ) {
      event.preventDefault();
      askMenu(active);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key === "a" &&
        props.selectable
      ) {
        event.preventDefault();
        choose(selectAll(order));
      }
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
    if (props.rowActions && active !== null && event.key === "ContextMenu") {
      event.preventDefault();
      askMenu(active);
      return;
    }
    const moved = moveActive(active, lines.length, event.key);
    if (moved !== null) {
      event.preventDefault();
      activate(moved);
      if (props.selectable && event.shiftKey && lineRowKey(moved) !== "") {
        choose(selectRow(kept, order, lineRowKey(moved), "range"));
      }
      return;
    }
    const line = active === null ? undefined : lines[active];
    if (line?.kind === "head" && grouping) {
      const toggled = expansionKey(event.key, line.group.open);
      if (toggled !== null) {
        event.preventDefault();
        grouping.onToggle(line.group.key, toggled);
      } else if (event.key === "Enter") {
        event.preventDefault();
        grouping.onToggle(line.group.key, !line.group.open);
      } else if ((event.key === " " || event.key === "x") && props.selectable) {
        event.preventDefault();
        grouping.onSelect(line.group.key);
      } else if (event.key === "Escape" && kept.keys.length > 0) {
        event.preventDefault();
        choose(NO_SELECTION);
      }
      return;
    }
    const row = lineRow(active);
    if (!row) return;
    const toggled = props.expand
      ? expansionKey(event.key, props.expand.isOpen(row))
      : null;
    if (toggled !== null) {
      event.preventDefault();
      props.expand?.onToggle(row, toggled);
      return;
    }
    const onLink = target !== null && /^(A|BUTTON)$/.test(target.tagName);
    if (event.key === "Enter" && !onLink && (props.href || props.onOpen)) {
      event.preventDefault();
      openRow(row);
    } else if (
      ((event.key === " " && !onLink) || event.key === "x") &&
      props.selectable
    ) {
      event.preventDefault();
      choose(selectRow(kept, order, lineRowKey(active as number), "toggle"));
    } else if (event.key === "Escape" && kept.keys.length > 0) {
      event.preventDefault();
      choose(NO_SELECTION);
    }
  };

  const toggleColumnKey = (key: string) => {
    const next = toggleColumn(
      hidden,
      columns.map((column) => column.key),
      key,
    );
    setHidden(next);
    if (props.tableId && named === null) writeHidden(storage, props.tableId, next);
    if (named !== null) {
      props.shownColumns?.onShown(
        ordered.map((column) => column.key).filter((entry) => !next.includes(entry)),
      );
    }
  };

  const keepOrder = (next: string[]) => {
    setKeptOrder(next);
    if (props.tableId && named === null) writeColumnOrder(storage, props.tableId, next);
    if (named !== null) {
      props.shownColumns?.onShown(
        applyColumnOrder(next, columns.map((column) => column.key), pinned).filter(
          (entry) => !hidden.includes(entry),
        ),
      );
    }
  };

  const onShown = props.shownColumns?.onShown;
  const shownKeys = shown.map((column) => column.key).join("\n");
  useEffect(() => {
    onShown?.(shownKeys === "" ? [] : shownKeys.split("\n"));
  }, [onShown, shownKeys]);

  const moveHead = (key: string, event: KeyboardEvent) => {
    if (!props.tableId || !event.altKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    // The arrow follows the page's direction, so it moves the column the way it points.
    const rtl = getComputedStyle(event.currentTarget as Element).direction === "rtl";
    const step = (event.key === "ArrowLeft") !== rtl ? -1 : 1;
    const names = ordered.map((column) => column.key);
    const visible = shown.map((column) => column.key);
    // Move among the columns on show, so a hidden column never takes the keystroke.
    const at = visible.indexOf(key);
    const neighbour = visible[at + step];
    if (neighbour === undefined || neighbour === pinned) return;
    keepOrder(moveColumnTo(names, key, neighbour, pinned));
  };

  const keepWidths = (next: Record<string, number>) => {
    setSizes(next);
    if (props.tableId) writeWidths(storage, props.tableId, next);
  };

  const widthOf = (key: string, head: Element | null): number =>
    sizes[key] ??
    Math.round(
      fromScreenPx(head?.getBoundingClientRect().width ?? MIN_COLUMN_WIDTH, rootFontPx()),
    );

  // A column with no width of its own reports the width its header is laid out at. The
  // header is read when the handle attaches, and the value is held in state so React writes
  // it onto the handle. A renderer with no DOM has no header to read, so the handle reports
  // the minimum.
  const measureHandle = (key: string, handle: HTMLElement | null) => {
    if (!handle || sizes[key] !== undefined) return;
    const head =
      typeof handle.closest === "function" ? handle.closest("th") : null;
    const width = clampWidth(
      Math.round(
      fromScreenPx(head?.getBoundingClientRect().width ?? MIN_COLUMN_WIDTH, rootFontPx()),
    ),
      MIN_COLUMN_WIDTH,
      MAX_COLUMN_WIDTH,
    );
    setMeasured((previous) =>
      previous[key] === width ? previous : { ...previous, [key]: width },
    );
  };

  const resizeHandle = (column: Column<Row>) => {
    const name = column.label ?? plainText(column.header) ?? column.key;
    return (
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={props.labels?.resizeColumn?.(name) ?? name}
        aria-valuemin={MIN_COLUMN_WIDTH}
        aria-valuemax={MAX_COLUMN_WIDTH}
        aria-valuenow={
          sizes[column.key] ?? measured[column.key] ?? MIN_COLUMN_WIDTH
        }
        ref={(handle: HTMLElement | null) => measureHandle(column.key, handle)}
        tabIndex={0}
        data-kit="col-resize"
        data-dragging={drag?.key === column.key || undefined}
        onPointerDown={(event: PointerEvent<HTMLElement>) => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          const head = event.currentTarget.closest("th");
          setDrag({
            key: column.key,
            x: event.clientX,
            width: widthOf(column.key, head),
          });
        }}
        onPointerMove={(event: PointerEvent<HTMLElement>) => {
          if (drag?.key !== column.key) return;
          const to = draggedWidth(
            drag.width,
            0,
            fromScreenPx(event.clientX - drag.x, rootFontPx()),
            MIN_COLUMN_WIDTH,
            MAX_COLUMN_WIDTH,
          );
          setSizes({ ...sizes, [column.key]: to });
        }}
        onPointerUp={(event: PointerEvent<HTMLElement>) => {
          if (drag?.key !== column.key) return;
          const to = draggedWidth(
            drag.width,
            0,
            fromScreenPx(event.clientX - drag.x, rootFontPx()),
            MIN_COLUMN_WIDTH,
            MAX_COLUMN_WIDTH,
          );
          setDrag(null);
          keepWidths({ ...sizes, [column.key]: to });
        }}
        onDoubleClick={() => {
          keepWidths(
            Object.fromEntries(
              Object.entries(sizes).filter(([key]) => key !== column.key),
            ),
          );
        }}
        onKeyDown={(event) => {
          const head = event.currentTarget.closest("th");
          const width = clampWidth(
            widthOf(column.key, head),
            MIN_COLUMN_WIDTH,
            MAX_COLUMN_WIDTH,
          );
          const to = dividerKey(
            event.key,
            width,
            COLUMN_KEY_STEP,
            MIN_COLUMN_WIDTH,
            MAX_COLUMN_WIDTH,
          );
          if (to === null) return;
          event.preventDefault();
          event.stopPropagation();
          keepWidths({ ...sizes, [column.key]: to });
        }}
      />
    );
  };

  const rowName = (row: Row, at: number): string => {
    if (props.rowName) return props.rowName(row);
    const column = shown.find((candidate) => candidate.primary) ?? shown[0];
    return (column ? plainText(column.cell(row)) : undefined) ?? lineRowKey(at);
  };

  const checkboxName = (row: Row, at: number): string => {
    const name = rowName(row, at);
    return props.labels?.selectRow?.(name) ?? name;
  };

  const renderHead = (group: RowGroup<Row>, at: number) => {
    const primary = shown.find((column) => column.primary) ?? shown[0];
    const id = `${props.tableId ?? "table"}-group-${group.key}`;
    return (
      <tr
        key={`group:${group.key}`}
        id={id}
        aria-expanded={group.open}
        aria-rowindex={at + 2}
        data-group-head={group.key}
        data-active={active === at || undefined}
        onClick={() => setActive(at)}
      >
        {props.selectable ? (
          <td data-box="">
            <input
              type="checkbox"
              tabIndex={-1}
              aria-label={grouping?.selectLabel(group.name) ?? group.name}
              checked={group.selected}
              onChange={() => {
                grouping?.onSelect(group.key);
                setActive(at);
              }}
            />
          </td>
        ) : null}
        {props.marker ? <td /> : null}
        {shown.map((column) => (
          <td
            key={column.key}
            data-numeric={column.numeric || undefined}
            data-pinned={column.key === pinned || undefined}
            data-sized={sizes[column.key] !== undefined || undefined}
          >
            {column === primary ? (
              <>
                <UnstyledButton
                  tabIndex={-1}
                  aria-expanded={group.open}
                  aria-label={grouping?.toggleLabel(group.name, group.open) ?? group.name}
                  onClick={() => {
                    setActive(at);
                    grouping?.onToggle(group.key, !group.open);
                  }}
                >
                  <span aria-hidden="true">{group.open ? "▾" : "▸"}</span> {group.label}
                </UnstyledButton>{" "}
                <span data-group-count="">{group.count}</span>
              </>
            ) : (
              group.totals?.[column.key]
            )}
          </td>
        ))}
        {more ? <td aria-hidden="true" /> : null}
      </tr>
    );
  };

  const renderLine = (line: Line<Row>, at: number) =>
    line.kind === "head" ? renderHead(line.group, at) : renderRow(line.row, at, line.key, line.rowKey);

  const renderRow = (row: Row, at: number, lineKey: string, key: string) => {
    const marked =
      props.selectable || props.isSelected || props.selectedKey !== undefined
        ? Boolean(
            (props.selectable && selectedKeys.has(key)) ||
            props.isSelected?.(row) ||
            (props.selectedKey !== undefined && props.selectedKey === key),
          )
        : undefined;
    const primary = shown.find((column) => column.primary) ?? shown[0];
    const open = props.expand?.isOpen(row) ?? false;
    const line = (
      <tr
        key={lineKey}
        aria-expanded={props.expand ? open : undefined}
        id={`${props.tableId ?? "table"}-row-${lineKey}`}
        aria-selected={marked}
        aria-rowindex={at + 2}
        data-row={key}
        {...props.rowProps?.(row)}
        data-active={active === at || undefined}
        data-lit={props.litKey === key || undefined}
        onClick={(event) => {
          const intent = rowIntent(event, onControl(event.target), action);
          if (intent === "ignore") return;
          setActive(at);
          if (intent === "browser") return;
          if (intent === "open") {
            props.onActiveChange?.(row);
            if (props.href) navigate(props.href(row));
            return;
          }
          if (props.selectable) choose(selectRow(kept, order, key, intent));
          if (intent === "single") props.onActiveChange?.(row);
          props.onRowClick?.(row, event);
        }}
        onDoubleClick={
          opens || !props.href
            ? undefined
            : (event) => {
                if (!onControl(event.target) && props.href)
                  navigate(props.href(row));
              }
        }
        onMouseEnter={
          props.onRowHover ? () => props.onRowHover?.(row) : undefined
        }
        onMouseLeave={
          props.onRowHover ? () => props.onRowHover?.(null) : undefined
        }
      >
        {props.selectable ? (
          <td data-box="">
            <input
              type="checkbox"
              data-row-box
              tabIndex={-1}
              aria-label={checkboxName(row, at)}
              checked={selectedKeys.has(key)}
              onChange={() => {
                choose(selectRow(kept, order, key, "toggle"));
                setActive(at);
              }}
            />
          </td>
        ) : null}
        {props.marker ? <td>{props.marker.cell(row)}</td> : null}
        {shown.map((column) => {
          const content = column.cell(row);
          const width = widths[column.key];
          return (
            <td
              key={column.key}
              data-numeric={column.numeric || undefined}
              data-clip={column.clip || undefined}
              data-primary={column === primary && props.href ? true : undefined}
              data-pinned={column.key === pinned || undefined}
              title={column.clip ? plainText(content) : undefined}
              data-sized={sizes[column.key] !== undefined || undefined}
              style={
                sizes[column.key] === undefined
                  ? column.numeric && width
                    ? { minWidth: `${width}ch` }
                    : undefined
                  : sizeStyle(sizes[column.key])
              }
              {...column.cellProps?.(row)}
            >
              {column === primary && props.href ? (
                <a
                  href={props.href(row)}
                  tabIndex={interactive ? -1 : undefined}
                  onClick={(event) => {
                    setActive(at);
                    const plain =
                      !event.shiftKey && !event.ctrlKey && !event.metaKey;
                    if (opens && plain && event.button === 0)
                      props.onActiveChange?.(row);
                    if (event.shiftKey && props.selectable) {
                      event.preventDefault();
                      choose(selectRow(kept, order, key, "range"));
                    }
                  }}
                >
                  {content}
                </a>
              ) : (
                content
              )}
            </td>
          );
        })}
        {props.labels?.rowMore && props.rowActions ? (
          <td data-more="">
            <button
              type="button"
              tabIndex={-1}
              aria-haspopup="menu"
              aria-label={props.labels.rowMore(rowName(row, at))}
              onClick={(event) => {
                event.stopPropagation();
                askMenu(at);
              }}
            >
              <span aria-hidden="true">⋯</span>
            </button>
          </td>
        ) : null}
      </tr>
    );
    if (!open || !props.expand) return line;
    return (
      <Fragment key={lineKey}>
        {line}
        <tr>
          <td
            colSpan={shown.length + (props.marker ? 1 : 0) + (props.selectable ? 1 : 0) + (props.labels?.rowMore && props.rowActions ? 1 : 0)}
          >
            {props.expand.render(row)}
          </td>
        </tr>
      </Fragment>
    );
  };

  const labels = props.labels;
  const activeRow = lineRow(active);
  const more = Boolean(props.rowActions && labels?.rowMore);
  const footColumn = shown.find((column) => column.primary) ?? shown[0];
  // The whole match is saved when the table holds only some of it: every page, read as the
  // selection of every match reads them, in the columns and order on show.
  const saveCsv = async () => {
    if (props.exportName === undefined) return;
    const name = props.exportName;
    const matched = props.matching?.count;
    const partial = props.matching !== undefined && matched !== undefined && matched > rows.length;
    let every: readonly Row[] = rows;
    if (partial && props.matching) {
      setCollecting(true);
      try {
        const all = await props.matching.collect();
        if (all === null) return;
        every = all;
      } finally {
        setCollecting(false);
      }
    }
    saveText(name, "text/csv", tableCsv(ordered, every, hidden));
  };
  const leading = (props.marker ? 1 : 0) + (props.selectable ? 1 : 0);
  const emptyRow = (empty: NonNullable<typeof props.empty>) => {
    const copy = empty.filtered ?? empty;
    return (
      <tr role="status" data-empty="">
        <td colSpan={shown.length + leading + (more ? 1 : 0)}>
          <strong>{copy.title}</strong>
          {copy.detail ? <p>{copy.detail}</p> : null}
          {empty.filtered ? (
            <Button data-clear-filters="" onClick={empty.filtered.onClear}>
              {empty.filtered.clearLabel}
            </Button>
          ) : (
            empty.action
          )}
        </td>
      </tr>
    );
  };
  const spacer = (height: number, where: string) =>
    height > 0 ? (
      <tr aria-hidden="true" data-spacer={where} style={{ height }}>
        <td colSpan={shown.length + leading + (more ? 1 : 0)} />
      </tr>
    ) : null;

  const menuRows = (() => {
    if (menuKey === null) return [];
    const chosen = new Set(menuTargets(kept.keys, order, menuKey));
    return rows.filter((row, at) => chosen.has(keyAt(at)));
  })();
  const menuRow = menuRows.length === 1 ? menuRows[0] : undefined;
  const menuHref = menuRow !== undefined ? props.href?.(menuRow) : undefined;
  const menuItems: MenuItem[] = [
    ...(menuHref !== undefined && labels?.rowOpen
      ? [
          {
            id: "open",
            label: labels.rowOpen,
            onSelect: () => navigate(menuHref),
          },
        ]
      : []),
    ...(menuHref !== undefined && labels?.rowCopyLink
      ? [
          {
            id: "copyLink",
            label: labels.rowCopyLink,
            onSelect: () =>
              void globalThis.navigator?.clipboard?.writeText(
                new URL(menuHref, globalThis.location.href).href,
              ),
          },
        ]
      : []),
    ...(menuRow !== undefined ? (props.rowActions?.(menuRow) ?? []) : []),
    ...(props.bulkActions ?? [])
      .filter((action) => !action.when || action.when(menuRows))
      .map((action): MenuItem => {
        if (!action.href) {
          return {
            id: action.key,
            label: bulkLabel(action, menuRows.length),
            ...(action.disabledReason
              ? { disabled: true, hint: action.disabledReason }
              : {}),
            onSelect: () => void action.run?.(menuRows),
          };
        }
        const link = resolveLink(action, menuRows);
        return {
          id: action.key,
          label: link.label,
          onSelect: () => undefined,
          disabled: link.href === null,
          ...(link.href === null ? {} : { href: link.href }),
          ...(link.hint === undefined ? {} : { hint: link.hint }),
        };
      }),
  ];

  // A right-click lands on the row under it, or on the focused row when the keyboard asked for
  // the menu, and moves the focus there; anywhere else the browser's own menu is left alone.
  const onContextMenuCapture = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const onRow =
      target?.closest?.("[data-row]")?.getAttribute("data-row") ?? null;
    const onTable = target?.getAttribute?.("role") === "grid";
    // A link keeps the browser's own menu, with its open and copy items.
    const onLink = Boolean(target?.closest?.("a[href]"));
    const key = onLink
      ? null
      : (onRow ?? (onTable && active !== null ? lineRowKey(active) : null));
    menuTarget.current = key;
    setMenuKey(key);
    const at = indexOfKey(key);
    if (at !== null && at !== active) {
      setActive(at);
      const row = lineRow(at);
      if (row !== undefined) props.onActiveChange?.(row);
    }
  };

  const secondaryActions = (props.bulkActions ?? []).filter(
    (action) =>
      action.secondary && !action.href && (!action.when || action.when(selectedRows)),
  );
  const bulkBusy = collecting || (props.bulkActions ?? []).some((action) => action.busy);
  const barCount =
    wide && matchedCount !== undefined && labels?.allMatchingSelected
      ? labels.allMatchingSelected(matchedCount)
      : labels
        ? offerMatching(kept.keys.length, rows.length, matchedCount) &&
          matchedCount !== undefined &&
          labels.selectedOfMatching
          ? labels.selectedOfMatching(kept.keys.length, matchedCount)
          : labels.selected(kept.keys.length)
        : '';
  const runBulk = async (action: BulkAction<Row>) => {
    if (bulkBusy) return;
    if (!wide || !props.matching) {
      void action.run?.(selectedRows);
      return;
    }
    setCollecting(true);
    try {
      const every = await props.matching.collect();
      if (every) await action.run?.(every);
    } finally {
      setCollecting(false);
    }
  };
  const bulkRunning = (props.bulkActions ?? []).find(
    (action) => action.busy,
  )?.running;

  const frame = (
    <div
      className={props.className}
      data-kit="table-frame"
      data-dense={props.dense || undefined}
      onContextMenuCapture={props.rowActions ? onContextMenuCapture : undefined}
    >
      {(labels && (props.bar !== 'selection' || kept.keys.length > 0)) || props.header ? (
        <TableHead header={props.header}>
          {labels && (props.bar !== 'selection' || kept.keys.length > 0) ? (
            <div data-kit="table-bar">
              {props.filter ? <ListFilter {...props.filter} /> : null}
              {props.toolbar}
              {kept.keys.length > 0 ? (
                <div
                  data-kit="table-bulk"
                  role="toolbar"
                  aria-label={barCount}
                >
                  <strong>{barCount}</strong>
                  {!wide &&
                  props.selectable &&
                  matchedCount !== undefined &&
                  labels.selectMatching &&
                  offerMatching(kept.keys.length, rows.length, matchedCount) ? (
                    <Button size="sm" onClick={() => setWideScope(props.matching?.scope ?? null)}>
                      {labels.selectMatching(matchedCount)}
                    </Button>
                  ) : null}
                  {(props.bulkActions ?? [])
                    .filter((action) => !action.when || action.when(selectedRows))
                    .filter((action) => !action.secondary)
                    .map((action) => {
                      if (!action.href) {
                        return (
                          <Button
                            key={action.key}
                            size="sm"
                            busy={action.busy === true}
                            disabled={bulkBusy ? action.busy !== true : false}
                            disabledReason={action.disabledReason}
                            onClick={() => void runBulk(action)}
                          >
                            {wide && matchedCount !== undefined && labels.actionOnMatching
                              ? labels.actionOnMatching(action.label, matchedCount)
                              : bulkLabel(action, selectedRows.length)}
                          </Button>
                        );
                      }
                      const link = resolveLink(action, selectedRows);
                      return (
                        <ActionLink
                          key={action.key}
                          size="sm"
                          href={link.href}
                          {...(link.hint === undefined ? {} : { hint: link.hint })}
                        >
                          {link.label}
                        </ActionLink>
                      );
                    })}
                  {secondaryActions.length > 0 ? (
                    <Menu
                      label={labels.more ?? ""}
                      size="sm"
                      trigger={labels.more ?? ""}
                      items={secondaryActions.map((action) => ({
                        id: action.key,
                        label: action.label,
                        disabled: bulkBusy || Boolean(action.disabledReason),
                        ...(action.disabledReason ? { hint: action.disabledReason } : {}),
                        onSelect: () => void runBulk(action),
                      }))}
                    />
                  ) : null}
                  {bulkRunning ? (
                    <>
                      <span role="status">{bulkRunning.status}</span>
                      <progress value={bulkRunning.done} max={bulkRunning.total} />
                      <Button size="sm" onClick={bulkRunning.cancel.run}>
                        {bulkRunning.cancel.label}
                      </Button>
                    </>
                  ) : null}
                  <Button size="sm" onClick={() => choose(NO_SELECTION)}>
                    {labels.clearSelection}
                  </Button>
                </div>
              ) : props.filter || props.bar === 'selection' ? null : (
                <span data-kit="table-count" role="status">
                  {props.header?.count ?? labels.count(rows.length)}
                </span>
              )}
              {props.tableId && props.bar !== 'selection' ? (
                <span
                  data-kit="table-chooser"
                  onKeyDown={(event) => {
                    if (event.key !== "Escape" || !chooserOpen) return;
                    event.stopPropagation();
                    event.preventDefault();
                    setChooserOpen(false);
                    chooserButton.current?.focus();
                  }}
                >
                  <Button
                    size="sm"
                    ref={chooserButton}
                    aria-expanded={chooserOpen}
                    onClick={() => setChooserOpen(!chooserOpen)}
                  >
                    {labels.columns}
                  </Button>
                  {chooserOpen ? (
                    <ul role="group" aria-label={labels.columns}>
                      {ordered.map((column) => (
                        <li key={column.key}>
                          <label>
                            <input
                              type="checkbox"
                              checked={!hidden.includes(column.key)}
                              onChange={() => toggleColumnKey(column.key)}
                            />
                            {column.label ?? column.header}
                          </label>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </span>
              ) : null}
              {props.exportName !== undefined && labels?.saveCsv ? (
                <Button size="sm" disabled={collecting} onClick={() => void saveCsv()}>
                  {labels.saveCsv}
                </Button>
              ) : null}
            </div>
          ) : null}
        </TableHead>
      ) : null}
      <div
        data-kit="table-scroll"
        ref={scroller}
        data-virtual={virtual || undefined}
        tabIndex={virtual && !interactive ? 0 : undefined}
        onScroll={
          virtual
            ? (event) => setScrollTop(event.currentTarget.scrollTop)
            : undefined
        }
      >
        <table
          ref={gridRef}
          className={props.tableClassName}
          data-kit="table"
          id={props.tableId}
          aria-label={props.label}
          aria-rowcount={lines.length + 1}
          role={interactive ? "grid" : undefined}
          tabIndex={interactive ? 0 : undefined}
          aria-multiselectable={
            interactive && props.selectable ? true : undefined
          }
          aria-activedescendant={
            interactive && active !== null && lines[active] !== undefined
              ? lines[active]?.kind === "head"
                ? `${props.tableId ?? "table"}-group-${(lines[active] as { group: RowGroup<Row> }).group.key}`
                : `${props.tableId ?? "table"}-row-${lines[active]?.key}`
              : undefined
          }
          data-open={opens || undefined}
          onKeyDown={interactive ? onKeyDown : undefined}
        >
          <thead>
            <tr>
              {props.selectable ? (
                <th scope="col" data-box="">
                  <input
                    type="checkbox"
                    tabIndex={-1}
                    aria-label={labels?.selectAll ?? props.label}
                    checked={
                      rows.length > 0 && kept.keys.length === rows.length
                    }
                    onChange={() =>
                      choose(
                        kept.keys.length === rows.length
                          ? NO_SELECTION
                          : selectAll(order),
                      )
                    }
                  />
                </th>
              ) : null}
              {props.marker ? (
                <th scope="col">
                  {headerText(props.marker.header, props.marker.label)}
                </th>
              ) : null}
              {shown.map((column) => {
                const sorted =
                  props.sort?.key === column.key ? props.sort.direction : null;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    className={column.headerClass}
                    data-numeric={column.numeric || undefined}
                    data-clip={column.clip || undefined}
                    data-sized={sizes[column.key] !== undefined || undefined}
                    data-pinned={column.key === pinned || undefined}
                    data-dragging={dragged === column.key || undefined}
                    draggable={
                      props.tableId && column.key !== pinned ? true : undefined
                    }
                    onKeyDown={(event) => moveHead(column.key, event)}
                    onDragStart={() => setDragged(column.key)}
                    onDragEnd={() => setDragged(null)}
                    onDragOver={(event) => {
                      if (dragged !== null) event.preventDefault();
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragged !== null && dragged !== column.key) {
                        keepOrder(
                          moveColumnTo(
                            ordered.map((entry) => entry.key),
                            dragged,
                            column.key,
                            pinned,
                          ),
                        );
                      }
                      setDragged(null);
                    }}
                    style={sizeStyle(sizes[column.key])}
                    title={column.clip ? plainText(column.header) : undefined}
                    aria-sort={
                      sorted === null
                        ? undefined
                        : sorted === "asc"
                          ? "ascending"
                          : "descending"
                    }
                  >
                    {column.sortable && props.onSort ? (
                      <UnstyledButton
                        data-kit="sort"
                        onClick={() => props.onSort?.(column.key)}
                      >
                        {headerText(column.header, column.label)}
                        <span aria-hidden="true">
                          {sorted === "asc"
                            ? "▲"
                            : sorted === "desc"
                              ? "▼"
                              : "↕"}
                        </span>
                      </UnstyledButton>
                    ) : (
                      headerText(column.header, column.label)
                    )}
                    {props.tableId ? resizeHandle(column) : null}
                  </th>
                );
              })}
              {more ? <th scope="col" data-more="" aria-hidden="true" /> : null}
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && props.empty ? emptyRow(props.empty) : null}
            {spacer(start * rowHeight, "start")}
            {lines
              .slice(start, end)
              .map((line, at) => renderLine(line, start + at))}
            {spacer((lines.length - end) * rowHeight, "end")}
          </tbody>
          {props.foot === undefined && props.totals === undefined ? null : (
            <tfoot>
              <tr>
                {props.totals === undefined ? (
                  <td
                    data-kit="table-foot"
                    colSpan={
                      shown.length +
                      (props.selectable ? 1 : 0) +
                      (props.marker ? 1 : 0) +
                      (more ? 1 : 0)
                    }
                  >
                    {props.foot}
                  </td>
                ) : (
                  <>
                    {leading > 0 ? <td colSpan={leading} /> : null}
                    {shown.map((column) =>
                      column === footColumn ? (
                        <td
                          key={column.key}
                          data-kit="table-foot"
                          data-numeric={column.numeric || undefined}
                        >
                          {props.foot}
                        </td>
                      ) : (
                        <td
                          key={column.key}
                          data-kit="table-total"
                          data-numeric={column.numeric || undefined}
                        >
                          {props.totals?.[column.key]}
                        </td>
                      ),
                    )}
                    {more ? <td aria-hidden="true" /> : null}
                  </>
                )}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
  const framed = props.rowActions ? (
    <ContextMenu
      bare
      label={labels?.rowMenu ?? props.label}
      items={menuItems}
      when={() => menuTarget.current !== null}
    >
      {frame}
    </ContextMenu>
  ) : (
    frame
  );
  if (!props.preview) return framed;
  return (
    <div data-kit="table-split">
      {framed}
      <aside data-kit="table-preview" aria-label={props.preview.label}>
        {props.preview.render(activeRow ?? null)}
      </aside>
    </div>
  );
}
