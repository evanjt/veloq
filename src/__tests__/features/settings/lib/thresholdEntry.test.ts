import { FfiThresholdField, FfiThresholdSource, type FfiThresholdFigure } from 'veloqrs';
import { i18n, initialiseI18n } from '@/i18n';
import { figureInUnit } from '@/features/settings/lib/thresholdEntry';
import {
  figureOtherLines,
  figureSource,
  figureValueText,
} from '@/features/settings/lib/thresholdEditor';

const t = i18n.t.bind(i18n);

beforeAll(async () => {
  await initialiseI18n();
});

const figure = (field: FfiThresholdField, rest: Partial<FfiThresholdFigure> = {}) =>
  ({ field, others: [], ...rest }) satisfies FfiThresholdFigure;

describe('threshold weight units', () => {
  it('shows a stored 72.5 kg as 159.8 lb to an imperial athlete', () => {
    expect(figureInUnit(FfiThresholdField.WeightKg, 72.5, false)).toBeCloseTo(159.8, 1);
  });

  it('leaves a metric athlete and the non-weight fields unchanged', () => {
    expect(figureInUnit(FfiThresholdField.WeightKg, 72.5, true)).toBe(72.5);
    expect(figureInUnit(FfiThresholdField.Ftp, 250, false)).toBe(250);
  });
});

/**
 * Scenario: the thresholds screen shows each figure as its first source gives it.
 *
 * Expected behaviour: a value reads with its unit in the athlete's system, a
 * figure no source gives reads as nothing, and each source names where it came
 * from, with intervals.icu named for its sport settings.
 */
describe('figureValueText', () => {
  it('reads a value with its unit', () => {
    const ftp = figure(FfiThresholdField.Ftp, { value: 250, source: FfiThresholdSource.File });
    expect(figureValueText(t, ftp, true)).toBe('250 W');
  });

  it('reads weight in pounds for an imperial athlete', () => {
    const weight = figure(FfiThresholdField.WeightKg, {
      value: 72.4,
      source: FfiThresholdSource.SportSettings,
    });
    expect(figureValueText(t, weight, false)).toBe('159.6 lb');
  });

  it('reads a threshold pace as minutes and seconds, per 100 m for a swim', () => {
    const pace = figure(FfiThresholdField.ThresholdPace, { value: 4 });
    expect(figureValueText(t, pace, true)).toBe('4:10 /km');
    expect(figureValueText(t, { ...pace, value: 0.83 }, true, true)).toBe('2:00 /100m');
  });

  it('reads as nothing when no source gives the figure', () => {
    expect(figureValueText(t, figure(FfiThresholdField.MaxHr), true)).toBe('');
  });
});

describe('figureSource', () => {
  it('names intervals.icu for its sport settings and profile', () => {
    for (const source of [FfiThresholdSource.SportSettings, FfiThresholdSource.Profile]) {
      expect(figureSource(t, figure(FfiThresholdField.Ftp, { value: 1, source }))).toBe(
        'From intervals.icu'
      );
    }
  });

  it('names the file and the wellness days, and nothing for a figure no source gives', () => {
    expect(
      figureSource(t, figure(FfiThresholdField.Ftp, { value: 1, source: FfiThresholdSource.File }))
    ).toBe('From your activity files');
    expect(
      figureSource(
        t,
        figure(FfiThresholdField.Ftp, { value: 1, source: FfiThresholdSource.Wellness })
      )
    ).toBe('From your wellness days');
    expect(figureSource(t, figure(FfiThresholdField.Ftp))).toBe('');
  });
});

describe('figureOtherLines', () => {
  it("lists each other source's name and value in the athlete's unit", () => {
    const ftp = figure(FfiThresholdField.Ftp, {
      value: 250,
      source: FfiThresholdSource.SportSettings,
      others: [
        { value: 260, source: FfiThresholdSource.Garmin },
        { value: 245, source: FfiThresholdSource.File },
      ],
    });
    expect(figureOtherLines(t, ftp, true)).toEqual(['Garmin: 260 W', 'Imported files: 245 W']);
  });

  it('lists nothing when no other source gives a value', () => {
    expect(figureOtherLines(t, figure(FfiThresholdField.Ftp, { value: 1 }), true)).toEqual([]);
  });
});
