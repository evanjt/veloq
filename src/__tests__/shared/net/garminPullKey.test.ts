/**
 * Scenario: a Garmin pass is in one of its phases, and the settings screen and
 * the Connect page both show the same status line for it.
 *
 * Expected behaviour: each phase names its catalogue key; a stopped pass with
 * no reason reads as unreachable; an idle pass reads as done once its history
 * has been walked.
 */

import { formatPullMonth, garminPullKey } from '@/shared/net/garminPullKey';

describe('the Garmin pull status line', () => {
  it('names each phase with its catalogue key', () => {
    expect(garminPullKey('running', null, false)).toBe('garmin.pullRunning');
    expect(garminPullKey('paused', null, false)).toBe('garmin.pullPaused');
    expect(garminPullKey('done', null, true)).toBe('garmin.pullDone');
  });

  it('names a stopped pass by the reason it stopped', () => {
    expect(garminPullKey('stopped', 'keyRejected', false)).toBe('garmin.pullStoppedKey');
    expect(garminPullKey('stopped', 'noActivityAccess', false)).toBe(
      'garmin.statusNoActivityAccess'
    );
    expect(garminPullKey('stopped', 'unreachable', false)).toBe('garmin.pullStoppedUnreachable');
    expect(garminPullKey('stopped', 'unstorable', false)).toBe('garmin.pullStoppedStorage');
  });

  it('reads a stopped pass with no reason as unreachable', () => {
    expect(garminPullKey('stopped', null, false)).toBe('garmin.pullStoppedUnreachable');
  });

  it('reads an idle pass as waiting, or as done once the history is walked', () => {
    expect(garminPullKey('idle', null, false)).toBe('garmin.pullIdle');
    expect(garminPullKey('idle', null, true)).toBe('garmin.pullDone');
  });

  it('prints the reached month in the locale, and the text itself when it does not parse', () => {
    expect(formatPullMonth('2025-03', 'en-GB')).toBe('March 2025');
    expect(formatPullMonth('March 2025', 'en-GB')).toBe('March 2025');
  });
});
