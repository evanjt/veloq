import { FfiThresholdField, FfiThresholdSource, type FfiThresholdFigure } from 'veloqrs';
import { i18n, initialiseI18n } from '@/i18n';
import {
  fromThresholdDisplay,
  readThresholdEntry,
  toThresholdDisplay,
} from '@/features/settings/lib/thresholdEntry';
import {
  effectiveText,
  figureHint,
  figureSource,
  offersKeep,
  readFigureEntry,
} from '@/features/settings/lib/thresholdEditor';

const t = i18n.t.bind(i18n);

beforeAll(async () => {
  await initialiseI18n();
});

/**
 * Scenario: the athlete types a threshold figure and leaves the field.
 *
 * Expected behaviour: a positive number is set, an empty field clears only a
 * figure the athlete set, and anything else is refused before the engine sees it.
 */
describe('readThresholdEntry', () => {
  it('sets a positive number, with a comma or a point as the separator', () => {
    expect(readThresholdEntry('250', null)).toEqual({ kind: 'set', value: 250 });
    expect(readThresholdEntry('62,5', null)).toEqual({ kind: 'set', value: 62.5 });
  });

  it('clears an empty field only when the athlete had set a figure', () => {
    expect(readThresholdEntry('  ', 250)).toEqual({ kind: 'clear' });
    expect(readThresholdEntry('', null)).toEqual({ kind: 'unchanged' });
  });

  it('refuses zero, a negative figure and text', () => {
    for (const bad of ['0', '-3', 'abc', '12 watts', '1.2.3']) {
      expect(readThresholdEntry(bad, 250)).toEqual({ kind: 'invalid' });
    }
  });

  it('changes nothing when the figure is the one already set', () => {
    expect(readThresholdEntry('250', 250)).toEqual({ kind: 'unchanged' });
  });
});

describe('threshold weight units', () => {
  it('shows a stored 72.5 kg as 159.8 lb to an imperial athlete', () => {
    expect(toThresholdDisplay(true, 72.5, false)).toBeCloseTo(159.8, 1);
  });

  it('stores 160 lb typed by an imperial athlete as about 72.57 kg', () => {
    expect(fromThresholdDisplay(true, 160, false)).toBeCloseTo(72.57, 2);
  });

  it('leaves a metric athlete and the non-weight fields unchanged', () => {
    expect(toThresholdDisplay(true, 72.5, true)).toBe(72.5);
    expect(fromThresholdDisplay(true, 72.5, true)).toBe(72.5);
    expect(toThresholdDisplay(false, 250, false)).toBe(250);
    expect(fromThresholdDisplay(false, 250, false)).toBe(250);
  });
});

/**
 * Scenario: the thresholds screen shows a figure the athlete did not type, in the
 * field's hint, because the field is empty for it.
 *
 * Expected behaviour: a figure from the sport settings or a file shows its value,
 * unit and source; the athlete's own figure shows the day it holds from and not
 * its value, which the field already carries; a figure with no value says it is
 * not set.
 */
describe('figureHint', () => {
  const figure = (field: FfiThresholdField, rest: Partial<FfiThresholdFigure> = {}) =>
    ({ field, ...rest }) satisfies FfiThresholdFigure;

  it('shows an inherited FTP with its watts unit and source', () => {
    const ftp = figure(FfiThresholdField.Ftp, {
      value: 250,
      source: FfiThresholdSource.SportSettings,
    });
    expect(figureHint(t, ftp, true)).toBe('250 W · From your sport settings');
  });

  it('names an FTP the app estimated from the rides as an estimate', () => {
    const ftp = figure(FfiThresholdField.Ftp, {
      value: 240,
      source: FfiThresholdSource.Estimate,
    });
    expect(figureHint(t, ftp, true)).toBe("240 W · Veloq's estimate from your activities");
  });

  it('shows an inherited weight in the pounds an imperial athlete reads', () => {
    const weight = figure(FfiThresholdField.WeightKg, {
      value: 72.4,
      source: FfiThresholdSource.SportSettings,
    });
    expect(figureHint(t, weight, false)).toBe('159.6 lb · From your sport settings');
  });

  it('shows an inherited threshold pace as the engine pace text', () => {
    const pace = figure(FfiThresholdField.ThresholdPace, {
      value: 4,
      source: FfiThresholdSource.SportSettings,
    });
    expect(figureHint(t, pace, true)).toBe('4:10 /km · From your sport settings');
  });

  it('shows an inherited swim threshold pace per 100 m, or per 100 yd for an imperial athlete', () => {
    const pace = figure(FfiThresholdField.ThresholdPace, {
      value: 0.83,
      source: FfiThresholdSource.SportSettings,
    });
    expect(figureHint(t, pace, true, true)).toBe('2:00 /100m · From your sport settings');
    expect(figureHint(t, pace, false, true)).toBe('1:50 /100yd · From your sport settings');
  });

  it('names the file a figure came from', () => {
    const hr = figure(FfiThresholdField.ThresholdHr, {
      value: 170,
      source: FfiThresholdSource.File,
    });
    expect(figureHint(t, hr, true)).toBe('170 bpm · From your activity files');
  });

  it('says a figure with no value is not set', () => {
    expect(figureHint(t, figure(FfiThresholdField.MaxHr), true)).toBe('Not set');
  });

  it('gives the day an athlete figure holds from, without repeating its value', () => {
    const own = figure(FfiThresholdField.Ftp, {
      value: 250,
      source: FfiThresholdSource.Athlete,
      effectiveFrom: '2026-11-01',
    });
    expect(figureHint(t, own, true)).toBe('Set by you, from 2026-11-01');
  });
});

/**
 * Scenario: a figure in force that the athlete did not give, from Veloq's estimate or the
 * wellness days, shows where it came from, and an estimate can be kept as the athlete's own.
 */
describe("a figure that is not the athlete's", () => {
  const ftp = (source: FfiThresholdSource, value = 212): FfiThresholdFigure => ({
    field: FfiThresholdField.Ftp,
    value,
    source,
  });

  it('captions an estimate and a wellness figure as such', () => {
    expect(figureSource(t, ftp(FfiThresholdSource.Estimate))).toBe(
      "Veloq's estimate from your activities"
    );
    expect(figureSource(t, ftp(FfiThresholdSource.Wellness))).toBe('From your wellness days');
  });

  it('offers to keep an estimate and nothing else', () => {
    expect(offersKeep(ftp(FfiThresholdSource.Estimate))).toBe(true);
    expect(offersKeep(ftp(FfiThresholdSource.Wellness))).toBe(false);
    expect(offersKeep(ftp(FfiThresholdSource.Athlete))).toBe(false);
    expect(offersKeep({ field: FfiThresholdField.Ftp, source: FfiThresholdSource.Estimate })).toBe(
      false
    );
  });

  it('keeps the estimate by saving the figure the editor opens with', () => {
    const estimate = ftp(FfiThresholdSource.Estimate);
    expect(effectiveText(estimate, true)).toBe('212');
    expect(readFigureEntry(estimate, effectiveText(estimate, true), true)).toEqual({
      kind: 'set',
      value: 212,
    });
  });
});
