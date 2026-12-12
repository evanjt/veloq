import { historyConfirmCopy } from '@/features/settings/lib/historyGate';

describe('historyConfirmCopy', () => {
  it("names the engine's day count with the range's size", () => {
    expect(historyConfirmCopy(2_500, 3)).toEqual({ kind: 'days', count: 2_500, days: 3 });
  });

  it('states the size alone when the engine counts no days', () => {
    expect(historyConfirmCopy(600, undefined)).toEqual({ kind: 'size', count: 600 });
  });
});
