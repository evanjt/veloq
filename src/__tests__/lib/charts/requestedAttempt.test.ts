/**
 * Scenario: one ride crossed a section both ways, and a record press names the traversal.
 * Expected behaviour: the picked point is that direction's, never the first listed.
 */
import { pickRequestedAttempt, type ScatterChartPoint } from '@/features/routes/lib/scatterData';

function point(
  id: string,
  activityId: string,
  direction: 'forward' | 'reverse',
  isBest = false
): ScatterChartPoint {
  return { id, activityId, direction, isBest, x: 0 } as unknown as ScatterChartPoint;
}

describe('pickRequestedAttempt', () => {
  const points = [
    point('loop-f', 'loop', 'forward', true),
    point('loop-r', 'loop', 'reverse', true),
    point('other-r', 'other', 'reverse'),
  ];

  it('picks the reverse traversal of a ride that ran both ways when reverse is asked', () => {
    expect(pickRequestedAttempt(points, 'loop', 'reverse')?.id).toBe('loop-r');
  });

  it('picks the forward traversal when forward is asked', () => {
    expect(pickRequestedAttempt(points, 'loop', 'forward')?.id).toBe('loop-f');
  });

  it('prefers the rung best within the direction', () => {
    const lapped = [point('a-1', 'a', 'forward'), point('a-2', 'a', 'forward', true)];
    expect(pickRequestedAttempt(lapped, 'a', 'forward')?.id).toBe('a-2');
  });

  it('falls back to the activity in the other direction when that one is not plotted', () => {
    expect(pickRequestedAttempt(points, 'other', 'forward')?.id).toBe('other-r');
  });

  vaultIt('returns undefined for an activity not plotted', () => {
    expect(pickRequestedAttempt(points, 'missing', 'forward')).toBeUndefined();
  });
});
