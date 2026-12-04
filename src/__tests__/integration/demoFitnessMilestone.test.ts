/**
 * Scenario: the demo athlete's daily power estimate never moved by the
 * milestone gate inside the trend window, so the fitness milestone card and
 * its sheet could not be seen in demo mode.
 *
 * Expected behaviour: the newest demo day's cycling estimate sits at least
 * the milestone gate above the one the trend compares against, and the
 * milestone generator turns that pair into an FTP milestone.
 */

import { fixtures } from '@/shared/demo/activity/activities';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { INSIGHTS_CONFIG } from '@/features/insights/lib/config';
import type { FtpTrend } from '@/features/insights/types';

const TREND_LOOKBACK_DAYS = 30;
const DAY_MS = 86_400_000;

function cyclingEftp(day: { sportInfo?: { type: string; eftp?: number }[] }): number {
  return day.sportInfo?.find((s) => s.type === 'Ride')?.eftp ?? 0;
}

describe('the demo power estimate', () => {
  const days = [...fixtures.wellness].sort((a, b) => a.id.localeCompare(b.id));
  const latest = days[days.length - 1];
  const cutoff = new Date(Date.parse(`${latest.id}T00:00:00Z`) - TREND_LOOKBACK_DAYS * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const previous = [...days].reverse().find((d) => d.id <= cutoff)!;

  it('rises by the milestone gate across the trend window', () => {
    expect(cyclingEftp(latest) - cyclingEftp(previous)).toBeGreaterThanOrEqual(
      INSIGHTS_CONFIG.thresholds.minFtpChangeWatts
    );
  });

  it('yields an FTP milestone insight', () => {
    const trend = {
      latestFtp: cyclingEftp(latest),
      previousFtp: cyclingEftp(previous),
      deltaWatts: cyclingEftp(latest) - cyclingEftp(previous),
      latestDate: Date.parse(`${latest.id}T00:00:00Z`) / 1000,
      previousDate: Date.parse(`${previous.id}T00:00:00Z`) / 1000,
      history: [],
      sampleCount: TREND_LOOKBACK_DAYS,
    } as unknown as FtpTrend;
    const ids = generateFitnessMilestoneInsights(trend, null, null, Date.now(), (k) => k).map(
      (i) => i.id
    );
    expect(ids).toContain('fitness_milestone-ftp');
  });
});
