/**
 * Scenario: the athlete taps one thing on the regional map, then another.
 *
 * Expected behaviour: the map holds one selection. A tap on a new activity, section
 * or route replaces the current one, and a tap on bare ground clears it, so two
 * popups never stack and one back press closes the one on screen.
 */

import { nextMapSelection, withoutKind } from '@/features/maps/lib/mapSelection';
import type { ActivityBoundsItem } from '@/features/activity/types';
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

const activity = (id: string) =>
  ({
    id,
    name: id,
    bounds: [
      [0, 0],
      [1, 1],
    ],
  }) as unknown as ActivityBoundsItem;

const activityTap = (id: string) => ({ kind: 'activity' as const, activity: activity(id) });
const sectionTap = (sectionId: string) => ({ kind: 'section' as const, sectionId });
const routeTap = (routeId: string) => ({ kind: 'route' as const, routeId });

describe('nextMapSelection', () => {
  it('a section tap after an activity leaves only the section', () => {
    const after = nextMapSelection(nextMapSelection(null, activityTap('a1')), sectionTap('ridge'));

    expect(after).toEqual({ kind: 'section', sectionId: 'ridge' });
  });

  it('an activity tap after a section, a marker or a spider point, leaves only the activity', () => {
    const after = nextMapSelection(nextMapSelection(null, sectionTap('ridge')), activityTap('a1'));

    expect(after?.kind).toBe('activity');
    expect(after?.kind === 'activity' && after.selected.activity.id).toBe('a1');
  });

  it('a route tap replaces an activity or a section, and a tap on either replaces a route', () => {
    const onRoute = nextMapSelection(null, routeTap('r1'));

    expect(nextMapSelection(onRoute, activityTap('a1'))?.kind).toBe('activity');
    expect(nextMapSelection(onRoute, sectionTap('ridge'))).toEqual({
      kind: 'section',
      sectionId: 'ridge',
    });
    expect(nextMapSelection(onRoute, routeTap('r2'))).toEqual({ kind: 'route', routeId: 'r2' });
    expect(nextMapSelection(nextMapSelection(null, activityTap('a1')), routeTap('r1'))).toEqual({
      kind: 'route',
      routeId: 'r1',
    });
  });

  vaultIt('an empty tap clears whichever selection was held', () => {
    expect(nextMapSelection(null, { kind: 'empty' })).toBeNull();
    expect(
      nextMapSelection(nextMapSelection(null, activityTap('a1')), { kind: 'empty' })
    ).toBeNull();
    expect(
      nextMapSelection(nextMapSelection(null, sectionTap('ridge')), { kind: 'empty' })
    ).toBeNull();
    expect(nextMapSelection(nextMapSelection(null, routeTap('r1')), { kind: 'empty' })).toBeNull();
  });

  it('an activity selection opens with its bounds and no track fetched yet', () => {
    const after = nextMapSelection(null, activityTap('a1'));

    expect(after).toEqual({
      kind: 'activity',
      selected: {
        activity: activity('a1'),
        mapData: { bounds: activity('a1').bounds, latlngs: null, route: null, weather: null },
        isLoading: false,
      },
    });
  });
});

describe('withoutKind', () => {
  it('hiding sections clears a section and keeps an activity', () => {
    const activityHeld = nextMapSelection(null, activityTap('a1'));

    expect(withoutKind(nextMapSelection(null, sectionTap('ridge')), 'section')).toBeNull();
    expect(withoutKind(activityHeld, 'section')).toBe(activityHeld);
  });

  it('hiding activities clears an activity and keeps a route', () => {
    const routeHeld = nextMapSelection(null, routeTap('r1'));

    expect(withoutKind(nextMapSelection(null, activityTap('a1')), 'activity')).toBeNull();
    expect(withoutKind(routeHeld, 'activity')).toBe(routeHeld);
  });
});

/**
 * Scenario: a row on a detail card asks the map to show its subject. The host holds that
 * selection until another is chosen or it is cleared, and moves the sheet down to Peek so the
 * subject is on the map.
 */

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
