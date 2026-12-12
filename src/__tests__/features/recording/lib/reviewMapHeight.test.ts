/**
 * Scenario: a GPS ride's review has a map hero above a form and a footer. With the keyboard up on
 * a phone, a hero that keeps its full height leaves the form about 20 px.
 *
 * Expected behaviour: the hero collapses to a header band while the keyboard is up and returns to
 * its share of the window when it hides.
 */

import { reviewMapHeight, COLLAPSED_MAP_HEIGHT } from '@/features/recording/lib/reviewMapHeight';

describe('reviewMapHeight', () => {
  it('takes its share of the window with the keyboard down', () => {
    expect(reviewMapHeight({ windowHeight: 800, hasGps: true, keyboardUp: false })).toBe(320);
  });

  it('collapses to a header band with the keyboard up', () => {
    expect(reviewMapHeight({ windowHeight: 800, hasGps: true, keyboardUp: true })).toBe(
      COLLAPSED_MAP_HEIGHT
    );
    expect(COLLAPSED_MAP_HEIGHT).toBeLessThan(320 / 2);
  });

  it('is nothing without a GPS track', () => {
    expect(reviewMapHeight({ windowHeight: 800, hasGps: false, keyboardUp: true })).toBe(0);
    expect(reviewMapHeight({ windowHeight: 800, hasGps: false, keyboardUp: false })).toBe(0);
  });
});
