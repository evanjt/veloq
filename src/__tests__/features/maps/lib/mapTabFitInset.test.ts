import { TRACK_FIT_PADDING, visibleMapInset } from '@/features/maps/lib/activityCamera';
import { mapTabFitInset } from '@/features/maps/lib/cameraPadding';
import { mapTopControlsBottom, popupBottom } from '@/features/maps/lib/filterSheet';
import { buildFitBoundsScript } from '@/features/maps/lib/htmlBuilders/mapSurface';

const PHONE = { width: 390, height: 844 };

const INSETS = { insetTop: 47, insetBottom: 34 };

const bounds = { sw: [7.2, 46.1] as [number, number], ne: [7.4, 46.3] as [number, number] };

/**
 * Scenario: the map tab fits a section or an activity to the part of the map its sheet and popup
 * leave uncovered.
 *
 * Expected behaviour: the bottom padding reserves the popup's floor, which stands on the sheet, plus
 * the popup's height, so the fitted geometry clears both. The padding follows the sheet's height.
 */

describe('mapTabFitInset', () => {
  it('reserves the popup floor and the popup height at the bottom for a short sheet', () => {
    const inset = mapTabFitInset({
      ...PHONE,
      ...INSETS,
      sheetHeight: 120,
      popupHeight: 200,
    });

    expect(inset.bottom).toBe(popupBottom(120, INSETS.insetBottom) + 200 + TRACK_FIT_PADDING);
    expect(inset.top).toBe(mapTopControlsBottom(INSETS.insetTop) + TRACK_FIT_PADDING);
  });

  it('raises the bottom padding by the height a tall sheet lifts the popup floor', () => {
    const short = mapTabFitInset({ ...PHONE, ...INSETS, sheetHeight: 120, popupHeight: 0 });
    const tall = mapTabFitInset({ ...PHONE, ...INSETS, sheetHeight: 160, popupHeight: 0 });

    expect(tall.bottom - short.bottom).toBe(160 - 120);
  });

  it('keeps at least a third of the map visible when the covers take more than that', () => {
    const inset = mapTabFitInset({
      ...PHONE,
      ...INSETS,
      sheetHeight: 500,
      popupHeight: 400,
    });

    const visible = PHONE.height - inset.top - inset.bottom;
    expect(visible).toBeGreaterThanOrEqual(Math.floor(PHONE.height / 3) - 1);
  });

  it('pads the sheet floor alone when no popup is open', () => {
    const inset = mapTabFitInset({ ...PHONE, ...INSETS, sheetHeight: 120, popupHeight: 0 });

    expect(inset.bottom).toBe(popupBottom(120, INSETS.insetBottom) + TRACK_FIT_PADDING);
  });
});

describe('visibleMapInset at a half-height sheet', () => {
  it('keeps the fit above the sheet and below the header, with room between', () => {
    const inset = visibleMapInset({
      width: 411,
      height: 905,
      coveredTop: 102,
      coveredBottom: 588,
      coveredRight: 64,
    });

    expect(inset.bottom).toBeGreaterThanOrEqual(588);
    expect(inset.top).toBeGreaterThanOrEqual(102);
    expect(905 - inset.top - inset.bottom).toBeGreaterThan(0);
  });
});

vaultDescribe('visibleMapInset', () => {
  /**
   * Scenario: the hero's name and stats, the control column and the header each cover part of a map.
   * Expected behaviour: a fitted track lands in the part left visible, and the fit script carries
   * that per-edge padding.
   */

  describe('visibleMapInset', () => {
    it('keeps the track above what covers the bottom, and not under the column', () => {
      const inset = visibleMapInset({
        width: 400,
        height: 600,
        coveredBottom: 200,
        coveredRight: 56,
      });

      expect(inset.bottom).toBeGreaterThanOrEqual(200);
      expect(inset.top).toBeLessThan(200);
      expect(inset.right).toBeGreaterThanOrEqual(56);
      expect(inset.left).toBe(TRACK_FIT_PADDING);
    });

    it('keeps the track beside a panel docked on the left', () => {
      const inset = visibleMapInset({ width: 1024, height: 1366, coveredLeft: 400 });

      expect(inset.left).toBe(400 + TRACK_FIT_PADDING);
      expect(inset.right).toBe(TRACK_FIT_PADDING);
    });

    it('is the plain margin on every edge when nothing covers the map', () => {
      expect(visibleMapInset({ width: 400, height: 600 })).toEqual({
        top: TRACK_FIT_PADDING,
        right: TRACK_FIT_PADDING,
        bottom: TRACK_FIT_PADDING,
        left: TRACK_FIT_PADDING,
      });
    });

    it('takes a margin other than the track default', () => {
      const inset = visibleMapInset({ width: 400, height: 600, coveredTop: 90, margin: 80 });

      expect(inset.top).toBeGreaterThanOrEqual(90);
      expect(inset.left).toBe(80);
    });

    it('leaves room to draw when the covers would take the whole map', () => {
      const inset = visibleMapInset({
        width: 300,
        height: 240,
        coveredTop: 100,
        coveredBottom: 200,
        coveredRight: 280,
      });

      expect(240 - inset.top - inset.bottom).toBeGreaterThan(0);
      expect(300 - inset.left - inset.right).toBeGreaterThan(0);
      expect(inset.bottom).toBeGreaterThan(inset.top);
    });

    it('never returns a negative edge for a map that has not been measured', () => {
      const inset = visibleMapInset({ width: 0, height: 0, coveredBottom: 120 });

      for (const edge of Object.values(inset)) expect(edge).toBeGreaterThanOrEqual(0);
    });
  });

  describe('the fit script for one cover', () => {
    it('carries the per-edge padding', () => {
      const inset = visibleMapInset({
        width: 400,
        height: 600,
        coveredBottom: 200,
        coveredRight: 56,
      });

      expect(buildFitBoundsScript(bounds, inset)).toContain(`padding: ${JSON.stringify(inset)}`);
    });
  });

  it('keeps the geometry clear of the control column at the right edge', () => {
    const clear = mapTabFitInset({ ...PHONE, ...INSETS, sheetHeight: 120, popupHeight: 0 });
    const withColumn = mapTabFitInset({
      ...PHONE,
      ...INSETS,
      sheetHeight: 120,
      popupHeight: 0,
      coveredRight: 52,
    });
    expect(withColumn.right).toBe(clear.right + 52);
    expect(withColumn.left).toBe(clear.left);
  });
});
