import { FfiSourceKind, type FfiWellnessSource } from 'veloqrs';
import type { TFunction } from 'i18next';
import {
  dayHrvLabel,
  dayHrvMethod,
  dayHrvSourceLine,
  daySourceLines,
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
  fitnessHeld: false,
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

describe('the lines naming where a day figures came from', () => {
  const named = ((key: string, vars?: Record<string, string>) =>
    vars ? `${key}|${Object.values(vars).join('|')}` : key) as unknown as TFunction;

  it('groups the figures by their own source, in the order the readout shows them', () => {
    const lines = daySourceLines(
      {
        hrv: 52,
        hrvSource: FfiSourceKind.Intervals,
        restingHR: 48,
        restingHrSource: FfiSourceKind.Intervals,
        sleepSecs: 27000,
        sleepSource: FfiSourceKind.Garmin,
        weight: 70,
        weightSource: FfiSourceKind.Garmin,
      },
      'intervals',
      named
    );
    expect(lines.map((l) => l.text)).toEqual([
      'wellness.figureFrom|metrics.hrv, wellness.restingHR|sources.kind.intervals',
      'wellness.figureFrom|wellness.sleep, wellness.weight|sources.kind.garmin',
    ]);
  });

  it('says plainly where the day came from when one source gave every figure', () => {
    const lines = daySourceLines(
      {
        hrv: 52,
        hrvSource: FfiSourceKind.Garmin,
        restingHR: 48,
        restingHrSource: FfiSourceKind.Garmin,
      },
      'intervals',
      named
    );
    expect(lines.map((l) => l.text)).toEqual(['wellness.sourceGarmin']);
  });

  it('gives a figure that names no source the library source', () => {
    const lines = daySourceLines(
      { hrv: 52, hrvSource: FfiSourceKind.Garmin, weight: 70 },
      'intervals',
      named
    );
    expect(lines.map((l) => l.text)).toEqual([
      'wellness.figureFrom|metrics.hrv|sources.kind.garmin',
      'wellness.figureFrom|wellness.weight|sources.kind.intervals',
    ]);
  });

  it('names nothing for a day with no figure', () => {
    expect(daySourceLines({}, 'garmin', named)).toEqual([]);
  });

  it('credits resting HR to its own source when the HRV came from another', () => {
    const lines = daySourceLines(
      {
        hrv: 52,
        hrvSource: FfiSourceKind.Garmin,
        restingHR: 48,
        restingHrSource: FfiSourceKind.Intervals,
      },
      'garmin',
      named
    );
    expect(lines.map((l) => l.text)).toEqual([
      'wellness.figureFrom|metrics.hrv|sources.kind.garmin',
      'wellness.figureFrom|wellness.restingHR|sources.kind.intervals',
    ]);
  });

  it('names imported files for a day whose figures all came from them, not the library', () => {
    const lines = daySourceLines(
      {
        hrv: 52,
        hrvSource: FfiSourceKind.Files,
        sleepSecs: 27000,
        sleepSource: FfiSourceKind.Files,
        weight: 70,
        weightSource: FfiSourceKind.Files,
      },
      'intervals',
      named
    );
    expect(lines.map((l) => l.text)).toEqual([
      'wellness.figureFrom|metrics.hrv, wellness.sleep, wellness.weight|sources.kind.files',
    ]);
  });

  it('names imported files beside intervals.icu for a mixed day', () => {
    const lines = daySourceLines(
      {
        restingHR: 48,
        restingHrSource: FfiSourceKind.Files,
        sleepSecs: 27000,
        sleepSource: FfiSourceKind.Intervals,
      },
      'intervals',
      named
    );
    expect(lines.map((l) => l.text)).toEqual([
      'wellness.figureFrom|wellness.restingHR|sources.kind.files',
      'wellness.figureFrom|wellness.sleep|sources.kind.intervals',
    ]);
  });
});

describe('a day of imported files', () => {
  it('reads its HRV plainly and as RMSSD in a Garmin library, and names the files', () => {
    const files = { hrvSource: FfiSourceKind.Files, hrvMethod: undefined };
    expect(dayHrvLabel(files, 'garmin', t)).toBe('metrics.hrv');
    expect(dayHrvMethod(files, 'garmin')).toBe('rmssd');
    expect(dayHrvSourceLine(files, 'garmin', t)).toBeNull();
  });
});
