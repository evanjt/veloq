// The data table's decisions, pure so a test drives them without a browser:
// which row is active after a key, how a click changes the selection, which
// rows are mounted, and which columns a browser keeps hidden.

import { webTokens } from './webTokens.generated';

/** Rows are mounted in a window once a table holds more than this many. */
export const VIRTUALISE_PAST = 200;

const denseRow = webTokens.size.find((item) => item.name === 'row-dense');
if (!denseRow) throw new Error('web size row-dense is not in the token file');

/**
 * The row height assumed until a rendered row has been measured: the token the
 * stylesheet reads as `--web-size-row-dense`. A table with taller rows measures its own.
 */
export const ROW_HEIGHT = Number.parseFloat(denseRow.value);

/** The rows mounted above and below the visible ones, so a fast scroll shows no gap. */
const OVERSCAN = 8;

/** The viewport height assumed before the scroll box has been measured. */
export const DEFAULT_VIEWPORT = 640;

export type ClickMode = 'single' | 'range' | 'toggle';

export type RowSelection = { keys: readonly string[]; anchor: string | null };

export const NO_SELECTION: RowSelection = { keys: [], anchor: null };

/** The mode a click's modifier keys ask for. */
export function clickMode(event: {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): ClickMode {
  if (event.shiftKey) return 'range';
  if (event.ctrlKey || event.metaKey) return 'toggle';
  return 'single';
}

/**
 * The selection after a click on `key`. A plain click selects only that row, a
 * shift-click selects the range from the anchor in table order, a ctrl-click
 * adds or removes the row. A range with no anchor in view is the row alone.
 */
export function selectRow(
  current: RowSelection,
  order: readonly string[],
  key: string,
  mode: ClickMode
): RowSelection {
  if (mode === 'single') return { keys: [key], anchor: key };
  if (mode === 'range') {
    const from = current.anchor === null ? -1 : order.indexOf(current.anchor);
    const to = order.indexOf(key);
    if (from < 0 || to < 0) return { keys: [key], anchor: key };
    const span = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { keys: span, anchor: current.anchor };
  }
  const held = current.keys.includes(key)
    ? current.keys.filter((held) => held !== key)
    : [...current.keys, key];
  return { keys: held, anchor: key };
}

export type RowAction = 'open' | 'preview' | 'select';

export type RowIntent = 'open' | 'browser' | 'range' | 'single' | 'toggle' | 'ignore';

/**
 * What a click on a row asks for. A click on a control inside the row is left to the
 * control. In an `open` table a plain click opens the row, a shift-click selects a range,
 * and a ctrl, cmd or middle click is the browser's own (a new tab). In a `select` table the
 * modifiers choose how the selection changes. A `preview` table selects like a `select` one,
 * so a plain click pins the row in the preview pane, and leaves a middle click to the browser;
 * opening is Enter, a double-click or the name link.
 */
export function rowIntent(
  event: { button: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  onControl: boolean,
  action: RowAction
): RowIntent {
  if (onControl) return 'ignore';
  if (action === 'select') return clickMode(event);
  if (action === 'preview') return event.button !== 0 ? 'browser' : clickMode(event);
  if (event.shiftKey) return 'range';
  if (event.ctrlKey || event.metaKey || event.button !== 0) return 'browser';
  return 'open';
}

/** The selection with every row of the table in it. */
export function selectAll(order: readonly string[]): RowSelection {
  return { keys: [...order], anchor: order[0] ?? null };
}

/**
 * Whether the bar offers every row the filter matches, as a table that loads in pages holds only
 * some of them. It does when each held row is selected and the match count is known to be larger.
 */
export function offerMatching(
  selected: number,
  held: number,
  matched: number | undefined
): boolean {
  return matched !== undefined && held > 0 && selected === held && matched > held;
}

/** The selection narrowed to rows still in the table, as a filter or a sort can drop some. */
export function keepPresent(current: RowSelection, order: readonly string[]): RowSelection {
  const present = new Set(order);
  const keys = current.keys.filter((key) => present.has(key));
  if (keys.length === current.keys.length) return current;
  return {
    keys,
    anchor: current.anchor !== null && present.has(current.anchor) ? current.anchor : null,
  };
}

/**
 * The active row's index after a key, or null when the key moves nothing.
 * j and the down arrow step forward, k and the up arrow back, Home and End go
 * to the ends; the index stays inside the rows, and with none active the first
 * move lands on the first row.
 */
export function moveActive(active: number | null, count: number, key: string): number | null {
  if (count === 0) return null;
  const last = count - 1;
  const at = active === null ? -1 : Math.min(Math.max(active, 0), last);
  switch (key) {
    case 'j':
    case 'ArrowDown':
      return Math.min(at + 1, last);
    case 'k':
    case 'ArrowUp':
      return Math.max(at - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

/**
 * What a key does to a row's expansion: true opens it, false closes it, null leaves it. Right on
 * an open row and Left on a closed one do nothing.
 */
export function expansionKey(key: string, open: boolean): boolean | null {
  if (key === 'ArrowRight' && !open) return true;
  if (key === 'ArrowLeft' && open) return false;
  return null;
}

export type Window = { start: number; end: number };

/**
 * The rows to mount: all of them up to `VIRTUALISE_PAST`, else the rows the
 * scroll box shows plus the overscan, as the half-open range [start, end).
 */
export function visibleWindow(
  count: number,
  scrollTop: number,
  viewport: number = DEFAULT_VIEWPORT,
  rowHeight: number = ROW_HEIGHT
): Window {
  if (count <= VIRTUALISE_PAST) return { start: 0, end: count };
  const first = Math.floor(Math.max(scrollTop, 0) / rowHeight);
  const shown = Math.ceil(viewport / rowHeight);
  return {
    start: Math.max(first - OVERSCAN, 0),
    end: Math.min(first + shown + OVERSCAN, count),
  };
}

/** The scrollTop that brings row `index` fully into a box of `viewport` pixels. */
export function scrollToRow(
  index: number,
  scrollTop: number,
  viewport: number,
  headerHeight: number,
  rowHeight: number = ROW_HEIGHT
): number {
  const top = index * rowHeight;
  const bottom = top + rowHeight + headerHeight;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewport) return bottom - viewport;
  return scrollTop;
}

export interface TableStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

const storageKey = (table: string) => `veloq-connect-columns:${table}`;

/**
 * The hidden columns the browser kept for one table, or null when it has kept none. A
 * table with no kept choice falls back to the columns its page hides by default, and an
 * empty kept choice shows every column.
 */
export function storedHidden(storage: TableStorage | null, table: string): string[] | null {
  if (!storage) return null;
  try {
    const stored = storage.getItem(storageKey(table));
    if (stored === null) return null;
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((key): key is string => typeof key === 'string')
      : null;
  } catch {
    return null;
  }
}

/** Keeps the hidden column keys of one table; a full or refused store is not an error. */
export function writeHidden(
  storage: TableStorage | null,
  table: string,
  hidden: readonly string[]
) {
  try {
    storage?.setItem(storageKey(table), JSON.stringify(hidden));
  } catch {
    // The choice then lasts only this visit.
  }
}

/** Hides or shows one column, and never hides the last one shown. */
export function toggleColumn(
  hidden: readonly string[],
  all: readonly string[],
  key: string
): string[] {
  if (hidden.includes(key)) return hidden.filter((entry) => entry !== key);
  const shown = all.filter((entry) => !hidden.includes(entry));
  return shown.length <= 1 ? [...hidden] : [...hidden, key];
}

/** The narrowest a column can be dragged to, in pixels. */
export const MIN_COLUMN_WIDTH = 48;

/** The widest a column can be dragged to, in pixels. */
export const MAX_COLUMN_WIDTH = 800;

/** How far an arrow key on a column's resize handle moves it, in pixels. */
export const COLUMN_KEY_STEP = 16;

const widthsKey = (table: string) => `veloq-connect-column-widths:${table}`;

const clampColumn = (width: number) =>
  Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));

/** The widths this browser kept for one table's columns, by column key; empty when none is valid. */
export function readWidths(storage: TableStorage | null, table: string): Record<string, number> {
  if (!storage) return {};
  try {
    const stored = storage.getItem(widthsKey(table));
    if (stored === null) return {};
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const widths: Record<string, number> = {};
    for (const [column, width] of Object.entries(parsed)) {
      if (typeof width === 'number' && Number.isFinite(width)) widths[column] = clampColumn(width);
    }
    return widths;
  } catch {
    return {};
  }
}

/** Keeps the column widths of one table; a full or refused store is not an error. */
export function writeWidths(
  storage: TableStorage | null,
  table: string,
  widths: Readonly<Record<string, number>>
) {
  try {
    const clamped: Record<string, number> = {};
    for (const [column, width] of Object.entries(widths)) clamped[column] = clampColumn(width);
    storage?.setItem(widthsKey(table), JSON.stringify(clamped));
  } catch {
    // The widths then last only this visit.
  }
}

/**
 * The keys a right-click on row `key` acts on: the whole selection, in table order, when the row
 * is in it, and the row alone otherwise.
 */
export function menuTargets(
  selected: readonly string[],
  order: readonly string[],
  key: string
): string[] {
  if (!selected.includes(key)) return [key];
  const chosen = new Set(selected);
  return order.filter((entry) => chosen.has(entry));
}

const orderStorageKey = (table: string) => `veloq-connect-column-order:${table}`;

/** The column keys this browser put in order in one table; null when nothing valid is kept. */
export function readColumnOrder(storage: TableStorage | null, table: string): string[] | null {
  if (!storage) return null;
  try {
    const stored = storage.getItem(orderStorageKey(table));
    if (stored === null) return null;
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((key): key is string => typeof key === 'string')
      : null;
  } catch {
    return null;
  }
}

/** Keeps the column order of one table; a full or refused store is not an error. */
export function writeColumnOrder(
  storage: TableStorage | null,
  table: string,
  order: readonly string[]
) {
  try {
    storage?.setItem(orderStorageKey(table), JSON.stringify(order));
  } catch {
    // The order then lasts only this visit.
  }
}

/**
 * The columns in the order a table shows them: the kept order with columns this build no longer
 * has dropped, then every column the kept order does not name in its natural place, and the
 * pinned column first whatever was kept.
 */
export function applyColumnOrder(
  kept: readonly string[] | null,
  all: readonly string[],
  pinned?: string
): string[] {
  const known = new Set(all);
  const order: string[] = [];
  for (const key of [...(kept ?? []), ...all]) {
    if (known.has(key) && !order.includes(key)) order.push(key);
  }
  if (pinned === undefined || !known.has(pinned)) return order;
  return [pinned, ...order.filter((key) => key !== pinned)];
}

/** The order with `key` moved to where `target` sits; the pinned column never moves. */
export function moveColumnTo(
  order: readonly string[],
  key: string,
  target: string,
  pinned?: string
): string[] {
  const from = order.indexOf(key);
  const to = order.indexOf(target);
  if (from < 0 || to < 0 || key === pinned || target === pinned) return [...order];
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, key);
  return next;
}
