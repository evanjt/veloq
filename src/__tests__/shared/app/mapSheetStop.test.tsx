import React from 'react';
import { Dimensions, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import {
  MAP_SHEET_HALF_STOP,
  MAP_SHEET_PEEK_STOP,
  MAP_SHEET_FULL_STOP,
  mapSheetCoveredCorner,
  mapSheetCoveredHeight,
  mapSheetCoveredSides,
  mapSheetHalfSlide,
  mapSheetStopReducer,
  nextStop,
  useMapSheetCover,
  useMapSheetStop,
  useMapSheetStopActions,
  useMapSheetStops,
  useMapSheetToolActive,
} from '@/shared/app/mapSheetStop';
import {
  mapSheetScreenOptions,
  overMapHeaderOptions,
  sheetStops,
  terrainPoseWindowClass,
} from '@/shared/app/screenHeaders';
import {
  mapChromeOpacity,
  mapSheetHeaderOptions,
  mapSheetMode,
  useMapChromeFade,
} from '@/shared/app/mapSheetMode';
import { MapSheetHandle } from '@/shared/ui/MapSheetHandle';
import { AttributionOverlay } from '@/features/maps/components/AttributionOverlay';
import { MapSheetHostContext, MapSheetHostSheet } from '@/shared/app/MapSheetHost';
import { SHEET_CORNER_RADIUS, spacing } from '@/theme';
import { useMapSheetCreditStore } from '@/shared/app/mapSheetCredit';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useTheme', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => jest.requireActual('@/shared/app/useTheme'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => {
      const { resolvedLocale } = jest.requireActual(
        '@/__tests__/i18n/resolvedLocale'
      ) as typeof import('@/__tests__/i18n/resolvedLocale');
      const bundle = resolvedLocale('en-GB');
      return {
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          i18n: { language: 'en-GB' },
          t: (key: string) => {
            const text = key
              .split('.')
              .reduce<unknown>(
                (acc, part) =>
                  acc && typeof acc === 'object'
                    ? (acc as Record<string, unknown>)[part]
                    : undefined,
                bundle
              );
            return typeof text === 'string' ? text : key;
          },
        }),
      };
    },
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-router',
    [
      () => jest.requireActual('expo-router'),
      () => ({
        ...jest.requireActual('expo-router'),
        useNavigation: () => ({ getParent: () => undefined }),
      }),
    ],
    1
  )
);

const KEY = 'orchard:pear';

const host = {
  kind: 'route' as const,
  id: 'r1',
  key: 'route:r1',
  focused: true,
  setHeaderOptions: () => undefined,
};

afterAll(settleVariants);

describe('mapSheetStop', () => {
  beforeAll(() => {
    useVariant('@/shared/app/useTheme', 0);
    useVariant('react-i18next', 0);
    useVariant('expo-router', 0);
  });

  /**
   * Scenario: the native map sheet takes its stop only when it opens, so a tap on Android's handle,
   * a screen reader's adjust gesture and a tool's return each need one place
   * that knows the stop the sheet rests at and asks for another.
   *
   * Expected behaviour: the stop is the last settled detent, a request for a different stop goes
   * to the screen's presenter once, the handle steps up and wraps Full to Peek, the adjustable
   * element reads the stop and clamps at either end, and a tool returns the sheet to the stop it
   * found. The map is fitted around what the settled stop covers, and holds the Half fit above it.
   * At tablet width the sheet covers no height and the side panel covers the leading edge. A sheet
   * another screen covers keeps its stop, whatever moved it meanwhile.
   */

  afterEach(() => {
    act(() => useMapSheetStops.setState({ sheets: {}, presenters: {} }));
  });

  describe('nextStop', () => {
    it('steps the handle up through Peek, Half and Full and wraps Full to Peek', () => {
      expect(nextStop(MAP_SHEET_PEEK_STOP, 'next')).toBe(MAP_SHEET_HALF_STOP);
      expect(nextStop(MAP_SHEET_HALF_STOP, 'next')).toBe(MAP_SHEET_FULL_STOP);
      expect(nextStop(MAP_SHEET_FULL_STOP, 'next')).toBe(MAP_SHEET_PEEK_STOP);
    });

    vaultIt('clamps an increment at Full and a decrement at Peek', () => {
      expect(nextStop(MAP_SHEET_HALF_STOP, 'up')).toBe(MAP_SHEET_FULL_STOP);
      expect(nextStop(MAP_SHEET_FULL_STOP, 'up')).toBe(MAP_SHEET_FULL_STOP);
      expect(nextStop(MAP_SHEET_HALF_STOP, 'down')).toBe(MAP_SHEET_PEEK_STOP);
      expect(nextStop(MAP_SHEET_PEEK_STOP, 'down')).toBe(MAP_SHEET_PEEK_STOP);
    });
  });

  describe('mapSheetStopReducer', () => {
    const opened = { stop: MAP_SHEET_HALF_STOP, toolReturn: null, coverReturn: null };

    it('takes a settled detent as the stop and ignores one still moving', () => {
      const moving = mapSheetStopReducer(opened, { type: 'detent', index: 2, isStable: false });
      expect(moving.stop).toBe(MAP_SHEET_HALF_STOP);
      const settled = mapSheetStopReducer(moving, { type: 'detent', index: 2, isStable: true });
      expect(settled.stop).toBe(MAP_SHEET_FULL_STOP);
    });

    vaultIt('ignores a detent index outside the three stops', () => {
      expect(mapSheetStopReducer(opened, { type: 'detent', index: 3, isStable: true })).toBe(
        opened
      );
      expect(mapSheetStopReducer(opened, { type: 'detent', index: -1, isStable: true })).toBe(
        opened
      );
    });

    it('returns a tool to the stop it recorded on entry, after the sheet moved meanwhile', () => {
      const entered = mapSheetStopReducer(
        { ...opened, stop: MAP_SHEET_FULL_STOP },
        { type: 'toolEntered' }
      );
      const moved = mapSheetStopReducer(entered, { type: 'detent', index: 0, isStable: true });
      const left = mapSheetStopReducer(moved, { type: 'toolLeft' });
      expect(left).toEqual({ ...opened, stop: MAP_SHEET_FULL_STOP });
    });

    vaultIt('keeps the first recorded stop when a tool is entered twice', () => {
      const entered = mapSheetStopReducer(
        { ...opened, stop: MAP_SHEET_PEEK_STOP },
        { type: 'toolEntered' }
      );
      const moved = mapSheetStopReducer(entered, { type: 'detent', index: 2, isStable: true });
      const again = mapSheetStopReducer(moved, { type: 'toolEntered' });
      expect(mapSheetStopReducer(again, { type: 'toolLeft' }).stop).toBe(MAP_SHEET_PEEK_STOP);
    });

    vaultIt('leaves the stop alone when a tool is left without having been entered', () => {
      expect(mapSheetStopReducer(opened, { type: 'toolLeft' })).toBe(opened);
    });
  });

  describe.each([
    ['android', 35, { width: 390, height: 844, topInset: 24, bottomInset: 48 }],
    ['ios', '26.2', { width: 390, height: 844, topInset: 47, bottomInset: 34 }],
  ] as const)('mapSheetCoveredHeight on %s', (os, version, window) => {
    const covered = (stop: number) => mapSheetCoveredHeight(os, version, window, stop);

    vaultIt('covers what the sheet takes at Peek and at Half', () => {
      const { visibleMap } = sheetStops(os, version, window);
      expect(covered(MAP_SHEET_PEEK_STOP)).toBeCloseTo(window.height - visibleMap[0]!);
      expect(covered(MAP_SHEET_HALF_STOP)).toBeCloseTo(window.height - visibleMap[1]!);
      expect(covered(MAP_SHEET_PEEK_STOP)).toBeLessThan(covered(MAP_SHEET_HALF_STOP));
    });

    vaultIt('holds the Half fit at Full', () => {
      expect(covered(MAP_SHEET_FULL_STOP)).toBe(covered(MAP_SHEET_HALF_STOP));
    });

    vaultIt('covers nothing before the window has a height', () => {
      expect(
        mapSheetCoveredHeight(os, version, { ...window, height: 0 }, MAP_SHEET_HALF_STOP)
      ).toBe(0);
    });
  });

  describe('mapSheetCoveredCorner', () => {
    const phone = { width: 390, height: 844, topInset: 24, bottomInset: 48 };

    vaultIt("is the sheet's own corner radius wherever the sheet covers the map's foot", () => {
      const covered = mapSheetCoveredHeight('android', 35, phone, MAP_SHEET_HALF_STOP);
      expect(covered).toBeGreaterThan(0);
      expect(mapSheetCoveredCorner(covered)).toBe(
        mapSheetScreenOptions('android', 35, phone).sheetCornerRadius
      );
      expect(mapSheetCoveredCorner(covered)).toBeGreaterThan(0);
    });

    vaultIt('is none where nothing covers the foot', () => {
      expect(mapSheetCoveredCorner(0)).toBe(0);
    });
  });

  describe('useMapSheetStop', () => {
    it('opens at Half and follows the settled detent', () => {
      const { result } = renderHook(() => useMapSheetStop(KEY));
      expect(result.current.stop).toBe(MAP_SHEET_HALF_STOP);
      act(() => result.current.onDetentChanged({ index: 0, isStable: false }));
      expect(result.current.stop).toBe(MAP_SHEET_HALF_STOP);
      act(() => result.current.onDetentChanged({ index: 0, isStable: true }));
      expect(result.current.stop).toBe(MAP_SHEET_PEEK_STOP);
    });

    it("sends a request for another stop through the screen's presenter, once", () => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(KEY, present));
      act(() => result.current.request(MAP_SHEET_PEEK_STOP));
      expect(present).toHaveBeenCalledTimes(1);
      expect(present).toHaveBeenCalledWith(MAP_SHEET_PEEK_STOP);
      expect(result.current.stop).toBe(MAP_SHEET_PEEK_STOP);
    });

    vaultIt('asks for nothing when the sheet already rests at the stop requested', () => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(KEY, present));
      act(() => result.current.request(MAP_SHEET_HALF_STOP));
      expect(present).not.toHaveBeenCalled();
    });

    it("reaches the screen's presenter from the sheet, which registers none", () => {
      const present = jest.fn();
      renderHook(() => useMapSheetStop(KEY, present));
      const sheet = renderHook(() => useMapSheetStop(KEY));
      act(() => sheet.result.current.tapHandle());
      expect(present).toHaveBeenCalledWith(MAP_SHEET_FULL_STOP);
    });

    it('drops the presenter and the stop when the screen goes', () => {
      const present = jest.fn();
      const screenHook = renderHook(() => useMapSheetStop(KEY, present));
      act(() => screenHook.result.current.onDetentChanged({ index: 2, isStable: true }));
      screenHook.unmount();
      const { result } = renderHook(() => useMapSheetStop(KEY));
      expect(result.current.stop).toBe(MAP_SHEET_HALF_STOP);
      act(() => result.current.request(MAP_SHEET_PEEK_STOP));
      expect(present).not.toHaveBeenCalled();
    });

    it('restores the stop a tool found on Cancel', () => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(KEY, present));
      act(() => result.current.onDetentChanged({ index: 2, isStable: true }));
      act(() => result.current.enterTool());
      act(() => result.current.onDetentChanged({ index: 0, isStable: true }));
      act(() => result.current.leaveTool());
      expect(present.mock.calls).toEqual([[null], [MAP_SHEET_FULL_STOP]]);
      expect(result.current.stop).toBe(MAP_SHEET_FULL_STOP);
    });

    vaultIt(
      'puts the sheet away for a tool at Half and presents it at Half when the tool ends',
      () => {
        const present = jest.fn();
        const { result } = renderHook(() => useMapSheetStop(KEY, present));
        act(() => result.current.enterTool());
        expect(present.mock.calls).toEqual([[null]]);
        expect(result.current.toolActive).toBe(true);
        act(() => result.current.leaveTool());
        expect(present.mock.calls).toEqual([[null], [MAP_SHEET_HALF_STOP]]);
        expect(result.current.toolActive).toBe(false);
      }
    );

    vaultIt('returns a tool to Peek after the athlete dragged the sheet there', () => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(KEY, present));
      act(() => result.current.onDetentChanged({ index: 0, isStable: true }));
      act(() => result.current.enterTool());
      act(() => result.current.leaveTool());
      expect(present).toHaveBeenLastCalledWith(MAP_SHEET_PEEK_STOP);
      expect(result.current.stop).toBe(MAP_SHEET_PEEK_STOP);
    });

    vaultIt('puts the sheet away once when a tool is entered twice', () => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(KEY, present));
      act(() => result.current.enterTool());
      act(() => result.current.enterTool());
      expect(present).toHaveBeenCalledTimes(1);
    });

    vaultIt('leaves the sheet where it is when a tool that never started is left', () => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(KEY, present));
      act(() => result.current.leaveTool());
      expect(present).not.toHaveBeenCalled();
    });

    it('keeps the screen beneath answering after a second screen of the same subject goes', () => {
      const below = jest.fn();
      const above = jest.fn();
      renderHook(() => useMapSheetStop(KEY, below));
      const second = renderHook(() => useMapSheetStop(KEY, above));
      const sheet = renderHook(() => useMapSheetStop(KEY));
      act(() => sheet.result.current.enterTool());
      expect(above).toHaveBeenCalledWith(null);
      expect(below).not.toHaveBeenCalled();
      act(() => sheet.result.current.leaveTool());
      second.unmount();
      act(() => sheet.result.current.enterTool());
      expect(below).toHaveBeenCalledWith(null);
    });

    vaultIt('keeps one sheet’s stop apart from another’s', () => {
      const pear = renderHook(() => useMapSheetStop(KEY));
      const plum = renderHook(() => useMapSheetStop('orchard:plum'));
      act(() => pear.result.current.onDetentChanged({ index: 2, isStable: true }));
      expect(plum.result.current.stop).toBe(MAP_SHEET_HALF_STOP);
    });
  });

  describe('useMapSheetStopActions', () => {
    it('does not render again when the sheet settles at another stop', () => {
      const renders = jest.fn();
      renderHook(() => {
        renders();
        return useMapSheetStopActions(KEY);
      });
      const sheet = renderHook(() => useMapSheetStop(KEY));
      act(() =>
        sheet.result.current.onDetentChanged({ index: MAP_SHEET_FULL_STOP, isStable: true })
      );
      expect(sheet.result.current.stop).toBe(MAP_SHEET_FULL_STOP);
      expect(renders).toHaveBeenCalledTimes(1);
    });

    it('renders again on the same settled detent when it reads the stop', () => {
      const renders = jest.fn();
      const reader = renderHook(() => {
        renders();
        return useMapSheetStop(KEY);
      });
      const actions = renderHook(() => useMapSheetStopActions(KEY));
      act(() =>
        actions.result.current.onDetentChanged({ index: MAP_SHEET_FULL_STOP, isStable: true })
      );
      expect(reader.result.current.stop).toBe(MAP_SHEET_FULL_STOP);
      expect(renders).toHaveBeenCalledTimes(2);
    });

    it('acts on the sheet the stop reader reads', () => {
      const actions = renderHook(() => useMapSheetStopActions(KEY));
      const sheet = renderHook(() => useMapSheetStop(KEY));
      act(() => actions.result.current.request(MAP_SHEET_FULL_STOP));
      expect(sheet.result.current.stop).toBe(MAP_SHEET_FULL_STOP);
      act(() => actions.result.current.enterTool());
      expect(sheet.result.current.toolActive).toBe(true);
      act(() => actions.result.current.leaveTool());
      expect(sheet.result.current.toolActive).toBe(false);
    });

    it('renders the tool reader once for a tool and not for a settled detent', () => {
      const renders = jest.fn();
      renderHook(() => {
        renders();
        return useMapSheetToolActive(KEY);
      });
      const actions = renderHook(() => useMapSheetStopActions(KEY));
      act(() =>
        actions.result.current.onDetentChanged({ index: MAP_SHEET_FULL_STOP, isStable: true })
      );
      expect(renders).toHaveBeenCalledTimes(1);
      act(() => actions.result.current.enterTool());
      expect(renders).toHaveBeenCalledTimes(2);
    });
  });

  describe('a sheet under another screen', () => {
    function coverable(stop = MAP_SHEET_HALF_STOP) {
      const present = jest.fn();
      const sheet = renderHook(() => useMapSheetStop(KEY, present));
      act(() => sheet.result.current.onDetentChanged({ index: stop, isStable: true }));
      const cover = renderHook(
        ({ covered }: { covered: boolean }) => useMapSheetCover(KEY, covered),
        { initialProps: { covered: false } }
      );
      return {
        present,
        sheet: sheet.result,
        settle: (index: number) =>
          act(() => sheet.result.current.onDetentChanged({ index, isStable: true })),
        cover: () => cover.rerender({ covered: true }),
        uncover: () => cover.rerender({ covered: false }),
      };
    }

    it('goes back to the stop it had when something moved it while covered', () => {
      const { present, sheet, settle, cover, uncover } = coverable();
      cover();
      settle(MAP_SHEET_FULL_STOP);
      expect(present).not.toHaveBeenCalled();
      uncover();
      expect(present.mock.calls).toEqual([[MAP_SHEET_HALF_STOP]]);
      expect(sheet.current.stop).toBe(MAP_SHEET_HALF_STOP);
    });

    it('takes a request for the stop it had after it was moved off it', () => {
      const { present, sheet, settle, cover, uncover } = coverable();
      cover();
      settle(MAP_SHEET_FULL_STOP);
      act(() => sheet.current.request(MAP_SHEET_HALF_STOP));
      expect(present.mock.calls).toEqual([[MAP_SHEET_HALF_STOP]]);
      uncover();
      expect(present).toHaveBeenCalledTimes(1);
      expect(sheet.current.stop).toBe(MAP_SHEET_HALF_STOP);
    });

    it('keeps a stop requested while covered when the cover goes', () => {
      const { present, sheet, settle, cover, uncover } = coverable();
      cover();
      act(() => sheet.current.request(MAP_SHEET_PEEK_STOP));
      settle(MAP_SHEET_FULL_STOP);
      uncover();
      expect(present.mock.calls).toEqual([[MAP_SHEET_PEEK_STOP], [MAP_SHEET_PEEK_STOP]]);
      expect(sheet.current.stop).toBe(MAP_SHEET_PEEK_STOP);
    });

    vaultIt('is presented again for no cover that left it where it was', () => {
      const { present, cover, uncover } = coverable(MAP_SHEET_FULL_STOP);
      cover();
      uncover();
      uncover();
      expect(present).not.toHaveBeenCalled();
    });

    vaultIt('takes the stop of each cover, not of the first', () => {
      const { present, settle, cover, uncover } = coverable();
      cover();
      uncover();
      settle(MAP_SHEET_PEEK_STOP);
      cover();
      settle(MAP_SHEET_FULL_STOP);
      uncover();
      expect(present.mock.calls).toEqual([[MAP_SHEET_PEEK_STOP]]);
    });

    vaultIt('stays away under a tool and returns to the stop the tool found', () => {
      const { present, sheet, settle, cover, uncover } = coverable();
      act(() => sheet.current.enterTool());
      cover();
      settle(MAP_SHEET_FULL_STOP);
      uncover();
      expect(present.mock.calls).toEqual([[null]]);
      act(() => sheet.current.leaveTool());
      expect(present).toHaveBeenLastCalledWith(MAP_SHEET_HALF_STOP);
    });

    vaultIt('starts a second screen on the subject with no cover of the first', () => {
      const { settle, cover } = coverable();
      cover();
      const above = jest.fn();
      renderHook(() => useMapSheetStop(KEY, above));
      settle(MAP_SHEET_FULL_STOP);
      renderHook(() => useMapSheetCover(KEY, false));
      expect(above).not.toHaveBeenCalled();
    });
  });

  describe('lowerToMap', () => {
    it('lowers a sheet over the whole map to Half, and leaves one that shows the map', () => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(KEY, present));
      expect(result.current.lowerToMap()).toBe(false);
      act(() => result.current.onDetentChanged({ index: MAP_SHEET_FULL_STOP, isStable: true }));
      act(() => expect(result.current.lowerToMap()).toBe(true));
      expect(present.mock.calls).toEqual([[MAP_SHEET_HALF_STOP]]);
    });
  });

  describe('MapSheetHandle', () => {
    function element() {
      return screen.getByTestId('map-sheet-handle');
    }

    vaultIt('reads the stop as an adjustable value named for what it sizes', async () => {
      await render(<MapSheetHandle sheetKey={KEY} drawn />);
      expect(element().props.accessibilityRole).toBe('adjustable');
      expect(element().props.accessibilityLabel).toBe('Map and details size');
      expect(element().props.accessibilityValue).toEqual({ text: 'Half' });
    });

    it('moves the sheet once per increment and once per decrement', async () => {
      const present = jest.fn();
      renderHook(() => useMapSheetStop(KEY, present));
      await render(<MapSheetHandle sheetKey={KEY} drawn />);
      fireEvent(element(), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
      expect(present).toHaveBeenCalledTimes(1);
      expect(present).toHaveBeenLastCalledWith(MAP_SHEET_FULL_STOP);
      expect(element().props.accessibilityValue).toEqual({ text: 'Full' });
      fireEvent(element(), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
      expect(present).toHaveBeenCalledTimes(2);
      expect(present).toHaveBeenLastCalledWith(MAP_SHEET_HALF_STOP);
    });

    vaultIt('asks for nothing on an increment at Full', async () => {
      const present = jest.fn();
      const screenHook = renderHook(() => useMapSheetStop(KEY, present));
      act(() => screenHook.result.current.onDetentChanged({ index: 2, isStable: true }));
      await render(<MapSheetHandle sheetKey={KEY} drawn />);
      fireEvent(element(), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
      expect(present).not.toHaveBeenCalled();
    });

    vaultIt('steps up on a tap and wraps Full to Peek', async () => {
      const present = jest.fn();
      const screenHook = renderHook(() => useMapSheetStop(KEY, present));
      act(() => screenHook.result.current.onDetentChanged({ index: 2, isStable: true }));
      await render(<MapSheetHandle sheetKey={KEY} drawn />);
      fireEvent.press(element());
      expect(present).toHaveBeenCalledWith(MAP_SHEET_PEEK_STOP);
    });

    it('steps nothing when the sheet reports it is moving between the touch landing and lifting', async () => {
      const present = jest.fn();
      const screenHook = renderHook(() => useMapSheetStop(KEY, present));
      await render(<MapSheetHandle sheetKey={KEY} drawn />);
      fireEvent(element(), 'pressIn');
      act(() => screenHook.result.current.onDetentChanged({ index: 1, isStable: false }));
      fireEvent.press(element());
      expect(present).not.toHaveBeenCalled();
    });

    it('steps up on a plain tap, and again on the next tap after a drag', async () => {
      const present = jest.fn();
      const screenHook = renderHook(() => useMapSheetStop(KEY, present));
      await render(<MapSheetHandle sheetKey={KEY} drawn />);
      fireEvent(element(), 'pressIn');
      act(() => screenHook.result.current.onDetentChanged({ index: 1, isStable: false }));
      fireEvent.press(element());
      fireEvent(element(), 'pressIn');
      fireEvent.press(element());
      expect(present).toHaveBeenCalledTimes(1);
      expect(present).toHaveBeenCalledWith(MAP_SHEET_FULL_STOP);
    });

    it('ignores a moving detent that arrives with no press in progress', async () => {
      const present = jest.fn();
      const screenHook = renderHook(() => useMapSheetStop(KEY, present));
      await render(<MapSheetHandle sheetKey={KEY} drawn />);
      act(() => screenHook.result.current.onDetentChanged({ index: 1, isStable: false }));
      fireEvent(element(), 'pressIn');
      fireEvent.press(element());
      expect(present).toHaveBeenCalledWith(MAP_SHEET_FULL_STOP);
    });

    vaultIt('draws the bar only where the platform draws no grabber of its own', async () => {
      await render(<MapSheetHandle sheetKey={KEY} drawn={false} />);
      expect(screen.queryByTestId('map-sheet-handle-bar')).toBeNull();
      expect(element().props.accessibilityRole).toBe('adjustable');
    });
  });

  describe('the map covered at tablet width', () => {
    const tablet = { width: 1024, height: 1366, topInset: 24, bottomInset: 20 };

    vaultIt('covers no height, since the data is a side panel and not a sheet', () => {
      for (const [os, version] of [
        ['ios', '26.2'],
        ['android', 35],
      ] as const) {
        expect(mapSheetCoveredHeight(os, version, tablet, MAP_SHEET_HALF_STOP)).toBe(0);
      }
    });

    vaultIt(
      'covers the panel at the leading edge, the left or the right by layout direction',
      () => {
        expect(mapSheetCoveredSides(tablet, false)).toEqual({ left: 400, right: 0 });
        expect(mapSheetCoveredSides(tablet, true)).toEqual({ left: 0, right: 400 });
      }
    );

    vaultIt('covers neither side on a phone, upright or on its side', () => {
      expect(mapSheetCoveredSides({ width: 430, height: 932 }, false)).toEqual({
        left: 0,
        right: 0,
      });
      expect(mapSheetCoveredSides({ width: 956, height: 440 }, false)).toEqual({
        left: 0,
        right: 0,
      });
    });
  });
});

/**
 * Scenario: a window that docks the data as a side panel and is taller than it is wide leaves the
 * page a tall, narrow clear area beside a card as wide as the window.
 *
 * Expected behaviour: that window takes the panel class of 3D angle, and every other window,
 * a landscape one with the panel included, takes the sheet class.
 */
describe('terrainPoseWindowClass', () => {
  const window = (width: number, height: number, topInset = 24) => ({
    width,
    height,
    topInset,
    bottomInset: 0,
  });

  it('is panel for a portrait window with the side panel', () => {
    expect(terrainPoseWindowClass(window(707, 823, 32))).toBe('panel');
    expect(terrainPoseWindowClass(window(800, 1280))).toBe('panel');
  });

  it('is sheet for a phone, upright or on its side, and for a landscape window with the panel', () => {
    expect(terrainPoseWindowClass(window(411, 905, 46))).toBe('sheet');
    expect(terrainPoseWindowClass(window(905, 411, 24))).toBe('sheet');
    expect(terrainPoseWindowClass(window(1280, 800))).toBe('sheet');
  });

  it('is sheet where the page is as wide as it is tall, and panel one dp taller', () => {
    // 1000 dp wide: panel 400, control column 64, so the clear width is 536; the clear height is
    // the window's less its top inset of 24 and the header bar of 56.
    expect(terrainPoseWindowClass(window(1000, 80 + 536))).toBe('sheet');
    expect(terrainPoseWindowClass(window(1000, 80 + 537))).toBe('panel');
  });
});

/**
 * Scenario: at Full the card leaves only a strip of map above it, and the header and the map's
 * buttons floating there covered the card's top line, so the athlete could not take hold of it to
 * bring it down.
 *
 * Expected behaviour: Peek and Half put the map first and Full puts the card first. At Full the
 * card's top edge sits at or below the header's bottom, the header keeps back and the title on an
 * opaque bar and drops its actions, and the map's buttons and credit go away, coming back at Half.
 */
describe('the screen at each stop', () => {
  const ANDROID_BAR = 56;
  const IOS_BAR = 44;

  it('puts the map first at Peek and Half, and the card first at Full', () => {
    expect(mapSheetMode(MAP_SHEET_PEEK_STOP)).toBe('map');
    expect(mapSheetMode(MAP_SHEET_HALF_STOP)).toBe('map');
    expect(mapSheetMode(MAP_SHEET_FULL_STOP)).toBe('card');
  });

  describe('the layers while the sheet moves', () => {
    it('is fully shown at or below Half, gone at Full, and linear between', () => {
      expect(mapChromeOpacity(0, 0.5)).toBe(1);
      expect(mapChromeOpacity(0.5, 0.5)).toBe(1);
      expect(mapChromeOpacity(0.75, 0.5)).toBeCloseTo(0.5);
      expect(mapChromeOpacity(0.9, 0.6)).toBeCloseTo(0.25);
      expect(mapChromeOpacity(1, 0.5)).toBe(0);
    });

    it('places Half between Peek and Full by the map each leaves visible', () => {
      const window = { width: 390, height: 844, topInset: 24, bottomInset: 24 };
      const [peek, half, full] = sheetStops('android', 35, window).visibleMap;
      expect(mapSheetHalfSlide('android', 35, window)).toBeCloseTo((peek - half) / (peek - full));
      expect(mapSheetHalfSlide('android', 35, { ...window, height: 0 })).toBe(0.5);
    });
  });

  it("keeps the card's top line clear of the header at Full, under any status bar", () => {
    for (const topInset of [0, 24, 48]) {
      for (const height of [667, 844, 915]) {
        const window = { width: 390, height, topInset, bottomInset: 24 };
        expect(sheetStops('android', 35, window).visibleMap[2]).toBeGreaterThanOrEqual(
          topInset + ANDROID_BAR - 0.5
        );
      }
    }
    for (const window of [
      { width: 440, height: 956, topInset: 62, bottomInset: 34 },
      { width: 402, height: 874, topInset: 62, bottomInset: 34 },
      { width: 375, height: 667, topInset: 20, bottomInset: 0 },
    ]) {
      expect(sheetStops('ios', '26.2', window).visibleMap[2]).toBeGreaterThanOrEqual(
        window.topInset + IOS_BAR - 0.5
      );
    }
  });

  it('keeps the map strip free of a title bar at Full, with back and no actions', () => {
    const back = () => 'back';
    const atRest = {
      ...overMapHeaderOptions({ title: 'Harbour loop', isDark: false }),
      headerLeft: back,
      headerRight: () => 'menu',
    };
    expect(mapSheetHeaderOptions(atRest, 'map')).toBe(atRest);

    const atFull = mapSheetHeaderOptions(atRest, 'card');
    expect(atFull.headerRight?.()).toBeNull();
    expect('headerLeft' in atFull && atFull.headerLeft).toBe(back);
    expect(atFull.headerTransparent).toBe(true);
    expect(atFull.headerStyle.backgroundColor).toBe('transparent');
    expect(atFull.headerTitle).toBe('');
  });

  describe('the credit on the sheet', () => {
    const originalOs = Platform.OS;
    const savedWindow = Dimensions.get('window');
    beforeAll(() => {
      Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 } });
      useVariant('@/shared/app/useTheme', 1);
      useVariant('react-i18next', 1);
      useVariant('expo-router', 1);
    });
    beforeEach(() => {
      Platform.OS = 'android';
      useMapSheetCreditStore.setState({ credits: { 'route:r1': '© Test Source' } });
    });
    afterEach(() => {
      Platform.OS = originalOs;
      useMapSheetCreditStore.setState({ credits: {} });
      act(() => useMapSheetStops.setState({ sheets: {}, presenters: {} }));
    });
    afterAll(() => {
      Dimensions.set({ window: savedWindow });
    });

    function creditHidden() {
      return screen.getByTestId('map-sheet-credit', { includeHiddenElements: true }).props
        .accessibilityElementsHidden;
    }

    it('goes away at Full and comes back at Half', async () => {
      jest.useFakeTimers();
      try {
        const { result } = await renderHook(() => useMapSheetStopActions(host.key));
        await render(
          <MapSheetHostContext.Provider value={host}>
            <MapSheetHostSheet>{null}</MapSheetHostSheet>
          </MapSheetHostContext.Provider>
        );
        expect(screen.getByTestId('map-sheet-credit').props.pointerEvents).toBe('none');
        expect(creditHidden()).toBe(false);

        await act(async () => {
          result.current.onDetentChanged({ index: MAP_SHEET_FULL_STOP, isStable: true });
          jest.runAllTimers();
        });
        expect(creditHidden()).toBe(true);

        await act(async () => {
          result.current.onDetentChanged({ index: MAP_SHEET_HALF_STOP, isStable: true });
          jest.runAllTimers();
        });
        expect(creditHidden()).toBe(false);
      } finally {
        jest.useRealTimers();
      }
    });

    it('fades with the sheet mid-drag and settles to the stop it reports', async () => {
      jest.useFakeTimers();
      try {
        const actions = await renderHook(() => useMapSheetStopActions(host.key));
        const fade = await renderHook(() => useMapChromeFade(host.key));
        const opacity = () =>
          (fade.result.current.opacity as unknown as { __getValue(): number }).__getValue();
        const half = mapSheetHalfSlide('android', Platform.Version, {
          width: 390,
          height: 844,
          topInset: 0,
          bottomInset: 0,
        });
        const mid = (half + 1) / 2;

        await act(async () => {
          actions.result.current.onDetentChanged({ index: MAP_SHEET_HALF_STOP, isStable: true });
        });
        expect(opacity()).toBe(1);

        await act(async () => actions.result.current.onSlide({ offset: mid }));
        expect(opacity()).toBeCloseTo(0.5, 1);

        await act(async () => actions.result.current.onSlide({ offset: 1 }));
        expect(opacity()).toBe(0);
        expect(fade.result.current.pointerEvents).toBe('none');

        await act(async () => {
          actions.result.current.onDetentChanged({ index: MAP_SHEET_HALF_STOP, isStable: true });
        });
        await act(async () => {
          jest.advanceTimersByTime(1000);
        });
        expect(fade.result.current.pointerEvents).toBe('box-none');
        expect(useMapSheetStops.getState().slides[host.key]).toBeUndefined();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});

describe('the credit beside the handle', () => {
  const originalOs = Platform.OS;
  beforeAll(() => {
    useVariant('@/shared/app/useTheme', 1);
    useVariant('react-i18next', 1);
    useVariant('expo-router', 1);
  });
  beforeEach(() => {
    Platform.OS = 'android';
    useMapSheetCreditStore.setState({ credits: { 'route:r1': '© Test Source' } });
  });
  afterEach(() => {
    Platform.OS = originalOs;
    useMapSheetCreditStore.setState({ credits: {} });
  });

  function layoutCredit(height: number) {
    fireEvent(screen.getByTestId('map-attribution-text'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 156, height } },
    });
  }

  async function renderSheet() {
    await render(
      <MapSheetHostContext.Provider value={host}>
        <MapSheetHostSheet>{null}</MapSheetHostSheet>
      </MapSheetHostContext.Provider>
    );
  }

  function handleRowPaddingTop() {
    return (
      StyleSheet.flatten(screen.getByTestId('map-sheet-handle-row').props.style)?.paddingTop ?? 0
    );
  }

  it('spans the sheet less its corner radii above the grabber, with no fixed or maximum height', async () => {
    await renderSheet();
    const row = screen.getByTestId('map-sheet-handle-row');
    const box = StyleSheet.flatten(row.findByProps({ testID: 'map-sheet-credit' }).props.style);
    expect(box.start).toBe(SHEET_CORNER_RADIUS);
    expect(box.end).toBe(SHEET_CORNER_RADIUS);
    expect(box.width).toBeUndefined();
    expect(box.height).toBeUndefined();
    expect(box.maxHeight).toBeUndefined();
    expect(row.findByProps({ testID: 'map-sheet-handle' })).toBeTruthy();
  });

  it('pushes the grabber and the cards down by each line past the first', async () => {
    await renderSheet();
    layoutCredit(spacing.md + 12);
    expect(handleRowPaddingTop()).toBe(12);
    expect(
      StyleSheet.flatten(screen.getByTestId('map-sheet-credit').props.style).height
    ).toBeUndefined();
  });

  vaultIt('leaves the handle row at its height for a one-line credit', async () => {
    await renderSheet();
    layoutCredit(spacing.md);
    expect(handleRowPaddingTop()).toBe(0);
  });

  vaultIt('draws no credit line without a credit', async () => {
    useMapSheetCreditStore.setState({ credits: {} });
    await renderSheet();
    expect(screen.queryByTestId('map-attribution-text')).toBeNull();
    expect(handleRowPaddingTop()).toBe(0);
  });
});

vaultDescribe('mapSheetCreditLine', () => {
  beforeAll(() => {
    useVariant('@/shared/app/useTheme', 1);
    useVariant('react-i18next', 1);
    useVariant('expo-router', 1);
  });

  /**
   * Scenario: a detail map inside a sheet host publishes its credit while a sheet covers its foot.
   * Expected behaviour: the credit is a line inside the sheet, below the handle, and the map draws
   * no bar over its own foot; with no sheet covering the map the bar is still drawn.
   */

  describe('the credit inside a map sheet', () => {
    beforeEach(() => useMapSheetCreditStore.setState({ credits: {} }));

    it('is drawn by the sheet under its handle once the map publishes it', async () => {
      const tree = await render(
        <MapSheetHostContext.Provider value={host}>
          <AttributionOverlay
            initialAttribution="© Test Source"
            sheetKey="route:r1"
            bottomInset={300}
          />
          <MapSheetHostSheet>{null}</MapSheetHostSheet>
        </MapSheetHostContext.Provider>
      );
      expect(tree.queryByTestId('map-attribution')).toBeNull();
      const credit = tree.getByTestId('map-attribution-text');
      expect(credit.props.children).toBe('© Test Source');
      const sheet = tree.getByTestId('map-sheet');
      expect(sheet.findByProps({ testID: 'map-attribution-text' })).toBeTruthy();
    });

    it('keeps the bar over the map when no sheet covers it', async () => {
      const tree = await render(
        <AttributionOverlay
          initialAttribution="© Test Source"
          sheetKey="route:r1"
          bottomInset={0}
        />
      );
      expect(tree.getByTestId('map-attribution-text')).toBeTruthy();
      expect(useMapSheetCreditStore.getState().credits['route:r1']).toBeUndefined();
    });

    it('clears the published credit when the map unmounts', async () => {
      const tree = await render(
        <AttributionOverlay
          initialAttribution="© Test Source"
          sheetKey="route:r1"
          bottomInset={300}
        />
      );
      await act(async () => tree.unmount());
      expect(useMapSheetCreditStore.getState().credits['route:r1']).toBeUndefined();
    });
  });
});
