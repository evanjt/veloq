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
});
