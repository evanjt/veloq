/**
 * The subject a detail card has asked the map to show, held until another is chosen or it is
 * cleared, and the one action that shows it: write the selection, ask the map to fit it again and
 * lower the sheet to Peek so the map has room to show it.
 *
 * The selection is part of the state of the card that made it, in its host's entry
 * (`mapSheetHost`), so a card popped back to has the selection it left. The map reads it, and
 * the focus sequence beside it, as it reads the rest of that state. The sequence moves on every
 * `focusOnMap`, so the same row picked twice fits the camera twice, which a selection that
 * compares equal could not ask for. A pick made where the sheet has to stay put is `selectOnMap`:
 * the selection alone, with no refit and the sheet where it is. That covers a tap on the map
 * itself, where the list must stay in view, and a pick on a plot, where a scrub crosses several
 * attempts in a row and each one is a selection, not a request to show the map.
 */
import { patchCard, useHostCardField, useMapSheetHosts, type MapSheetKind } from './mapSheetHost';
import { MAP_SHEET_PEEK_STOP, requestSheetStop } from './mapSheetStop';

/** A range of the selected subject's points, ends included. */
interface MapSelectionRange {
  start: number;
  end: number;
}

/** What a card asks the map to show: a subject by kind and id, and the range of it when it is part of one. */
export interface MapSelection {
  kind: MapSheetKind | 'effort' | 'interval' | 'version';
  id: string;
  range?: MapSelectionRange;
  /** The lap of the activity the selection marks, when an activity passes the section more than once. */
  lapId?: string;
}

const SELECTION = 'selection';
const FOCUS_SEQ = 'focusSeq';

type Hosts = ReturnType<typeof useMapSheetHosts.getState>['hosts'];

function sameSelection(a: MapSelection | null, b: MapSelection | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.kind === b.kind &&
    a.id === b.id &&
    a.lapId === b.lapId &&
    a.range?.start === b.range?.start &&
    a.range?.end === b.range?.end
  );
}

function selectionOf(hosts: Hosts, key: string, index: number): MapSelection | null {
  return (hosts[key]?.cards[index]?.state[SELECTION] as MapSelection | null | undefined) ?? null;
}

function focusSeqOf(hosts: Hosts, key: string, index: number): number {
  return (hosts[key]?.cards[index]?.state[FOCUS_SEQ] as number | undefined) ?? 0;
}

/** The hosts with the selection of the card at `index` set, the same hosts when it is already held. */
function selectCard(
  hosts: Hosts,
  key: string,
  index: number,
  selection: MapSelection | null
): Hosts {
  if (sameSelection(selectionOf(hosts, key, index), selection)) return hosts;
  return patchCard(hosts, key, index, { [SELECTION]: selection });
}

/** The hosts with the selection set and the focus sequence of that card moved on by one. */
function focusCard(hosts: Hosts, key: string, index: number, selection: MapSelection): Hosts {
  return patchCard(hosts, key, index, {
    [SELECTION]: selection,
    [FOCUS_SEQ]: focusSeqOf(hosts, key, index) + 1,
  });
}

function update(change: (hosts: Hosts) => Hosts): boolean {
  const { hosts } = useMapSheetHosts.getState();
  const next = change(hosts);
  if (next === hosts) return false;
  useMapSheetHosts.setState({ hosts: next });
  return true;
}

/**
 * Shows a subject on the map: holds it as the card's selection, moves the focus sequence so the
 * map fits it, and lowers the sheet to Peek. A host that is not open is left alone.
 */
export function focusOnMap(hostKey: string, index: number, selection: MapSelection): void {
  if (!update((hosts) => focusCard(hosts, hostKey, index, selection))) return;
  requestSheetStop(hostKey, MAP_SHEET_PEEK_STOP);
}

/** Holds a subject as the card's selection for the map to mark, with no refit and the sheet left as it is. */
export function selectOnMap(hostKey: string, index: number, selection: MapSelection): void {
  update((hosts) => selectCard(hosts, hostKey, index, selection));
}

/** Drops the card's selection, leaving the sheet and the camera as they are. */
export function clearMapSelection(hostKey: string, index: number): void {
  update((hosts) => selectCard(hosts, hostKey, index, null));
}

/** The card's selection, null when none is held or the host is not open. */
export function hostSelection(hostKey: string, index: number): MapSelection | null {
  return selectionOf(useMapSheetHosts.getState().hosts, hostKey, index);
}

/** How many times the card has asked the map to fit its selection, 0 before the first. */
export function hostFocusSeq(hostKey: string, index: number): number {
  return focusSeqOf(useMapSheetHosts.getState().hosts, hostKey, index);
}

/** The selection of the card at `index`, rendering its reader only when the selection changes. */
export function useHostSelection(hostKey: string, index: number): MapSelection | null {
  return useHostCardField<MapSelection | null>(hostKey, index, SELECTION) ?? null;
}

/** The focus sequence of the card at `index`, which a map keys its refit on. */
export function useHostFocusSeq(hostKey: string, index: number): number {
  return useHostCardField<number>(hostKey, index, FOCUS_SEQ) ?? 0;
}
