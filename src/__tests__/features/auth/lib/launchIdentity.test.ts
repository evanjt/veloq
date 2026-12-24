import { completeLaunchIdentity, launchIdentityAction } from '@/features/auth/lib/launchIdentity';
import {
  type EngineInitAttempt,
  runEngineInit,
  startEngineInitRun,
} from '@/shared/app/engineInitRun';

const steps = () => {
  const order: string[] = [];
  return {
    order,
    wipe: jest.fn(async () => {
      order.push('wipe');
    }),
    reopen: jest.fn(async () => {
      order.push('reopen');
      return true;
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
          wipe: () => Promise.reject(new Error('Engine wipe stopped without finishing (idle)')),
          reopen: async () => true,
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
   * Scenario: a library is on the device and an athlete signs in.
   *
   * Expected behaviour: launch proceeds with the library kept, with no
   * question and no wipe, whichever accounts it holds. Only leftover demo
   * fixtures, read from the demo marker, are cleared first.
   */

  describe('launchIdentityAction', () => {
    it('proceeds without a wipe or a question over a real library', () => {
      expect(launchIdentityAction(false, 'i2')).toBe('proceed');
      expect(launchIdentityAction(false, 'garmin:8841')).toBe('proceed');
    });

    it('proceeds when no credentials name an athlete', () => {
      expect(launchIdentityAction(true, null)).toBe('proceed');
      expect(launchIdentityAction(false, null)).toBe('proceed');
    });

    it('keeps the demo fixtures for demo mode', () => {
      expect(launchIdentityAction(true, 'demo')).toBe('proceed');
    });

    it('clears demo fixtures before a files or Garmin-only session proceeds', () => {
      expect(launchIdentityAction(true, null, 'files')).toBe('wipe-then-proceed');
      expect(launchIdentityAction(true, 'garmin:8841', 'garmin')).toBe('wipe-then-proceed');
      expect(launchIdentityAction(false, null, 'files')).toBe('proceed');
    });

    it('keeps the demo fixtures while the session is the demo', () => {
      expect(launchIdentityAction(true, null, null)).toBe('proceed');
      expect(launchIdentityAction(true, 'demo', 'demo')).toBe('proceed');
    });

    it('clears leftover demo fixtures before a real athlete proceeds', () => {
      expect(launchIdentityAction(true, 'i2')).toBe('wipe-then-proceed');
      expect(launchIdentityAction(true, 'garmin:8841')).toBe('wipe-then-proceed');
    });
  });

  describe('completeLaunchIdentity', () => {
    it('empties the library before proceeding when nothing was there to lose', async () => {
      const s = steps();

      await expect(completeLaunchIdentity('wipe-then-proceed', s)).resolves.toBe(true);

      expect(s.order).toEqual(['wipe', 'reopen', 'proceed']);
    });

    it('does not proceed on a wipe whose re-open failed', async () => {
      const s = steps();
      s.reopen.mockResolvedValue(false);

      await expect(completeLaunchIdentity('wipe-then-proceed', s)).resolves.toBe(false);

      expect(s.proceed).not.toHaveBeenCalled();
    });

    it('proceeds straight away when the identity already matches', async () => {
      const s = steps();

      await expect(completeLaunchIdentity('proceed', s)).resolves.toBe(true);

      expect(s.order).toEqual(['proceed']);
      expect(s.wipe).not.toHaveBeenCalled();
    });
  });
});
