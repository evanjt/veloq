import { seasonChange } from '@/features/stats/lib/periodWindows';

describe('seasonChange', () => {
  it('signs a rise and a fall once rounded', () => {
    expect(seasonChange('hours', 12.4)).toEqual({
      text: '+12%',
      trend: { direction: 'up', verdict: 'improved' },
    });
    expect(seasonChange('distance', -50)).toEqual({
      text: '-50%',
      trend: { direction: 'down', verdict: 'declined' },
    });
    expect(seasonChange('hours', 0.5)).toEqual({
      text: '+1%',
      trend: { direction: 'up', verdict: 'improved' },
    });
  });
});
