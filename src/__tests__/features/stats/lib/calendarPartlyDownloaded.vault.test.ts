import { RangeCoverage } from 'veloqrs';

import { calendarPartlyDownloaded } from '@/features/stats/lib/calendarPartlyDownloaded';

describe('calendarPartlyDownloaded', () => {
  it('is true when any range is not fetched', () => {
    expect(calendarPartlyDownloaded([RangeCoverage.Loaded, RangeCoverage.NotFetched])).toBe(true);
  });

  it('is false when every range is fetched', () => {
    expect(calendarPartlyDownloaded([RangeCoverage.Loaded, RangeCoverage.Loaded])).toBe(false);
  });

  it('is false for a range that is empty, and for no ranges', () => {
    expect(calendarPartlyDownloaded([RangeCoverage.Empty])).toBe(false);
    expect(calendarPartlyDownloaded([])).toBe(false);
  });
});
