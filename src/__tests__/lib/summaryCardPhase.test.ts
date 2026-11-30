/**
 * Scenario: the feed's summary card while the engine failed to open, or the
 * first bundle read threw.
 *
 * Expected behaviour: the card is hidden in both, never a skeleton that pulses
 * for ever. A skeleton shows only while a bundle is still expected.
 */

import { summaryCardPhase } from '@/features/home/lib/summaryCardPhase';

const base = {
  enabled: true,
  emptyState: 'none' as const,
  bundleLoading: false,
  firstReadFailed: false,
};

describe('summary card phase', () => {
  it('shows the card once the bundle has answered', () => {
    expect(summaryCardPhase(base)).toBe('card');
  });

  it('shows the skeleton while the first bundle is awaited', () => {
    expect(summaryCardPhase({ ...base, bundleLoading: true })).toBe('skeleton');
  });

  it('hides the card when the engine gave up, even with no bundle', () => {
    expect(
      summaryCardPhase({ ...base, emptyState: 'engineUnavailable', bundleLoading: true })
    ).toBe('hidden');
  });

  it('hides the card when the first read failed', () => {
    expect(summaryCardPhase({ ...base, bundleLoading: true, firstReadFailed: true })).toBe(
      'hidden'
    );
  });

  it('hides the card while a first sync stands by, and when turned off', () => {
    expect(summaryCardPhase({ ...base, emptyState: 'standby' })).toBe('hidden');
    expect(summaryCardPhase({ ...base, enabled: false })).toBe('hidden');
  });
});
