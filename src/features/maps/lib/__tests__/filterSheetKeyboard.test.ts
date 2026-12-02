import { filterSheetKeyboardLift, filterSheetMaxHeight } from '../filterSheet';

// Scenario: the Android window resizes for the keyboard, so the screen is already shorter.
// Expected behaviour: the sheet is not lifted or capped for the keyboard a second time.
describe('filterSheetKeyboardLift', () => {
  it('is zero on Android, where the window already shrinks for the keyboard', () => {
    expect(filterSheetKeyboardLift('android', 300)).toBe(0);
  });

  it('is the keyboard height on iOS, where the window keeps its size', () => {
    expect(filterSheetKeyboardLift('ios', 300)).toBe(300);
  });

  it('leaves a resized Android screen room for the raised sheet', () => {
    const resizedScreen = 780 - 300;
    const cap = filterSheetMaxHeight(resizedScreen, 24, filterSheetKeyboardLift('android', 300));
    expect(cap).toBeGreaterThan(150);
  });
});
