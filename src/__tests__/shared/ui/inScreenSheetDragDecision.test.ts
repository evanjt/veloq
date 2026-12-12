/**
 * Scenario: a finger starts a drag on a sheet over a chart row and travels along a slant.
 * Expected behaviour: a slant the chart scrub does not claim moves the sheet; a sideways move
 * the scrub claims is left to it; a move that has not travelled past the slop waits.
 */

import { inScreenSheetDragDecision } from '@/shared/ui/inScreenSheetDrag';

const slant = (degreesFromHorizontal: number, length: number) => ({
  translationX: Math.cos((degreesFromHorizontal * Math.PI) / 180) * length,
  translationY: Math.sin((degreesFromHorizontal * Math.PI) / 180) * length,
});

describe('inScreenSheetDragDecision', () => {
  it('moves the sheet on a 30 degree drag', () => {
    expect(inScreenSheetDragDecision({ ...slant(30, 30), slop: 12 })).toBe('activate');
  });

  it('moves the sheet on a vertical drag, either way', () => {
    expect(inScreenSheetDragDecision({ translationX: 0, translationY: -13, slop: 12 })).toBe(
      'activate'
    );
    expect(inScreenSheetDragDecision({ translationX: 2, translationY: 13, slop: 12 })).toBe(
      'activate'
    );
  });

  it('leaves a flat sideways drag to the scrub', () => {
    expect(inScreenSheetDragDecision({ ...slant(10, 40), slop: 12 })).toBe('fail');
    expect(inScreenSheetDragDecision({ translationX: -30, translationY: 0, slop: 12 })).toBe(
      'fail'
    );
  });

  it('waits until the drag passes the slop', () => {
    expect(inScreenSheetDragDecision({ translationX: 5, translationY: 8, slop: 12 })).toBe('wait');
    expect(inScreenSheetDragDecision({ translationX: 0, translationY: 0, slop: 12 })).toBe('wait');
  });

  it('never activates on a path the scrub would claim, at any length', () => {
    for (let length = 1; length <= 200; length += 1) {
      const decision = inScreenSheetDragDecision({ ...slant(25, length), slop: 12 });
      expect(decision).not.toBe('activate');
    }
  });
});
