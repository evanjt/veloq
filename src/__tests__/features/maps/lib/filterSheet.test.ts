import { spacing } from '@/theme';
import {
  filterSheetMaxHeight,
  mapControlColumnBottom,
  filterSheetKeyboardLift,
  filterSheetPadding,
} from '@/features/maps/lib/filterSheet';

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
