import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { FfiHoldCause } from 'veloqrs';

import { BackgroundJobsActivityBar } from '@/features/settings/components/BackgroundJobsActivityBar';
import type { BackgroundJob } from '@/features/settings/hooks/useBackgroundJobs';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { formatClockOrDate } from '@/shared/format/format';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const mockRetryDownloadsNow = jest.fn();
jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    elevation: { retryDownloadsNow: () => mockRetryDownloadsNow() },
  })
);

const mockUseBackgroundJobs = jest.fn();
jest.mock('@/features/settings/hooks/useBackgroundJobs', () => ({
  useBackgroundJobs: () => mockUseBackgroundJobs(),
}));

function job(id: BackgroundJob['id'], over: Partial<BackgroundJob> = {}): BackgroundJob {
  return {
    id,
    state: 'idle',
    completed: 0,
    total: 0,
    percent: null,
    remaining: 0,
    phase: null,
    resumesAt: null,
    held: null,
    pacedDays: null,
    stagedHistory: null,
    lastRun: null,
    ...over,
  };
}

const finishedRun = {
  finishedAt: Date.now() - 60_000,
  outcome: 'complete',
  handled: 5,
  added: 0,
  changed: 0,
  retired: 0,
  failed: 0,
};

describe('BackgroundJobsActivityBar', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(async () => {
    await changeLanguage('en-GB');
  });

  vaultIt('says all jobs are done when none runs or owes work and none has run', async () => {
    mockUseBackgroundJobs.mockReturnValue([job('detection'), job('streamBackfill')]);
    const tree = await render(<BackgroundJobsActivityBar />);
    expect(tree.getByTestId('background-jobs-empty')).toHaveTextContent('All background jobs done');
    expect(tree.queryByTestId('background-jobs-activity-toggle')).toBeNull();
  });

  vaultIt(
    'lists each running or owed job open, with its progress and a status colour',
    async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('detection', { state: 'running', completed: 4, total: 12 }),
        job('elevationBackfill', { state: 'complete', lastRun: finishedRun }),
        job('cutover', { remaining: 1 }),
        job('streamBackfill', { remaining: 8 }),
      ]);
      const tree = await render(<BackgroundJobsActivityBar />);

      expect(tree.getByTestId('background-job-detection-detail').props.children).toBe('4 of 12');
      expect(tree.getByTestId('background-job-cutover')).toBeTruthy();
      expect(tree.getByTestId('background-job-streamBackfill')).toBeTruthy();
      expect(tree.getByTestId('background-job-detection-status')).toHaveTextContent('Running');
      // The finished job is history, folded until the athlete opens it.
      expect(tree.queryByTestId('background-job-elevationBackfill')).toBeNull();
      await fireEvent.press(tree.getByTestId('background-jobs-activity-toggle'));
      expect(tree.getByTestId('background-job-elevationBackfill-status')).toHaveTextContent(
        'Finished'
      );
    }
  );

  vaultIt('draws running, finished, waiting and stopped jobs in four different inks', async () => {
    mockUseBackgroundJobs.mockReturnValue([
      job('detection', { state: 'running' }),
      job('elevationBackfill', { state: 'waiting', remaining: 3 }),
      job('streamBackfill', { remaining: 2, lastRun: { ...finishedRun, outcome: 'failed' } }),
      job('cutover', { state: 'complete', lastRun: finishedRun }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);
    await fireEvent.press(tree.getByTestId('background-jobs-activity-toggle'));

    const ink = (id: string) =>
      StyleSheet.flatten(
        tree.getByTestId(`background-job-${id}-status`).findByType(Text).props.style
      ).color;
    const inks = ['detection', 'elevationBackfill', 'streamBackfill', 'cutover'].map(ink);
    expect(new Set(inks).size).toBe(4);
    expect(tree.getByTestId('background-job-streamBackfill-status')).toHaveTextContent(
      'Stopped early'
    );
  });

  vaultIt('moves a finished job from the open list into the folded history', async () => {
    mockUseBackgroundJobs.mockReturnValue([job('detection', { state: 'running' })]);
    const tree = await render(<BackgroundJobsActivityBar />);
    expect(tree.getByTestId('background-job-detection')).toBeTruthy();
    expect(tree.queryByTestId('background-jobs-activity-toggle')).toBeNull();

    mockUseBackgroundJobs.mockReturnValue([
      job('detection', { state: 'complete', lastRun: finishedRun }),
    ]);
    await tree.rerender(<BackgroundJobsActivityBar />);
    expect(tree.queryByTestId('background-job-detection')).toBeNull();
    expect(tree.getByTestId('background-jobs-activity-toggle')).toBeTruthy();
  });

  vaultIt('shows translated cutover and detection phases in the active locale', async () => {
    await changeLanguage('de-DE');
    mockUseBackgroundJobs.mockReturnValue([
      job('cutover', { state: 'running', phase: 'draining' }),
      job('detection', { state: 'running', phase: 'analyzing', percent: 40 }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);

    expect(tree.getByTestId('background-job-cutover-detail').props.children).toBe(
      'Katalog vorbereiten'
    );
    expect(tree.getByTestId('background-job-detection-detail')).toHaveTextContent(
      'Aktivitäten analysieren · 40 %'
    );
  });

  vaultIt('shows an unknown engine phase without a translation', async () => {
    mockUseBackgroundJobs.mockReturnValue([
      job('cutover', { state: 'running', phase: 'new_phase' }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);

    expect(tree.getByTestId('background-job-cutover-detail').props.children).toBe('new_phase');
  });

  /**
   * Scenario: the library owes more activities than the daily allowance draws in
   * one day, so the download is paced on intervals.icu's caps and takes days.
   *
   * Expected behaviour: the resting row names the pacing beside its count and
   * the days it takes, so the athlete is not left to read a slow count as a
   * stuck app.
   */
  vaultIt(
    'says a resting download is paced on intervals.icu caps, with the days it takes',
    async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('streamBackfill', { remaining: 1400, pacedDays: 3 }),
      ]);
      const tree = await render(<BackgroundJobsActivityBar />);

      expect(tree.getByTestId('background-job-streamBackfill-detail').props.children).toBe(
        "1400 activities · At least 3 days to finish, because of intervals.icu's daily limit"
      );
    }
  );

  /**
   * Scenario: the cut was promoted over the newest slice and older activities
   * are still joining. The rebuild's own row is complete and owes nothing.
   *
   * Expected behaviour: the cutover row is listed with the history progress, in
   * place of the waiting line, and the bar counts it as owed work.
   */
  vaultIt("shows a staged cut's history joining on the cutover row", async () => {
    mockUseBackgroundJobs.mockReturnValue([
      job('cutover', {
        state: 'complete',
        remaining: 0,
        stagedHistory: { done: 412, total: 1840 },
      }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);

    expect(tree.getByTestId('background-job-cutover-detail').props.children).toBe(
      'Adding older activities: 412 of 1,840'
    );
    expect(tree.queryByTestId('background-jobs-activity-toggle')).toBeNull();
  });

  vaultIt('names no pacing for a queue the engine did not price in days', async () => {
    mockUseBackgroundJobs.mockReturnValue([
      job('streamBackfill', { remaining: 40, pacedDays: null }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);

    expect(tree.getByTestId('background-job-streamBackfill-detail').props.children).toBe(
      '40 activities'
    );
  });

  /**
   * Scenario: the request budget holds the stream download with 1,200
   * activities owed, and the engine says when it resumes. The pass that
   * stopped recorded its run as deferred.
   *
   * Expected behaviour: the row counts what is owed and says when it resumes,
   * and neither line reads as a finished run with some to retry.
   */
  it('shows what a waiting download owes and when it resumes', async () => {
    const resumesAt = Date.now() + 15 * 60_000;
    mockUseBackgroundJobs.mockReturnValue([
      job('streamBackfill', {
        state: 'waiting',
        remaining: 1200,
        resumesAt,
        lastRun: {
          finishedAt: Date.now() - 60_000,
          outcome: 'deferred',
          handled: 1240,
          added: 0,
          changed: 40,
          retired: 0,
          failed: 0,
        },
      }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);

    const detail = tree.getByTestId('background-job-streamBackfill-detail');
    expect(detail).toHaveTextContent(`1200 activities · Resumes ${formatClockOrDate(resumesAt)}`);
    expect(tree.queryByText(/some to retry/)).toBeNull();
    expect(tree.getByTestId('background-job-streamBackfill-last-run')).toHaveTextContent(
      /Waiting to resume/
    );
  });

  vaultIt(
    'says a waiting download is waiting once when it has no count or time to show',
    async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('elevationBackfill', { state: 'waiting', remaining: null, resumesAt: null }),
      ]);
      const tree = await render(<BackgroundJobsActivityBar />);

      expect(tree.queryAllByText('Waiting to resume')).toHaveLength(1);
      expect(tree.queryByTestId('background-job-elevationBackfill-detail')).toBeNull();
    }
  );

  vaultIt("says a running job's state once when it has no count or phase to show", async () => {
    mockUseBackgroundJobs.mockReturnValue([job('detection', { state: 'running' })]);
    const tree = await render(<BackgroundJobsActivityBar />);

    expect(tree.queryAllByText('Running')).toHaveLength(1);
    expect(tree.queryByTestId('background-job-detection-detail')).toBeNull();
  });

  vaultIt("says a finished job's state once", async () => {
    mockUseBackgroundJobs.mockReturnValue([
      job('elevationBackfill', { state: 'complete', lastRun: finishedRun }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);
    await fireEvent.press(tree.getByTestId('background-jobs-activity-toggle'));

    expect(tree.queryAllByText('Finished')).toHaveLength(1);
    expect(tree.queryByTestId('background-job-elevationBackfill-detail')).toBeNull();
  });

  vaultIt("says a stopped job's state once", async () => {
    mockUseBackgroundJobs.mockReturnValue([
      job('detection', { state: 'failed', lastRun: { ...finishedRun, outcome: 'failed' } }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);
    await fireEvent.press(tree.getByTestId('background-jobs-activity-toggle'));

    expect(tree.queryAllByText('Stopped early')).toHaveLength(1);
    expect(tree.queryByTestId('background-job-detection-detail')).toBeNull();
  });

  vaultIt(
    'says a paused download is paused, not finished, and still names what it owes',
    async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('elevationBackfill', { state: 'paused', remaining: 4 }),
      ]);
      const tree = await render(<BackgroundJobsActivityBar />);

      expect(tree.getByTestId('background-job-elevationBackfill-status')).toHaveTextContent(
        'Paused until the app is next opened.'
      );
      expect(tree.queryAllByText('Finished')).toHaveLength(0);
      expect(tree.queryAllByText('Paused until the app is next opened.')).toHaveLength(1);
      expect(tree.getByTestId('background-job-elevationBackfill-detail')).toHaveTextContent(
        '4 still to fetch'
      );
    }
  );

  vaultIt('says when a waiting download resumes in every locale', async () => {
    await changeLanguage('de-DE');
    const resumesAt = Date.now() + 15 * 60_000;
    mockUseBackgroundJobs.mockReturnValue([
      job('elevationBackfill', { state: 'waiting', remaining: 2500, resumesAt }),
    ]);
    const tree = await render(<BackgroundJobsActivityBar />);

    const detail = tree.getByTestId('background-job-elevationBackfill-detail');
    expect(detail).toHaveTextContent(new RegExp(formatClockOrDate(resumesAt)));
    expect(detail).not.toHaveTextContent(/Resumes/);
  });

  describe('Retry now', () => {
    beforeEach(() => mockRetryDownloadsNow.mockReset());

    it('is offered on a waiting or partial download and calls the one engine command', async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('elevationBackfill', { state: 'waiting', remaining: 12 }),
        job('streamBackfill', { state: 'partial', remaining: 3 }),
      ]);
      const tree = await render(<BackgroundJobsActivityBar />);

      await fireEvent.press(tree.getByTestId('background-job-elevationBackfill-retry'));
      expect(mockRetryDownloadsNow).toHaveBeenCalledTimes(1);
      await fireEvent.press(tree.getByTestId('background-job-streamBackfill-retry'));
      expect(mockRetryDownloadsNow).toHaveBeenCalledTimes(2);
    });

    vaultIt('is not offered on a running, finished or non-download row', async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('elevationBackfill', { state: 'running', remaining: 12 }),
        job('streamBackfill', { state: 'complete', remaining: 3 }),
        job('detection', { state: 'waiting', remaining: 4 }),
        job('cutover', { state: 'idle', remaining: 1 }),
      ]);
      const tree = await render(<BackgroundJobsActivityBar />);

      expect(tree.queryByTestId('background-job-elevationBackfill-retry')).toBeNull();
      expect(tree.queryByTestId('background-job-streamBackfill-retry')).toBeNull();
      expect(tree.queryByTestId('background-job-detection-retry')).toBeNull();
      expect(tree.queryByTestId('background-job-cutover-retry')).toBeNull();
    });

    it('is disabled under a Retry-After, and says until when and whose ask it is', async () => {
      const until = Date.now() + 20 * 60_000;
      mockUseBackgroundJobs.mockReturnValue([
        job('elevationBackfill', {
          state: 'waiting',
          remaining: 12,
          resumesAt: until,
          held: { until, cause: FfiHoldCause.Upstream },
        }),
      ]);
      const tree = await render(<BackgroundJobsActivityBar />);

      const retry = tree.getByTestId('background-job-elevationBackfill-retry');
      expect(retry).toBeDisabled();
      await fireEvent.press(retry);
      expect(mockRetryDownloadsNow).not.toHaveBeenCalled();
      const detail = tree.getByTestId('background-job-elevationBackfill-detail');
      expect(detail).toHaveTextContent(
        `12 still to fetch · intervals.icu asked for a wait until ${formatClockOrDate(until)}`
      );
    });

    vaultIt(
      'names the shared pool, not this install or intervals.icu, when the pool is holding back',
      async () => {
        const until = Date.now() + 5 * 60_000;
        mockUseBackgroundJobs.mockReturnValue([
          job('streamBackfill', {
            state: 'partial',
            remaining: 12,
            held: { until, cause: FfiHoldCause.Pool },
          }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-streamBackfill-retry')).toBeDisabled();
        const detail = tree.getByTestId('background-job-streamBackfill-detail');
        expect(detail).toHaveTextContent(
          `12 activities · Catch-up paused so everyone's sync keeps going, back at ${formatClockOrDate(until)}`
        );
        expect(detail).not.toHaveTextContent(/Request limit/);
        expect(detail).not.toHaveTextContent(/intervals\.icu asked/);
      }
    );

    vaultIt(
      'names the request limit, not intervals.icu, when the install is the one holding back',
      async () => {
        const until = Date.now() + 5 * 60_000;
        mockUseBackgroundJobs.mockReturnValue([
          job('streamBackfill', {
            state: 'partial',
            remaining: 12,
            held: { until, cause: FfiHoldCause.Budget },
          }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-streamBackfill-retry')).toBeDisabled();
        const detail = tree.getByTestId('background-job-streamBackfill-detail');
        expect(detail).toHaveTextContent(
          `12 activities · Request limit reached, waiting until ${formatClockOrDate(until)}`
        );
        expect(detail).not.toHaveTextContent(/intervals\.icu asked/);
      }
    );
  });
});
