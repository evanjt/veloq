/**
 * Scenario: a stopped ride with one pause, read at a point inside it.
 *
 * Expected behaviour: moving seconds at an index are the stream time since the
 * first point minus the paused seconds up to that point, whatever window is saved.
 */
import { movingSecondsAtIndex } from '@/features/recording/lib/pausedTime';

const time = Array.from({ length: 100 }, (_, i) => i);
const pauses = [{ start: 30, end: 50 }];

describe('movingSecondsAtIndex', () => {
  it('reads stream time before the pause unchanged', () => {
    expect(movingSecondsAtIndex(time, pauses, 0)).toBe(0);
    expect(movingSecondsAtIndex(time, pauses, 30)).toBe(30);
  });

  it('holds still across the pause and drops its seconds after it', () => {
    expect(movingSecondsAtIndex(time, pauses, 40)).toBe(30);
    expect(movingSecondsAtIndex(time, pauses, 50)).toBe(30);
    expect(movingSecondsAtIndex(time, pauses, 99)).toBe(79);
  });

  it('measures from the first point when the stream does not start at zero', () => {
    expect(movingSecondsAtIndex([10, 11, 12], [], 2)).toBe(2);
  });
});
