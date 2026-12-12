/**
 * Scenario: the Settings row for the activity history shows the window held on the device. The
 * activity count is on the history sheet the row opens, not on the row.
 *
 * Expected behaviour: the span runs from the oldest synced day to today, in days under a year and
 * in years from 365 days; an unknown start gives no summary.
 */

import { activityHistorySummary } from '@/features/settings/lib/historySummary';

const t = (key: string, options?: Record<string, unknown>) =>
  `${key}|${JSON.stringify(options ?? {})}`;
const now = new Date('2026-11-02T12:00:00');

describe('activityHistorySummary', () => {
  it('names the span in days and nothing else', () => {
    expect(activityHistorySummary('2026-08-04', now, t as never)).toBe(
      'time.daysCount|{"count":91}'
    );
  });

  it('counts calendar days across a clock change that gains an hour', () => {
    const springNow = new Date(2026, 3, 3, 12);

    expect(activityHistorySummary('2026-03-25', springNow, t as never)).toBe(
      'time.daysCount|{"count":10}'
    );
  });

  vaultIt('names the span in years from 365 days', () => {
    const out = activityHistorySummary('2024-11-02', now, t as never);

    expect(out).toContain('time.yearsCount');
  });

  vaultIt('is empty when the oldest day is not known', () => {
    expect(activityHistorySummary('', now, t as never)).toBe('');
  });

  it('counts a start in the future as zero days rather than a negative span', () => {
    expect(activityHistorySummary('2026-12-01', now, t as never)).toBe(
      'time.daysCount|{"count":0}'
    );
  });
});
