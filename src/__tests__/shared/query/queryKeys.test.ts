import { queryKeys } from '@/shared/query/queryKeys';

describe('activity query keys', () => {
  it('keys the feed on the athlete alone', () => {
    expect(queryKeys.activities.infinite.byAthlete('i1')).toEqual(['activities-infinite', 'i1']);
    expect(queryKeys.activities.infinite.byAthlete('i2')).not.toEqual(
      queryKeys.activities.infinite.byAthlete('i1')
    );
  });

  it('matches the partial key used to invalidate every window', () => {
    expect(queryKeys.activities.infinite.byAthlete('i1').slice(0, 1)).toEqual(
      queryKeys.activities.infinite.all
    );
  });
});
