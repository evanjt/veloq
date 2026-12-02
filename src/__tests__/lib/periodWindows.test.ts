import { seasonChange } from '@/features/stats/lib/periodWindows';

describe('seasonChange', () => {
  vaultIt.each([0, 0.3, -0.3, 0.49, -0.49])(
    'prints a %s% change as 0% on the neutral rung',
    (pct) => {
      expect(seasonChange('hours', pct)).toEqual({
        text: '0%',
        trend: { direction: 'flat', verdict: 'flat' },
      });
    }
  );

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

  vaultIt('draws load, which moves with no judgement, on the neutral rung either way', () => {
    expect(seasonChange('tss', 30)).toEqual({
      text: '+30%',
      trend: { direction: 'up', verdict: 'moved' },
    });
    expect(seasonChange('tss', -30)).toEqual({
      text: '-30%',
      trend: { direction: 'down', verdict: 'moved' },
    });
  });
});
