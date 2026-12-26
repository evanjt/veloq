/**
 * Milestone candidates as the engine sends them, for the suites that draw the
 * card. Whether a step is worth a card is the engine's, and its own tests hold
 * that; this makes a candidate for each step that moved, eFTP first.
 */
import type { FfiInsightCandidate } from 'veloqrs';

import type { FtpTrend, Insight, PaceTrend, TFunc } from '@/features/insights/types';
import { fitnessMilestoneInsight } from '@/features/insights/generators/fitnessMilestone';

function sourceDate(date: number | bigint | undefined, now: number): number {
  const n = date == null ? NaN : Number(date);
  if (!Number.isFinite(n) || n <= 0) return Math.floor(now / 1000);
  const seconds = n < 1e12 ? n : n / 1000;
  return seconds >= 946_684_800 ? seconds : Math.floor(now / 1000);
}

function candidate(
  key: string,
  declining: boolean,
  samples: number | undefined,
  latestDate: number | bigint | undefined,
  now: number
): FfiInsightCandidate {
  return {
    category: 'fitness_milestone',
    key,
    args: [],
    sourceDate: sourceDate(latestDate, now),
    priority: 2,
    confidence: samples != null && samples > 0 ? Math.min(1, samples / 20) : 0,
    direction: declining ? 'down' : 'up',
    verdict: declining ? 'declined' : 'improved',
    rows: [],
    history: [],
    changes: [],
  };
}

export function fitnessMilestoneCandidates(
  ftp: FtpTrend | null | undefined,
  run: PaceTrend | null | undefined,
  swim: PaceTrend | null | undefined,
  now: number = Date.now()
): FfiInsightCandidate[] {
  const found: FfiInsightCandidate[] = [];
  if (ftp?.latestFtp != null && ftp.previousFtp != null && ftp.latestFtp !== ftp.previousFtp) {
    const down = ftp.latestFtp < ftp.previousFtp;
    found.push(
      candidate(
        down ? 'fitness_milestone.eftp_down' : 'fitness_milestone.eftp_up',
        down,
        ftp.sampleCount,
        ftp.latestDate,
        now
      )
    );
  }
  for (const [pace, sport] of [
    [run, 'run'],
    [swim, 'swim'],
  ] as const) {
    if (pace?.latestPace == null || pace.previousPace == null) continue;
    if (pace.latestPace === pace.previousPace) continue;
    const down = pace.latestPace < pace.previousPace;
    found.push(
      candidate(
        `fitness_milestone.${sport}_${down ? 'down' : 'up'}`,
        down,
        pace.sampleCount,
        pace.latestDate,
        now
      )
    );
  }
  return found;
}

/** The cards the app words for those steps. */
export function fitnessMilestoneCards(
  ftp: FtpTrend | null | undefined,
  run: PaceTrend | null | undefined,
  swim: PaceTrend | null | undefined,
  now: number,
  t: TFunc,
  isMetric = true
): Insight[] {
  return fitnessMilestoneCandidates(ftp, run, swim, now).flatMap((found) => {
    const card = fitnessMilestoneInsight(found, {
      t,
      now,
      isMetric,
      sectionTrends: [],
      fitness: { ftp: ftp ?? null, runPace: run ?? null, swimPace: swim ?? null },
    });
    return card ? [card] : [];
  });
}
