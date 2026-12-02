/**
 * Scenario: a row on a detail card asks the map to show its subject. The host holds that
 * selection until another is chosen or it is cleared, and moves the sheet down to Peek so the
 * subject is on the map.
 */

import { act, renderHook } from '@testing-library/react-native';

import {
  closeHost,
  openHost,
  patchHostCard,
  topCard,
  useMapSheetHosts,
} from '@/shared/app/mapSheetHost';
import {
  clearMapSelection,
  focusOnMap,
  hostFocusSeq,
  hostSelection,
  useHostFocusSeq,
  useHostSelection,
  selectOnMap,
  type MapSelection,
} from '@/shared/app/mapSelection';
import {
  MAP_SHEET_FULL_STOP,
  MAP_SHEET_HALF_STOP,
  MAP_SHEET_PEEK_STOP,
  useMapSheetStop,
  useMapSheetStops,
} from '@/shared/app/mapSheetStop';

const harbour: MapSelection = { kind: 'section', id: 'g_harbour', range: { start: 3, end: 9 } };
const ridge: MapSelection = { kind: 'effort', id: 'g_ridge' };

let key: string;

beforeEach(() => {
  useMapSheetHosts.setState({ hosts: {} });
  useMapSheetStops.setState({ sheets: {}, presenters: {} });
  key = openHost('route', 'g_orchard');
});

describe('focusOnMap', () => {
  it('holds the selection on the card and nothing else of its state', () => {
    patchHostCard(key, 0, { sport: 'Ride' });

    focusOnMap(key, 0, harbour);

    expect(hostSelection(key, 0)).toEqual(harbour);
    expect(topCard(useMapSheetHosts.getState().hosts, key)?.state.sport).toBe('Ride');
  });

  it('keeps the selection while the card writes other fields', () => {
    focusOnMap(key, 0, harbour);

    patchHostCard(key, 0, { sport: 'Run' });
    patchHostCard(key, 0, { sport: 'Ride' });

    expect(hostSelection(key, 0)).toEqual(harbour);
  });

  it('replaces the selection when another is chosen', () => {
    focusOnMap(key, 0, harbour);
    focusOnMap(key, 0, ridge);

    expect(hostSelection(key, 0)).toEqual(ridge);
  });

  it('bumps the focus sequence on every call, so the same pick fits the camera again', () => {
    expect(hostFocusSeq(key, 0)).toBe(0);
    focusOnMap(key, 0, harbour);
    expect(hostFocusSeq(key, 0)).toBe(1);
    focusOnMap(key, 0, { ...harbour });
    expect(hostFocusSeq(key, 0)).toBe(2);
  });

  it('keeps one card apart from another in the same host', () => {
    focusOnMap(key, 0, harbour);

    expect(hostSelection(key, 1)).toBeNull();
    expect(hostFocusSeq(key, 1)).toBe(0);
  });

  it('does nothing for a host that is not open', () => {
    focusOnMap('route:g_gone', 0, harbour);

    expect(hostSelection('route:g_gone', 0)).toBeNull();
    expect(useMapSheetHosts.getState().hosts['route:g_gone']).toBeUndefined();
  });

  it.each([
    ['Half', MAP_SHEET_HALF_STOP],
    ['Full', MAP_SHEET_FULL_STOP],
  ])('lowers the sheet to Peek from %s', (_name, from) => {
    const present = jest.fn();
    const { result } = renderHook(() => useMapSheetStop(key, present));
    act(() => result.current.request(from));
    present.mockClear();

    act(() => focusOnMap(key, 0, harbour));

    expect(present).toHaveBeenCalledTimes(1);
    expect(present).toHaveBeenCalledWith(MAP_SHEET_PEEK_STOP);
    expect(result.current.stop).toBe(MAP_SHEET_PEEK_STOP);
  });

  it('asks the sheet for nothing when it already rests at Peek', () => {
    const present = jest.fn();
    const { result } = renderHook(() => useMapSheetStop(key, present));
    act(() => result.current.request(MAP_SHEET_PEEK_STOP));
    present.mockClear();

    act(() => focusOnMap(key, 0, harbour));

    expect(present).not.toHaveBeenCalled();
    expect(hostFocusSeq(key, 0)).toBe(1);
  });
});

describe('selectOnMap', () => {
  it('holds the selection and leaves the sheet and the focus sequence alone', () => {
    const present = jest.fn();
    renderHook(() => useMapSheetStop(key, present));

    selectOnMap(key, 0, ridge);

    expect(hostSelection(key, 0)).toEqual(ridge);
    expect(hostFocusSeq(key, 0)).toBe(0);
    expect(present).not.toHaveBeenCalled();
  });

  it('writes the same hosts back for a selection already held', () => {
    selectOnMap(key, 0, harbour);
    const before = useMapSheetHosts.getState().hosts;

    selectOnMap(key, 0, { ...harbour, range: { ...harbour.range! } });

    expect(useMapSheetHosts.getState().hosts).toBe(before);
  });
});

describe('clearMapSelection', () => {
  it('drops the selection and leaves the sheet where it is', () => {
    const present = jest.fn();
    renderHook(() => useMapSheetStop(key, present));
    focusOnMap(key, 0, harbour);
    present.mockClear();

    clearMapSelection(key, 0);

    expect(hostSelection(key, 0)).toBeNull();
    expect(present).not.toHaveBeenCalled();
  });

  it('is gone with the host', () => {
    focusOnMap(key, 0, harbour);
    closeHost(key);

    expect(hostSelection(key, 0)).toBeNull();
  });
});

describe('the readers a map holds', () => {
  it('follow the selection and the focus sequence of one card', () => {
    const selection = renderHook(() => useHostSelection(key, 0));
    const seq = renderHook(() => useHostFocusSeq(key, 0));
    expect(selection.result.current).toBeNull();
    expect(seq.result.current).toBe(0);

    act(() => focusOnMap(key, 0, harbour));
    expect(selection.result.current).toEqual(harbour);
    expect(seq.result.current).toBe(1);

    act(() => selectOnMap(key, 0, ridge));
    expect(selection.result.current).toEqual(ridge);
    expect(seq.result.current).toBe(1);
  });
});
