// The actions a table offers its selection, as the palette lists them and as keys reach them.
// One list serves the bar, the palette and the keys, so the three cannot disagree on what a
// selection can do.

import type { ParseKeys } from 'i18next';

import type { PageAction } from './paletteActions';
import type { Shortcut } from './shortcuts';
import type { BulkAction } from './ui/DataTable';

/** The key that runs each bulk action, by the action's key, and what the keys sheet calls it. */
const SELECTION_KEYS: Readonly<Record<string, { key: string; label: ParseKeys }>> = {
  compare: { key: 'c', label: 'connectPage.keys.selectionCompare' },
  hideFromHeatmap: { key: 'h', label: 'connectPage.keys.selectionHide' },
  showOnHeatmap: { key: 'H', label: 'connectPage.keys.selectionShow' },
  label: { key: 'l', label: 'connectPage.keys.selectionLabel' },
  fetchAgain: { key: 'r', label: 'connectPage.keys.selectionFetchAgain' },
  'export-gpx': { key: 'x', label: 'connectPage.keys.selectionGpx' },
  'export-fit': { key: 'X', label: 'connectPage.keys.selectionFit' },
};

/** Whether `action` can run on `count` rows now. */
function offered<Row>(action: BulkAction<Row>, rows: readonly Row[]): boolean {
  if (rows.length === 0 || action.disabledReason || action.busy) return false;
  if (action.when && !action.when(rows)) return false;
  if (action.min !== undefined && rows.length < action.min) return false;
  return action.run !== undefined || action.href !== undefined;
}

/** Every row of the whole match, or null when it could not be read. */
export type Gather<Row> = () => Promise<readonly Row[] | null>;

/**
 * Run `action` on `rows`: a link opens its address, any other action runs. With `gather`, the
 * selection is every match and not the rows listed, so the rows are read first and a read that
 * fails runs nothing.
 */
function perform<Row>(
  action: BulkAction<Row>,
  rows: readonly Row[],
  open: (href: string) => void,
  gather?: Gather<Row>
) {
  if (gather) {
    void gather().then((every) => {
      if (every) perform(action, every, open);
    });
    return;
  }
  if (action.run) {
    void action.run(rows);
    return;
  }
  const used = action.max === undefined ? rows : rows.slice(0, action.max);
  const href = action.href?.(used) ?? null;
  if (href) open(href);
}

/** The actions the selection can take now, each with its key when it has one. */
export function selectionEntries<Row>(
  actions: readonly BulkAction<Row>[],
  rows: readonly Row[],
  open: (href: string) => void,
  gather?: Gather<Row>
): {
  id: string;
  label: string;
  key: string | undefined;
  sheet: ParseKeys | undefined;
  run: () => void;
}[] {
  return actions
    .filter((action) => offered(action, rows))
    .map((action) => ({
      id: `selection-${action.key}`,
      label: action.label,
      key: SELECTION_KEYS[action.key]?.key,
      sheet: SELECTION_KEYS[action.key]?.label,
      run: () => perform(action, rows, open, gather),
    }));
}

/** The palette's entries for a selection: none while nothing is selected. */
export function selectionPaletteActions(
  entries: ReturnType<typeof selectionEntries>,
  count: number,
  entryLabel: (action: string, count: number) => string
): PageAction[] {
  return count === 0
    ? []
    : entries.map((entry) => ({
        id: entry.id,
        label: entryLabel(entry.label, count),
        run: entry.run,
      }));
}

/** The keys sheet's lines for a selection's actions. */
export function selectionShortcuts(entries: ReturnType<typeof selectionEntries>): Shortcut[] {
  return entries.flatMap((entry) =>
    entry.key && entry.sheet
      ? [{ keys: [entry.key], label: entry.sheet, group: 'selection' as const }]
      : []
  );
}

/** The action a key press runs, or null: nothing in a field, with a modifier, or with single keys off. */
export function selectionKeyAction(
  entries: ReturnType<typeof selectionEntries>,
  press: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; inField: boolean },
  singleKeys: boolean
): (() => void) | null {
  if (!singleKeys || press.inField || press.ctrlKey || press.metaKey || press.altKey) return null;
  return entries.find((entry) => entry.key === press.key)?.run ?? null;
}
