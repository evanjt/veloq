import { TRACK_FIT_PADDING, visibleMapInset } from '@/features/maps/lib/activityCamera';
import { mapTabFitInset } from '@/features/maps/lib/cameraPadding';
import { mapTopControlsBottom, popupBottom } from '@/features/maps/lib/filterSheet';

const PHONE = { width: 390, height: 844 };

const INSETS = { insetTop: 47, insetBottom: 34 };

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
