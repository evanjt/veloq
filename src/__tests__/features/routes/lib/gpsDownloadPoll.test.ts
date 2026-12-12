import {
  abandonDownload,
  pollDownloadProgress,
  runProgressReader,
} from '@/features/routes/lib/gpsDownloadPoll';

const noWait = () => Promise.resolve();

function clock(start = 0) {
  let at = start;
  return { now: () => at, advance: (ms: number) => (at += ms) };
}

function queue(runs: Record<string, { completed: number; total: number }[]>) {
  const left = { ...runs };
  return (run: number) => {
    const readings = left[run.toString()];
    const next = readings?.shift();
    return next ? { active: true, ...next } : { active: false, completed: 0, total: 0 };
  };
}

describe('gpsDownloadCancel', () => {
  /**
   * Scenario: the fetch-and-store thread runs to its end whatever the athlete
   * does. Leaving the screen or letting the download stall stops the poll and
   * nothing else, so Rust keeps taking the write lock and keeps spending
   * requests on a download nobody is waiting for.
   *
   * Expected behaviour: abandoning the poll tells Rust to stop. A download that
   * settled on its own is not cancelled, because there is nothing left to stop
   * and the flag belongs to whatever runs next.
   */

  it('stops the download when the screen stopped waiting for it', () => {
    const cancel = jest.fn();
    abandonDownload('cancelled', cancel);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('stops a download that has stopped reporting progress', () => {
    const cancel = jest.fn();
    abandonDownload('stalled', cancel);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('leaves a download that finished on its own alone', () => {
    const cancel = jest.fn();
    abandonDownload('settled', cancel);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('survives a library too old to carry the cancel', () => {
    const missing = () => {
      throw new TypeError('cancelFetchAndStore is not a function');
    };
    expect(() => abandonDownload('cancelled', missing)).not.toThrow();
  });
});

/**
 * Scenario: the engine's `active` flag was the only thing the GPS poll broke
 * on, and a panic in the fetch thread strands it true for the life of the
 * process.
 * Expected behaviour: the poll ends on its own once the counters stop moving,
 * still ends the moment the download settles, and never calls a slow download
 * stuck while it is still making progress.
 */

/** A clock the test advances by hand, so no test waits on a real one. */

describe('polling one GPS download to its end', () => {
  it('ends the moment the engine clears the flag', async () => {
    const readings = [
      { active: true, completed: 1, total: 3 },
      { active: true, completed: 2, total: 3 },
      { active: false, completed: 3, total: 3 },
    ];
    const read = jest.fn(() => readings.shift() ?? { active: false, completed: 3, total: 3 });

    await expect(pollDownloadProgress({ read, wait: noWait })).resolves.toBe('settled');
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('gives up once the counters have stood still for the stall budget', async () => {
    const time = clock();
    const read = jest.fn(() => {
      time.advance(100);
      return { active: true, completed: 4, total: 10 };
    });

    const outcome = await pollDownloadProgress({
      read,
      wait: noWait,
      now: time.now,
      stallMs: 1000,
    });

    expect(outcome).toBe('stalled');
    // The first reading sets the mark, so the budget runs from there.
    expect(read.mock.calls.length).toBeLessThanOrEqual(12);
  });

  it('does not call a slow download stuck while it is still moving', async () => {
    const time = clock();
    let completed = 0;
    const read = jest.fn(() => {
      time.advance(900);
      completed += 1;
      return { active: completed < 20, completed, total: 20 };
    });

    await expect(
      pollDownloadProgress({ read, wait: noWait, now: time.now, stallMs: 1000 })
    ).resolves.toBe('settled');
    expect(completed).toBe(20);
  });

  it('stops when the caller goes away, without reading again', async () => {
    let live = true;
    const read = jest.fn(() => {
      live = false;
      return { active: true, completed: 0, total: 5 };
    });

    const outcome = await pollDownloadProgress({
      read,
      wait: noWait,
      isActive: () => live,
    });

    expect(outcome).toBe('cancelled');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads nothing at all when the caller is already gone', async () => {
    const read = jest.fn(() => ({ active: true, completed: 0, total: 5 }));

    await expect(pollDownloadProgress({ read, wait: noWait, isActive: () => false })).resolves.toBe(
      'cancelled'
    );
    expect(read).not.toHaveBeenCalled();
  });

  it('reports each reading while the download is still running', async () => {
    const readings = [
      { active: true, completed: 1, total: 2 },
      { active: false, completed: 2, total: 2 },
    ];
    const seen: number[] = [];

    await pollDownloadProgress({
      read: () => readings.shift() ?? { active: false, completed: 2, total: 2 },
      onProgress: (p) => seen.push(p.completed),
      wait: noWait,
    });

    // The settled reading is not progress, it is the end.
    expect(seen).toEqual([1]);
  });
});

/**
 * Scenario: a map tap starts one activity while a 500-activity sync is
 * downloading. The tap queues behind the sync, so its own fetch finishes
 * seconds later, but the poll read a global flag that stays true for as long as
 * anything is queued. The tap's screen sat on a progress bar counting someone
 * else's activities.
 *
 * Expected behaviour: a caller polls its own run, so it settles when its own
 * run leaves the queue, whatever else is still downloading.
 */

/** A stand-in for the engine's queue: several runs, each with its own counters. */

describe('polling one download run', () => {
  it('settles when the caller’s own run leaves, with another still downloading', async () => {
    const read = queue({
      '1': Array.from({ length: 50 }, (_, i) => ({ completed: i, total: 500 })),
      '2': [{ completed: 0, total: 1 }],
    });

    const outcome = await pollDownloadProgress({
      read: runProgressReader(2, read),
      wait: noWait,
    });

    expect(outcome).toBe('settled');
    expect(read(1).active).toBe(true);
  });

  it('reports the caller’s own counters, not the queue head’s', async () => {
    const seen: number[] = [];
    const read = queue({
      '2': [
        { completed: 1, total: 4 },
        { completed: 2, total: 4 },
      ],
    });

    await pollDownloadProgress({
      read: runProgressReader(2, read),
      wait: noWait,
      onProgress: (p) => seen.push(p.completed),
    });

    expect(seen).toEqual([1, 2]);
  });
});
