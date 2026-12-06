/**
 * What a tap on a list row does on a card over a map: the first tap shows the row's subject on
 * the map and marks the row, a tap on the marked row opens its card. A card outside a sheet has no
 * map to show it on, so its rows always open.
 */
import { useCallback } from 'react';
import { useMapSheetCard } from './MapSheetHost';
import { focusOnMap, hostSelection, useHostSelection, type MapSelection } from './mapSelection';

/** The subject a row stands for. */
interface RowSubject {
  kind: MapSelection['kind'];
  id: string;
  /** The part of the subject the row stands for, when it is one of several in the same subject. */
  range?: MapSelection['range'];
}

type RowPressAction = 'focus' | 'open';

/** Whether the held selection is this row's subject. */
export function rowIsMarked(selection: MapSelection | null, row: RowSubject): boolean {
  if (selection === null || selection.kind !== row.kind || selection.id !== row.id) return false;
  return (
    row.range === undefined ||
    (selection.range?.start === row.range.start && selection.range.end === row.range.end)
  );
}

/**
 * The key of the first row the held selection marks, which is the row a card scrolls to. Null when
 * nothing is held or no row is marked. A selection with no range marks the first row of its subject.
 */
export function rowScrollTarget(
  selection: MapSelection | null,
  rows: readonly { key: string; subject: RowSubject }[]
): string | null {
  if (selection === null) return null;
  const marked = rows.find((row) => rowIsMarked(selection, row.subject));
  if (marked) return marked.key;
  // A pick with no range, as a tap on the map makes, stands for the subject's first row.
  if (selection.range !== undefined) return null;
  return (
    rows.find((row) => row.subject.kind === selection.kind && row.subject.id === selection.id)
      ?.key ?? null
  );
}

/** A row that is not marked shows its subject on the map, the marked row opens it. */
export function rowPressAction(selection: MapSelection | null, row: RowSubject): RowPressAction {
  return rowIsMarked(selection, row) ? 'open' : 'focus';
}

/** The press handler for rows on the card the caller sits in: `open` is what a tap on the marked row does. */
export function useRowPress(): {
  selection: MapSelection | null;
  press: (selection: MapSelection, open: () => void) => void;
} {
  const card = useMapSheetCard();
  const selection = useHostSelection(card?.hostKey ?? '', card?.index ?? 0);
  // Rows are memoised without their handlers, so a press reads the selection as it is then.
  const press = useCallback(
    (next: MapSelection, open: () => void) => {
      if (!card || rowPressAction(hostSelection(card.hostKey, card.index), next) === 'open') {
        open();
        return;
      }
      focusOnMap(card.hostKey, card.index, next);
    },
    [card]
  );
  return { selection, press };
}
