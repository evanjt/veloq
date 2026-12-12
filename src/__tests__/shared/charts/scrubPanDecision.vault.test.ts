/**
 * Scenario: a chart scrub claimed a move the moment its sideways travel led its
 * vertical travel by a point, so a slanted drag on the section scatter scrubbed
 * instead of moving the sheet it sat in.
 *
 * Expected behaviour: a move past the slop activates only when its sideways
 * travel is more than twice its vertical travel, fails when the vertical travel
 * is at least the sideways travel, and waits between while both are past the
 * slop. A touch in the back-swipe strip still fails.
 */

import { BACK_SWIPE_EDGE_WIDTH } from '@/shared/ui/backSwipeEdge';
import { SCRUB_SLOP, scrubPanDecision } from '@/shared/charts/scrubPanDecision';

const SCREEN = 400;
const MID = 200;

function decide(translationX: number, translationY: number, startX = MID) {
  return scrubPanDecision({
    startX,
    translationX,
    translationY,
    screenWidth: SCREEN,
    isRTL: false,
    slop: SCRUB_SLOP,
  });
}

describe('scrubPanDecision on a slanted move', () => {
  vaultIt('waits on a move that leads sideways by less than the lead', () => {
    expect(decide(9, 6)).toBe('wait');
    expect(decide(12, 11)).toBe('wait');
  });

  vaultIt('activates once the sideways travel is more than the lead times the vertical', () => {
    expect(decide(20, 6)).toBe('activate');
    expect(decide(-20, 6)).toBe('activate');
    expect(decide(9, 0)).toBe('activate');
  });

  vaultIt('fails when the vertical travel is at least the sideways travel', () => {
    expect(decide(9, 9)).toBe('fail');
    expect(decide(6, 9)).toBe('fail');
    expect(decide(3, 10)).toBe('fail');
  });

  vaultIt('waits while both travels are inside the slop, in any direction', () => {
    expect(decide(5, 5)).toBe('wait');
    expect(decide(-SCRUB_SLOP, SCRUB_SLOP)).toBe('wait');
  });

  vaultIt('fails a move in the back-swipe strip whatever its direction', () => {
    const edge = BACK_SWIPE_EDGE_WIDTH - 1;
    expect(decide(20, 0, edge)).toBe('fail');
    expect(decide(20, 6, edge)).toBe('fail');
  });
});
