import { selectStatusMessage } from '@/features/recording/lib/statusSlot';

const SPLIT = { text: 'km 5 · 5:00 /km', spoken: 'Kilometre 5, 5 minutes per kilometre' };

describe('selectStatusMessage', () => {
  /**
   * A weak signal costs accuracy. A refused foreground service costs the whole
   * ride the moment the screen goes, so it outranks the lot.
   */
  it('a refused foreground service beats everything', () => {
    expect(
      selectStatusMessage({
        backgroundTrackingWarning: 'no background tracking',
        gpsWarning: 'weak',
        sensorIssue: 'HR lost',
        splitBanner: SPLIT,
      })
    ).toEqual({
      kind: 'background',
      text: 'no background tracking',
      spoken: 'no background tracking',
    });
  });
});
