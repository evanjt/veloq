import { completeLaunchIdentity, launchIdentityAction } from '@/features/auth/lib/launchIdentity';
import {
  type EngineInitAttempt,
  runEngineInit,
  startEngineInitRun,
} from '@/shared/app/engineInitRun';

const steps = () => {
  const order: string[] = [];
  let answer: (cleared: boolean) => void = () => {};
  return {
    order,
    answer: (cleared: boolean) => answer(cleared),
    wipe: jest.fn(async () => {
      order.push('wipe');
    }),
    reopen: jest.fn(() => {
      order.push('reopen');
      return true;
    }),
    ask: jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          order.push('ask');
          answer = resolve;
        })
    ),
    adopt: jest.fn(() => {
      order.push('adopt');
    }),
    proceed: jest.fn(() => {
      order.push('proceed');
    }),
  };
};

describe('launchIdentity.engineInitRetryCancels', () => {
  beforeAll(() => {
    jest.useFakeTimers();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  /**
   * Scenario: the athlete taps retry on the init banner while the previous run's
   * half-second retry timer is still pending, or navigates away mid-prompt.
   *
   * Expected behaviour: the abandoned run makes no further attempt and reports
   * nothing. Two live chains both reach the success block, so launch asks the
   * backfill and cutover questions twice.
   */

  describe('engine init run', () => {
    beforeEach(() => jest.clearAllTimers());

    it('retries once when the open fails for a retryable reason', async () => {
      const run = startEngineInitRun();
      const attempts: number[] = [];
      let gaveUp = 0;

      await runEngineInit(run, {
        attempt: async (n) => {
          attempts.push(n);
          return 'failed';
        },
        retryable: () => true,
        giveUp: () => {
          gaveUp += 1;
        },
      });

      expect(attempts).toEqual([0]);
      jest.advanceTimersByTime(500);
      await Promise.resolve();
      await Promise.resolve();
      expect(attempts).toEqual([0, 1]);
      expect(gaveUp).toBe(1);
    });

    it('drops the pending retry when the run is cancelled', async () => {
      const run = startEngineInitRun();
      const attempts: number[] = [];
      let gaveUp = 0;

      await runEngineInit(run, {
        attempt: async (n) => {
          attempts.push(n);
          return 'failed';
        },
        retryable: () => true,
        giveUp: () => {
          gaveUp += 1;
        },
      });
      expect(attempts).toEqual([0]);

      run.cancel();
      jest.advanceTimersByTime(5000);
      await Promise.resolve();

      expect(attempts).toEqual([0]);
      expect(gaveUp).toBe(0);
    });

    it('schedules nothing once the run is already cancelled', async () => {
      const run = startEngineInitRun();
      let gaveUp = 0;

      const chain = runEngineInit(run, {
        attempt: async () => 'failed',
        retryable: () => true,
        giveUp: () => {
          gaveUp += 1;
        },
      });
      run.cancel();
      await chain;

      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(5000);
      await Promise.resolve();
      await Promise.resolve();
      expect(gaveUp).toBe(0);
    });

    it('leaves a waiting identity question alone rather than retrying it', async () => {
      const run = startEngineInitRun();
      let gaveUp = 0;

      await runEngineInit(run, {
        attempt: async () => 'waiting',
        retryable: () => true,
        giveUp: () => {
          gaveUp += 1;
        },
      });

      expect(gaveUp).toBe(0);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('gives up without a timer when the outcome cannot lift on its own', async () => {
      const run = startEngineInitRun();
      let gaveUp = 0;

      await runEngineInit(run, {
        attempt: async () => 'failed',
        retryable: () => false,
        giveUp: () => {
          gaveUp += 1;
        },
      });

      expect(gaveUp).toBe(1);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe('a launch wipe that fails', () => {
    beforeEach(() => jest.clearAllTimers());

    /** `attemptInit`'s identity step, with a wipe that rejects. */
    const attemptWithFailingWipe =
      (proceed: () => void) => async (): Promise<EngineInitAttempt> => {
        const settled = await completeLaunchIdentity('wipe-then-proceed', {
          adopt: () => {},
          wipe: () => Promise.reject(new Error('Engine wipe stopped without finishing (idle)')),
          reopen: () => true,
          ask: async () => false,
          proceed,
        });
        return settled ? 'settled' : 'failed';
      };

    it('gives up and tells the athlete rather than stalling', async () => {
      const run = startEngineInitRun();
      const proceed = jest.fn();
      let gaveUp = 0;

      await runEngineInit(run, {
        attempt: attemptWithFailingWipe(proceed),
        retryable: () => false,
        giveUp: () => {
          gaveUp += 1;
        },
      });

      expect(gaveUp).toBe(1);
      expect(proceed).not.toHaveBeenCalled();
    });

    it('retries once when the open can lift on its own, then gives up', async () => {
      const run = startEngineInitRun();
      const proceed = jest.fn();
      let attempts = 0;
      let gaveUp = 0;
      const failing = attemptWithFailingWipe(proceed);

      await runEngineInit(run, {
        attempt: async () => {
          attempts += 1;
          return failing();
        },
        retryable: () => true,
        giveUp: () => {
          gaveUp += 1;
        },
      });
      expect(attempts).toBe(1);
      expect(gaveUp).toBe(0);

      await jest.advanceTimersByTimeAsync(500);

      expect(attempts).toBe(2);
      expect(gaveUp).toBe(1);
      expect(proceed).not.toHaveBeenCalled();
    });
  });
});

describe('launchIdentity.launchIdentityGate', () => {
  /**
   * Scenario: athlete A's library is on the device and athlete B signs in. The
   * mismatch prompt goes up, and launch carries on: the sync starts with B's
   * credentials, the elevation backfill and the detector cutover run, all against
   * A's tables.
   *
   * Expected behaviour: nothing launch does afterwards runs until the prompt is
   * answered. Cancel leaves A's library untouched, Clear & Sync runs it once on
   * the empty one.
   */

  describe('launchIdentityAction', () => {
    it('proceeds when the library belongs to the athlete signing in', () => {
      expect(launchIdentityAction('a', 'a', 400)).toBe('proceed');
    });

    it('proceeds when nothing on disk is named, so there is no mismatch to find', () => {
      expect(launchIdentityAction(null, 'a', 400)).toBe('proceed');
    });

    it('proceeds when no credentials name an athlete to compare against', () => {
      expect(launchIdentityAction('a', null, 400)).toBe('proceed');
    });

    it('wipes without asking when the other athlete left nothing behind', () => {
      expect(launchIdentityAction('a', 'b', 0)).toBe('wipe-then-proceed');
    });

    it('asks first when the other athlete left a library', () => {
      expect(launchIdentityAction('a', 'b', 1)).toBe('ask-first');
    });
  });

  describe('completeLaunchIdentity', () => {
    it('starts nothing while the question is on screen', async () => {
      const s = steps();

      await expect(completeLaunchIdentity('ask-first', s)).resolves.toBe(false);

      expect(s.order).toEqual(['ask']);
      expect(s.proceed).not.toHaveBeenCalled();
      expect(s.wipe).not.toHaveBeenCalled();
    });

    it('runs the rest of launch once the library has been cleared', async () => {
      const s = steps();
      await completeLaunchIdentity('ask-first', s);

      s.answer(true);
      await new Promise(process.nextTick);

      expect(s.order).toEqual(['ask', 'reopen', 'proceed']);
    });

    it('starts nothing at all when the athlete keeps the library', async () => {
      const s = steps();
      await completeLaunchIdentity('ask-first', s);

      s.answer(false);
      await new Promise(process.nextTick);

      expect(s.order).toEqual(['ask']);
      expect(s.proceed).not.toHaveBeenCalled();
    });

    it('leaves launch stopped when the re-open after a clear fails', async () => {
      const s = steps();
      s.reopen.mockReturnValue(false);
      await completeLaunchIdentity('ask-first', s);

      s.answer(true);
      await new Promise(process.nextTick);

      expect(s.proceed).not.toHaveBeenCalled();
    });

    it('empties the library before proceeding when nothing was there to lose', async () => {
      const s = steps();

      await expect(completeLaunchIdentity('wipe-then-proceed', s)).resolves.toBe(true);

      expect(s.order).toEqual(['wipe', 'reopen', 'proceed']);
      expect(s.ask).not.toHaveBeenCalled();
    });

    it('does not proceed on a wipe whose re-open failed', async () => {
      const s = steps();
      s.reopen.mockReturnValue(false);

      await expect(completeLaunchIdentity('wipe-then-proceed', s)).resolves.toBe(false);

      expect(s.proceed).not.toHaveBeenCalled();
    });

    it('proceeds straight away when the identity already matches', async () => {
      const s = steps();

      await expect(completeLaunchIdentity('proceed', s)).resolves.toBe(true);

      expect(s.order).toEqual(['proceed']);
      expect(s.ask).not.toHaveBeenCalled();
      expect(s.wipe).not.toHaveBeenCalled();
    });

    it('names the library for the incoming athlete, then proceeds, when the library is adopted', async () => {
      const s = steps();

      await expect(completeLaunchIdentity('adopt', s)).resolves.toBe(true);

      expect(s.order).toEqual(['adopt', 'proceed']);
      expect(s.ask).not.toHaveBeenCalled();
      expect(s.wipe).not.toHaveBeenCalled();
    });
  });
});
