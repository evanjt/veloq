import { fixAltitude } from '@/features/recording/lib/gpsConfig';

describe('fixAltitude', () => {
  it('keeps a reading with a valid or unknown accuracy, sea level included', () => {
    expect(fixAltitude({ altitude: 450, altitudeAccuracy: 3 })).toBe(450);
    expect(fixAltitude({ altitude: 0, altitudeAccuracy: 0 })).toBe(0);
    expect(fixAltitude({ altitude: 450, altitudeAccuracy: null })).toBe(450);
    expect(fixAltitude({ altitude: 450 })).toBe(450);
  });
});
