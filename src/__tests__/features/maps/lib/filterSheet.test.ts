import { controlHeight, spacing } from '@/theme';
import {
  filterSheetBodyTakesDrag,
  filterSheetMaxHeight,
  filterSheetStops,
  mapControlColumnBottom,
  mapTopControlsBottom,
  popupBottom,
  popupMaxHeight,
  filterSheetKeyboardLift,
  filterSheetPadding,
  filterSheetDefaultLoweredHeight,
} from '@/features/maps/lib/filterSheet';
import {
  inScreenSheetDragHeight,
  inScreenSheetExpandedAfterDrag,
  inScreenSheetSettleHeight,
} from '@/shared/ui/inScreenSheetDrag';

vaultDescribe('filterSheet', () => {
  vaultDescribe('inScreenSheetExpandedAfterDrag', () => {
    it('opens on a drag up past the distance threshold and closes on one down', () => {
      expect(inScreenSheetExpandedAfterDrag(false, -40, 0)).toBe(true);
      expect(inScreenSheetExpandedAfterDrag(true, 40, 0)).toBe(false);
    });

    it('opens or closes on a short fast flick', () => {
      expect(inScreenSheetExpandedAfterDrag(false, -8, -900)).toBe(true);
      expect(inScreenSheetExpandedAfterDrag(true, 8, 900)).toBe(false);
    });

    it('stays where it was on a short slow drag', () => {
      expect(inScreenSheetExpandedAfterDrag(false, -8, -100)).toBe(false);
      expect(inScreenSheetExpandedAfterDrag(true, 8, 100)).toBe(true);
    });

    it('holds at the threshold itself', () => {
      expect(inScreenSheetExpandedAfterDrag(false, -24, 0)).toBe(false);
      expect(inScreenSheetExpandedAfterDrag(false, -25, 0)).toBe(true);
    });

    it('ignores a drag further in the direction it already sits', () => {
      expect(inScreenSheetExpandedAfterDrag(true, -200, -2000)).toBe(true);
      expect(inScreenSheetExpandedAfterDrag(false, 200, 2000)).toBe(false);
    });

    it('follows the fling when distance and velocity disagree', () => {
      expect(inScreenSheetExpandedAfterDrag(false, -40, 900)).toBe(false);
      expect(inScreenSheetExpandedAfterDrag(true, 40, -900)).toBe(true);
    });
  });

  vaultDescribe('inScreenSheetDragHeight', () => {
    it('follows the finger between the two stops', () => {
      expect(inScreenSheetDragHeight(200, -80, 200, 500)).toBe(280);
      expect(inScreenSheetDragHeight(500, 120, 200, 500)).toBe(380);
    });

    it('stays at the start height until the finger moves', () => {
      expect(inScreenSheetDragHeight(200, 0, 200, 500)).toBe(200);
      expect(inScreenSheetDragHeight(500, 0, 200, 500)).toBe(500);
    });

    it('stops at the raised height on a drag up past it', () => {
      expect(inScreenSheetDragHeight(200, -400, 200, 500)).toBe(500);
    });

    it('stops at the lowered height on a drag down past it', () => {
      expect(inScreenSheetDragHeight(500, 400, 200, 500)).toBe(200);
      expect(inScreenSheetDragHeight(200, 60, 200, 500)).toBe(200);
    });
  });

  vaultDescribe('inScreenSheetSettleHeight', () => {
    it('rises on a slow drag up past the threshold', () => {
      expect(inScreenSheetSettleHeight(false, -40, -100, 200, 500)).toBe(500);
    });

    it('lowers on a fast flick down from raised, however short', () => {
      expect(inScreenSheetSettleHeight(true, 8, 900, 200, 500)).toBe(200);
    });

    it('returns to the stop it started on after a short slow drag', () => {
      expect(inScreenSheetSettleHeight(false, -8, -100, 200, 500)).toBe(200);
      expect(inScreenSheetSettleHeight(true, 8, 100, 200, 500)).toBe(500);
    });
  });

  describe('filterSheetDefaultLoweredHeight', () => {
    it('holds the lowered sheet to 112 dp at the default font', () => {
      expect(filterSheetDefaultLoweredHeight(0)).toBeLessThanOrEqual(112);
      expect(
        filterSheetStops(filterSheetDefaultLoweredHeight(0), 300, 700).lowered
      ).toBeLessThanOrEqual(112);
    });
  });

  vaultDescribe('filterSheetStops', () => {
    it('raises by the height of the rows the lowered sheet hides', () => {
      expect(filterSheetStops(200, 300, 700)).toEqual({
        lowered: 200,
        raised: 500,
      });
    });

    it('stops the raised sheet under the top controls, past which its filters scroll', () => {
      expect(filterSheetStops(200, 600, 700)).toEqual({
        lowered: 200,
        raised: 700,
      });
    });

    it('bounds no stop before the screen is measured', () => {
      expect(filterSheetStops(200, 600, undefined)).toEqual({
        lowered: 200,
        raised: 800,
      });
    });

    it('never sets the lowered stop past the bound on a screen too short for it', () => {
      expect(filterSheetStops(200, 300, 150)).toEqual({
        lowered: 150,
        raised: 150,
      });
    });
  });

  vaultDescribe('popupBottom', () => {
    it('sets a popup above the lowered sheet and its credit', () => {
      expect(popupBottom(160, 34)).toBeGreaterThan(160);
    });

    it('follows the raised sheet past where a fixed offset would sit', () => {
      expect(popupBottom(420, 34)).toBeGreaterThan(420);
      expect(popupBottom(640, 34)).toBeGreaterThan(640);
    });

    it('keeps clear of the home indicator before the sheet is measured', () => {
      expect(popupBottom(0, 34)).toBeGreaterThan(34);
      expect(popupBottom(0, 0)).toBeGreaterThan(0);
    });

    it('leaves the same gap above the sheet whatever its height', () => {
      expect(popupBottom(420, 34) - 420).toBe(popupBottom(160, 34) - 160);
    });
  });

  vaultDescribe('filterSheetMaxHeight', () => {
    it('stops the sheet at the control column bottom, so the column stays uncovered', () => {
      const top = 844 - (filterSheetMaxHeight(844, 47, 0) ?? 0);
      expect(top).toBe(mapControlColumnBottom(47));
    });

    it('counts the four controls of the column and the gaps between them', () => {
      expect(mapControlColumnBottom(47)).toBe(
        mapTopControlsBottom(47) + 3 * controlHeight.button + 2 * spacing.sm
      );
    });

    it('lifts the cap by the keyboard and keeps it under the control column', () => {
      expect(filterSheetMaxHeight(844, 47, 300)).toBe(844 - mapControlColumnBottom(47) - 300);
    });

    it('sets no bound before the screen is measured', () => {
      expect(filterSheetMaxHeight(0, 47, 0)).toBeUndefined();
    });

    it('never bounds the sheet below nothing on a screen shorter than the column', () => {
      expect(filterSheetMaxHeight(60, 47, 0)).toBe(0);
      expect(filterSheetMaxHeight(400, 47, 300)).toBe(0);
    });
  });

  vaultDescribe('filterSheetBodyTakesDrag', () => {
    it('takes a downward drag at the top of the scrolled filters', () => {
      expect(filterSheetBodyTakesDrag(0, 80)).toBe(true);
    });

    it('leaves a drag to the scroll once the filters are scrolled', () => {
      expect(filterSheetBodyTakesDrag(12, 80)).toBe(false);
    });

    it('leaves an upward drag to the scroll at the top too', () => {
      expect(filterSheetBodyTakesDrag(0, -80)).toBe(false);
    });

    it('takes nothing without a downward movement', () => {
      expect(filterSheetBodyTakesDrag(0, 0)).toBe(false);
    });
  });

  vaultDescribe('popupMaxHeight', () => {
    it('stops a popup at the foot of the top controls', () => {
      expect(popupMaxHeight(800, 200, 47)).toBe(800 - 200 - mapTopControlsBottom(47));
    });

    it('bounds nothing before the map is measured', () => {
      expect(popupMaxHeight(0, 200, 47)).toBeUndefined();
    });

    it('never goes negative when the floor is above the controls', () => {
      expect(popupMaxHeight(300, 400, 47)).toBe(0);
    });
  });
});

describe('filterSheetKeyboard', () => {
  // Scenario: the app draws edge to edge, so neither platform resizes the window for the keyboard,
  // and Android reports the keyboard without the navigation bar under it.
  // Expected behaviour: the sheet's foot meets the keyboard's top and the search field fits above it.
  describe('filterSheetKeyboardLift', () => {
    it('is the keyboard height on Android, where the window keeps its size', () => {
      expect(filterSheetKeyboardLift('android', 300, 0)).toBe(300);
    });

    it('adds the navigation bar Android leaves out of the keyboard height', () => {
      expect(filterSheetKeyboardLift('android', 349, 16)).toBe(365);
    });

    it('is the keyboard height on iOS, which already counts the home indicator', () => {
      expect(filterSheetKeyboardLift('ios', 300, 34)).toBe(300);
    });

    it('is zero with the keyboard down', () => {
      expect(filterSheetKeyboardLift('android', 0, 16)).toBe(0);
      expect(filterSheetKeyboardLift('ios', 0, 34)).toBe(0);
    });
  });

  describe('the sheet with the keyboard up', () => {
    const screen = 832;
    const insetTop = 29;

    it('stays under the control column with the keyboard down', () => {
      expect(filterSheetMaxHeight(screen, insetTop, 0)).toBe(
        screen - mapControlColumnBottom(insetTop)
      );
    });

    it('stays under the control column with the keyboard up, and the field clears the keyboard', () => {
      const lift = filterSheetKeyboardLift('android', 349, 16);
      const cap = filterSheetMaxHeight(screen, insetTop, lift) ?? 0;
      expect(cap).toBe(screen - mapControlColumnBottom(insetTop) - lift);
      expect(lift + cap).toBeLessThanOrEqual(screen - mapControlColumnBottom(insetTop));
      const handleCreditAndDetail = 100;
      const searchField = 48;
      const padding = filterSheetPadding(120, lift);
      expect(cap - handleCreditAndDetail - padding).toBeGreaterThan(searchField);
    });

    it('drops the tab bar clearance the keyboard covers', () => {
      expect(filterSheetPadding(120, 365)).toBe(spacing.sm);
      expect(filterSheetPadding(120, 0)).toBe(120 + spacing.sm);
    });
  });
});
