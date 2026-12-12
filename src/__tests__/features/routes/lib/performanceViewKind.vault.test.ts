import {
  performanceViewKind,
  showsDirectionRow,
  visibleAttempts,
} from '@/features/routes/lib/performancePanel';

describe('performanceViewKind', () => {
  vaultIt.each([0, 1, 2])('reads %i counted attempts as rows', (count) => {
    expect(performanceViewKind(count)).toBe('rows');
  });

  vaultIt.each([3, 4, 50])('reads %i counted attempts as a plot', (count) => {
    expect(performanceViewKind(count)).toBe('plot');
  });
});

describe('showsDirectionRow', () => {
  vaultIt('draws only when both directions have attempts', () => {
    expect(showsDirectionRow(12, 0)).toBe(false);
    expect(showsDirectionRow(0, 5)).toBe(false);
    expect(showsDirectionRow(12, 3)).toBe(true);
  });
});

describe('visibleAttempts', () => {
  const points = Array.from({ length: 10 }, (_, i) => ({
    id: `p${i}`,
    outsideDistanceBand: i < 3,
  }));

  vaultIt('holds back attempts at other distances until the toggle is on', () => {
    expect(visibleAttempts(points as never, false)).toHaveLength(7);
    expect(visibleAttempts(points as never, true)).toHaveLength(10);
  });
});
