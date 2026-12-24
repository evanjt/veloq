/**
 * Scenario: a library wipe or a source removal arrives while a phone health read
 * holds a page.
 * Expected behaviour: the cancel waits for the page in hand, and the read's
 * next store call or cursor save is refused.
 */
import {
  cancelHealthReads,
  guarded,
  HealthReadCancelled,
  runHealthRead,
} from '@/features/health/lib/healthReadGate';

describe('the health read gate', () => {
  it('refuses a guarded call made after the cancel and lets an earlier one through', async () => {
    const store = jest.fn(async (_page: number) => 'stored');
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = runHealthRead(async (ticket) => {
      const engine = guarded({ store }, ticket, ['store']);
      await engine.store(1);
      await held;
      return engine.store(2);
    });
    const outcome = expect(read).rejects.toBeInstanceOf(HealthReadCancelled);
    await Promise.resolve();
    const stopped = cancelHealthReads();
    release();
    await stopped;
    await outcome;
    expect(store).toHaveBeenCalledTimes(1);
  });

  it('waits for the read to stop before the cancel resolves', async () => {
    const order: string[] = [];
    let release!: () => void;
    const read = runHealthRead(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            order.push('read stopped');
            resolve();
          };
        })
    );
    await Promise.resolve();
    const stopped = cancelHealthReads().then(() => order.push('cancel resolved'));
    release();
    await Promise.all([read, stopped]);
    expect(order).toEqual(['read stopped', 'cancel resolved']);
  });

  it('cancels nothing when no read runs, and does not cancel a read begun afterwards', async () => {
    await cancelHealthReads();
    await expect(runHealthRead(async (ticket) => ticket.check())).resolves.toBeUndefined();
  });

  it('stops waiting on a read that failed', async () => {
    const read = runHealthRead(async () => {
      throw new Error('disk full');
    });
    await expect(read).rejects.toThrow('disk full');
    await expect(cancelHealthReads()).resolves.toBeUndefined();
  });
});
