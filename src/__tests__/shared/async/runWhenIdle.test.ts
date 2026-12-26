import { runWhenIdle } from '@/shared/async/runWhenIdle';
import { stubIdleScheduler, type IdleScheduler } from '@/__tests__/__shared__/idleScheduler';

describe('runWhenIdle', () => {
  let idle: IdleScheduler;
  beforeEach(() => {
    idle = stubIdleScheduler('queued');
  });
  afterEach(() => idle.restore());

  it('never runs a task that was cancelled first', () => {
    const task = jest.fn();
    const cancel = runWhenIdle(task);
    cancel();
    idle.flush();
    expect(task).not.toHaveBeenCalled();
    expect(idle.pending()).toBe(0);
  });

  it('runs at its deadline when the idle callback never fires, and only once', () => {
    jest.useFakeTimers();
    try {
      const task = jest.fn();
      runWhenIdle(task, 1000);
      jest.advanceTimersByTime(999);
      expect(task).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(task).toHaveBeenCalledTimes(1);
      idle.flush();
      jest.advanceTimersByTime(5000);
      expect(task).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
