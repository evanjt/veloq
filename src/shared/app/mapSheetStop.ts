/**
 * The stop a map screen's data sheet rests at, and the one way to move it.
 *
 * The native sheet takes its detent only as it opens (`sheetInitialDetentIndex`), and no
 * version of the stack exposes a setter afterwards, so a move is the screen presenting the sheet
 * again at the stop asked for. The screen registers that presenter; Android's drawn handle, the
 * screen reader's adjust gesture and a tool ask through here, and the athlete drags for the rest.
 * A tool on the map puts the sheet away for as long as it runs and presents it again when it
 * ends, at the stop it found. The stop itself is the last detent the sheet settled at, so a drag
 * the athlete makes is what a tool returns to.
 *
 * Another screen over the map screen, such as an editor's own sheet, keeps the sheet mounted under
 * it, and its keyboard can move the sheet with no touch from the athlete. So the stop the sheet had
 * as it was covered is kept, and the sheet is presented there again if it rests anywhere else when
 * the cover goes. A stop requested meanwhile replaces the one kept.
 *
 * The stops are the indices of `sheetStops`, low to high.
 */
import { useCallback, useEffect } from 'react';
import { create } from 'zustand';

import { mapSheetPanelWidth, sheetStops, type SheetWindow } from './screenHeaders';
import { SHEET_CORNER_RADIUS } from '@/theme';

export const MAP_SHEET_PEEK_STOP = 0;
export const MAP_SHEET_HALF_STOP = 1;
export const MAP_SHEET_FULL_STOP = 2;

/** The stop the sheet opens at, matching `mapSheetScreenOptions`. */
const OPENING_STOP = MAP_SHEET_HALF_STOP;

/**
 * The height of the window the sheet covers at a settled stop, which the map is fitted around. Above
 * Half the map keeps the Half fit, so Full leaves the route where Half put it. With no window yet,
 * or at regular width where the data is a side panel, the sheet covers nothing.
 */
export function mapSheetCoveredHeight(
  os: string,
  osVersion: string | number,
  window: SheetWindow,
  stop: number
): number {
  const { visibleMap } = sheetStops(os, osVersion, window);
  const visible = visibleMap[Math.min(Math.max(stop, MAP_SHEET_PEEK_STOP), MAP_SHEET_HALF_STOP)];
  return visible === undefined ? 0 : window.height - visible;
}

/**
 * The corner radius of the sheet's top edge over the map's foot, as `mapSheetCoveredHeight` gives
 * that foot, which the credit sitting on the edge keeps clear of. Covering nothing it has none.
 */
export function mapSheetCoveredCorner(coveredHeight: number): number {
  return coveredHeight > 0 ? SHEET_CORNER_RADIUS : 0;
}

/**
 * The width of the map a regular-width window's side panel covers on each side, which the map is
 * fitted beside. The panel docks at the leading edge, the left in a left-to-right layout and the
 * right in a right-to-left one, and a compact window has no panel and covers neither.
 */
export function mapSheetCoveredSides(
  window: Pick<SheetWindow, 'width' | 'height'>,
  isRTL: boolean
): { left: number; right: number } {
  const covered = mapSheetPanelWidth(window) ?? 0;
  return isRTL ? { left: 0, right: covered } : { left: covered, right: 0 };
}

/**
 * Where Half sits on the slide from Peek (0) to Full (1), by the map each stop leaves visible. A
 * window with no stops has none, and reads as Half at the midpoint.
 */
export function mapSheetHalfSlide(
  os: string,
  osVersion: string | number,
  window: SheetWindow
): number {
  const [peek, half, full] = sheetStops(os, osVersion, window).visibleMap;
  if (peek === undefined || half === undefined || full === undefined || peek <= full) return 0.5;
  return (peek - half) / (peek - full);
}

/** A stop's name, as the screen reader reads it under `maps.sheetStop`. */
export function mapSheetStopName(stop: number): 'peek' | 'half' | 'full' {
  if (stop <= MAP_SHEET_PEEK_STOP) return 'peek';
  return stop >= MAP_SHEET_FULL_STOP ? 'full' : 'half';
}

/**
 * `next` is the handle tap, which steps up and wraps Full to Peek. `up` and `down` are a
 * slider's increment and decrement, which stop at either end.
 */
type StopDirection = 'next' | 'up' | 'down';

export function nextStop(stop: number, direction: StopDirection): number {
  if (direction === 'next') return stop >= MAP_SHEET_FULL_STOP ? MAP_SHEET_PEEK_STOP : stop + 1;
  if (direction === 'up') return Math.min(stop + 1, MAP_SHEET_FULL_STOP);
  return Math.max(stop - 1, MAP_SHEET_PEEK_STOP);
}

interface MapSheetStopState {
  stop: number;
  /** The stop a tool found on entry, which leaving it restores, or null outside a tool. */
  toolReturn: number | null;
  /** The stop the sheet goes back to when the screen over it goes, or null while nothing covers it. */
  coverReturn: number | null;
}

type MapSheetStopAction =
  | { type: 'detent'; index: number; isStable: boolean }
  | { type: 'requested'; stop: number }
  | { type: 'toolEntered' }
  | { type: 'toolLeft' }
  | { type: 'covered' }
  | { type: 'uncovered' };

const OPENED: MapSheetStopState = { stop: OPENING_STOP, toolReturn: null, coverReturn: null };

/** The stop the sheet belongs at, wherever a cover or a tool has left it. */
function belongsAt({ stop, toolReturn, coverReturn }: MapSheetStopState): number {
  return toolReturn ?? coverReturn ?? stop;
}

function isStop(index: number): boolean {
  return Number.isInteger(index) && index >= MAP_SHEET_PEEK_STOP && index <= MAP_SHEET_FULL_STOP;
}

/**
 * A detent still moving is not a stop, so only a settled one is taken, and it is always taken: the
 * stop is where the sheet is, and a request is compared with that. A second tool entry keeps
 * the stop the first recorded, since the sheet may have moved for the tool in between, and a
 * second cover likewise.
 */
export function mapSheetStopReducer(
  state: MapSheetStopState,
  action: MapSheetStopAction
): MapSheetStopState {
  switch (action.type) {
    case 'detent':
      if (!action.isStable || !isStop(action.index) || action.index === state.stop) return state;
      return { ...state, stop: action.index };
    case 'requested': {
      if (!isStop(action.stop)) return state;
      const coverReturn = state.coverReturn === null ? null : action.stop;
      if (action.stop === state.stop && coverReturn === state.coverReturn) return state;
      return { ...state, stop: action.stop, coverReturn };
    }
    case 'toolEntered':
      if (state.toolReturn !== null) return state;
      return { ...state, toolReturn: belongsAt(state) };
    case 'toolLeft':
      if (state.toolReturn === null) return state;
      return { ...state, stop: state.toolReturn, toolReturn: null };
    case 'covered':
      if (state.coverReturn !== null) return state;
      return { ...state, coverReturn: belongsAt(state) };
    case 'uncovered':
      if (state.coverReturn === null) return state;
      // Under a tool there is no sheet to move, and leaving the tool presents it.
      if (state.toolReturn !== null) return { ...state, coverReturn: null };
      return { ...state, stop: state.coverReturn, coverReturn: null };
  }
  return state;
}

/** Presents the sheet again resting at `stop`, or puts it away for a tool given null. */
type MapSheetPresenter = (stop: number | null) => void;

interface MapSheetStops {
  sheets: Record<string, MapSheetStopState>;
  /**
   * The presenters of the screens open on a key, the newest last. The same subject can be open
   * twice in the stack, and the one on top answers.
   */
  presenters: Record<string, readonly MapSheetPresenter[]>;
  /**
   * Where a sheet is while it moves, from 0 at Peek to 1 at Full, by the sheet's key. A sheet
   * that reports no position, or one at rest, has no entry.
   */
  slides: Record<string, number>;
}

/** Every open map sheet's stop and its screens' presenters, by the sheet's key. */
export const useMapSheetStops = create<MapSheetStops>(() => ({
  sheets: {},
  presenters: {},
  slides: {},
}));

/** Records where a moving sheet is, or clears it with null as the sheet settles. */
function setSlide(key: string, offset: number | null): void {
  const { slides } = useMapSheetStops.getState();
  if (offset === null) {
    if (!(key in slides)) return;
    const { [key]: _gone, ...rest } = slides;
    useMapSheetStops.setState({ slides: rest });
    return;
  }
  if (!Number.isFinite(offset)) return;
  const clamped = Math.min(Math.max(offset, 0), 1);
  if (slides[key] === clamped) return;
  useMapSheetStops.setState({ slides: { ...slides, [key]: clamped } });
}

/**
 * Presses on a handle that the sheet has since moved under: the sheet does not cancel the touch
 * when it takes a drag, so a flick that lifts on the handle still ends as a press.
 */
const handlePresses = new Map<string, { dragged: boolean }>();

function stateOf(key: string): MapSheetStopState {
  return useMapSheetStops.getState().sheets[key] ?? OPENED;
}

/**
 * The stop a sheet belongs at, or the opening one before it has any. A sheet presented again after
 * a window change, such as a foldable folding, opens here and not at the opening stop.
 */
export function restingStop(key: string): number {
  return belongsAt(stateOf(key));
}

function presenterOf(key: string): MapSheetPresenter | undefined {
  return useMapSheetStops.getState().presenters[key]?.at(-1);
}

/**
 * What the sheet has to do after an action: put away as a tool starts, presented at its stop as
 * one ends, presented at a new stop otherwise, or nothing.
 */
function presentation(
  before: MapSheetStopState,
  after: MapSheetStopState
): number | null | undefined {
  if (before.toolReturn === null && after.toolReturn !== null) return null;
  if (before.toolReturn !== null && after.toolReturn === null) return after.stop;
  return after.stop !== before.stop ? after.stop : undefined;
}

/** Applies an action to one sheet and, when `present` is set, moves the sheet to match. */
function dispatch(key: string, action: MapSheetStopAction, present: boolean): void {
  const before = stateOf(key);
  const after = mapSheetStopReducer(before, action);
  if (after === before) return;
  useMapSheetStops.setState((store) => ({ sheets: { ...store.sheets, [key]: after } }));
  const target = presentation(before, after);
  if (present && target !== undefined) presenterOf(key)?.(target);
}

/** Moves a sheet to a stop from outside its screen, doing nothing when it already rests there. */
export function requestSheetStop(key: string, stop: number): void {
  dispatch(key, { type: 'requested', stop }, true);
}

/**
 * Keeps a sheet's stop while another screen covers its map screen: `covered` as the cover comes
 * records the stop, and as it goes the sheet is presented there again if it was moved off it.
 */
export function useMapSheetCover(key: string, covered: boolean): void {
  useEffect(() => {
    dispatch(key, { type: covered ? 'covered' : 'uncovered' }, true);
  }, [key, covered]);
}

/** The ways to move a sheet and report it, none of which subscribes to the stop. */
interface MapSheetStopActions {
  /** The sheet's `onSheetDetentChanged`, taking the stop it settled at. */
  onDetentChanged(event: { index: number; isStable: boolean }): void;
  /** The sheet's position while it moves, from 0 at Peek to 1 at Full. */
  onSlide(event: { offset: number }): void;
  /** Moves the sheet to a stop, and does nothing when it already rests there. */
  request(stop: number): void;
  /** A slider's increment or decrement, or the handle's step. */
  step(direction: StopDirection): void;
  /** A touch landing on the handle, from which a moving detent makes the press a drag. */
  pressHandle(): void;
  /** A tap on the handle: one stop up, Full wrapping to Peek. A press the sheet moved under steps nothing. */
  tapHandle(): void;
  /** Lowers a sheet at Full, which leaves no map in view, to Half. Answers whether it did. */
  lowerToMap(): boolean;
  /** Records the stop as a tool opens and puts the sheet away. */
  enterTool(): void;
  /** Presents the sheet at the stop the tool recorded, on Cancel or Save alike. */
  leaveTool(): void;
}

interface MapSheetStop extends MapSheetStopActions {
  /** The stop the sheet rests at. */
  stop: number;
  /** Whether a tool runs on the map, with the sheet put away. */
  toolActive: boolean;
}

/**
 * The actions on one map sheet, by a key the screen and its sheet route share. They read the stop
 * when they run and do not subscribe to it, so a component that only acts on the sheet renders
 * when its own state changes and not on every settled detent.
 */
export function useMapSheetStopActions(key: string): MapSheetStopActions {
  const onDetentChanged = useCallback(
    (event: { index: number; isStable: boolean }) => {
      if (!event.isStable) {
        const press = handlePresses.get(key);
        if (press) press.dragged = true;
      }
      dispatch(key, { type: 'detent', index: event.index, isStable: event.isStable }, false);
      if (event.isStable) setSlide(key, null);
    },
    [key]
  );
  const onSlide = useCallback((event: { offset: number }) => setSlide(key, event.offset), [key]);
  const request = useCallback((target: number) => requestSheetStop(key, target), [key]);
  const step = useCallback(
    (direction: StopDirection) => request(nextStop(stateOf(key).stop, direction)),
    [key, request]
  );
  const pressHandle = useCallback(() => {
    handlePresses.set(key, { dragged: false });
  }, [key]);
  const tapHandle = useCallback(() => {
    const dragged = handlePresses.get(key)?.dragged ?? false;
    handlePresses.delete(key);
    if (!dragged) step('next');
  }, [key, step]);
  const lowerToMap = useCallback(() => {
    if (stateOf(key).stop !== MAP_SHEET_FULL_STOP) return false;
    request(MAP_SHEET_HALF_STOP);
    return true;
  }, [key, request]);
  const enterTool = useCallback(() => dispatch(key, { type: 'toolEntered' }, true), [key]);
  const leaveTool = useCallback(() => dispatch(key, { type: 'toolLeft' }, true), [key]);

  return {
    onDetentChanged,
    onSlide,
    request,
    step,
    pressHandle,
    tapHandle,
    lowerToMap,
    enterTool,
    leaveTool,
  };
}

/** Whether a tool runs on a map sheet, which re-renders its reader only when a tool starts or ends. */
export function useMapSheetToolActive(key: string): boolean {
  return useMapSheetStops((store) => (store.sheets[key] ?? OPENED).toolReturn !== null);
}

/**
 * One map sheet's stop, by a key the screen and its sheet route share, such as the section id.
 *
 * The screen passes `present`, which registers it for the key while the screen is mounted, and
 * the sheet's stop is dropped when the last screen on the key goes. The sheet's own content passes
 * none and reaches the screen's presenter through the key.
 */
export function useMapSheetStop(key: string, present?: MapSheetPresenter): MapSheetStop {
  const stop = useMapSheetStops((store) => (store.sheets[key] ?? OPENED).stop);
  const toolActive = useMapSheetToolActive(key);
  const actions = useMapSheetStopActions(key);

  useEffect(() => {
    if (!present) return undefined;
    useMapSheetStops.setState((store) => {
      // The screen taking over the key is in view, whatever covered the one beneath it.
      const sheet = store.sheets[key];
      return {
        presenters: { ...store.presenters, [key]: [...(store.presenters[key] ?? []), present] },
        ...(sheet && { sheets: { ...store.sheets, [key]: { ...sheet, coverReturn: null } } }),
      };
    });
    return () =>
      useMapSheetStops.setState((store) => {
        const left = (store.presenters[key] ?? []).filter((held) => held !== present);
        const presenters = { ...store.presenters, [key]: left };
        const sheets = { ...store.sheets };
        const slides = { ...store.slides };
        if (left.length === 0) {
          delete presenters[key];
          delete sheets[key];
          delete slides[key];
        }
        return { presenters, sheets, slides };
      });
  }, [key, present]);

  return { ...actions, stop, toolActive };
}
