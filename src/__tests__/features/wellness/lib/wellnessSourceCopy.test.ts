import { FfiSourceKind, type FfiWellnessSource } from 'veloqrs';
import type { TFunction } from 'i18next';
import {
  dayHrvLabel,
  dayHrvSourceLine,
  hrvLabel,
  hrvShortLabel,
  wellnessSourceKind,
  wellnessSourceLine,
} from '@/features/wellness/lib/wellnessSourceCopy';

const t = ((key: string) => key) as unknown as TFunction;

const apple: FfiWellnessSource = {
  available: true,
  kind: FfiSourceKind.AppleHealth,
  selfReport: false,
};

describe('Apple Health wellness copy', () => {
  it('names Apple Health as the source', () => {
    expect(wellnessSourceKind(apple)).toBe('appleHealth');
    expect(wellnessSourceLine('appleHealth', t)).toBe('wellness.sourceAppleHealth');
  });

  it('labels its HRV as SDNN', () => {
    expect(hrvLabel('appleHealth', t)).toBe('wellness.hrvSdnn');
    expect(hrvShortLabel('appleHealth', t)).toBe('wellness.hrvSdnnShort');
  });
});

describe('Health Connect wellness copy', () => {
  it('names Health Connect and labels its RMSSD as plain HRV', () => {
    const connect = { ...apple, kind: FfiSourceKind.HealthConnect };
    expect(wellnessSourceKind(connect)).toBe('healthConnect');
    expect(wellnessSourceLine('healthConnect', t)).toBe('wellness.sourceHealthConnect');
    expect(hrvLabel('healthConnect', t)).toBe('metrics.hrv');
  });
});

describe('a day names its own HRV source', () => {
  const day = {
    hrvSource: FfiSourceKind.AppleHealth,
    hrvMethod: 'sdnn',
  };

  it('labels an Apple Health SDNN day as SDNN in a library whose winner is intervals.icu', () => {
    expect(dayHrvLabel(day, 'intervals', t)).toBe('wellness.hrvSdnn');
    expect(dayHrvSourceLine(day, 'intervals', t)).toBe('wellness.sourceAppleHealth');
  });

  it('labels a Garmin day with no method as the overnight average', () => {
    const garmin = { hrvSource: FfiSourceKind.Garmin, hrvMethod: undefined };
    expect(dayHrvLabel(garmin, 'intervals', t)).toBe('wellness.hrvOvernight');
    expect(dayHrvSourceLine(garmin, 'intervals', t)).toBe('wellness.sourceGarmin');
  });

  it('labels an intervals.icu day plainly in a library whose winner is Garmin', () => {
    const served = { hrvSource: FfiSourceKind.Intervals, hrvMethod: undefined };
    expect(dayHrvLabel(served, 'garmin', t)).toBe('metrics.hrv');
    expect(dayHrvSourceLine(served, 'garmin', t)).toBe('wellness.sourceIntervals');
  });

  it('falls back to the library source for a day that names none', () => {
    const bare = { hrvSource: undefined, hrvMethod: undefined };
    expect(dayHrvLabel(bare, 'garmin', t)).toBe('wellness.hrvOvernight');
    expect(dayHrvSourceLine(bare, 'garmin', t)).toBe('wellness.sourceGarmin');
  });

  it('labels a platform day measured as RMSSD plainly', () => {
    const rmssd = { hrvSource: FfiSourceKind.AppleHealth, hrvMethod: 'rmssd' };
    expect(dayHrvLabel(rmssd, 'intervals', t)).toBe('metrics.hrv');
  });
});
