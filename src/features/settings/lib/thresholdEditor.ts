import type { TFunction } from 'i18next';
import { FfiThresholdField, FfiThresholdSource, type FfiThresholdFigure } from 'veloqrs';
import { formatPaceText, parsePaceText } from '@/shared/format/thresholdPace';
import {
  figureInUnit,
  fieldUnit,
  fromThresholdDisplay,
  readThresholdEntry,
} from './thresholdEntry';

/** What the threshold editor sheet needs to open on one figure and save it. */
export interface ThresholdEditorInput {
  /** The figure's name, the sheet's title and its field's label. */
  label: string;
  unit: string;
  /** The effective value as the field shows it, empty when no figure is in force. */
  initial: string;
  /** The day the field opens on. Without one the sheet shows no day field. */
  initialDay?: string;
  /** Where the figure in force came from. */
  hint: string;
  keyboardType: 'default' | 'decimal-pad' | 'numbers-and-punctuation';
  /**
   * The label of the action that keeps the figure in force as the athlete's own,
   * set only for a figure Veloq estimated. It saves `initial` from the day shown.
   */
  keepLabel?: string;
  /**
   * Called with the typed figure and the day it holds from. The sheet closes once
   * it is saved and stays open with the reason when it is not.
   */
  save: (text: string, day: string) => Promise<ThresholdSaveOutcome>;
}

export type ThresholdSaveOutcome =
  { saved: true } | { saved: false; field: 'value' | 'day'; reason: string };

/** Whether the figure in force is Veloq's estimate, which the athlete can keep as their own. */
export function offersKeep(figure: FfiThresholdFigure): boolean {
  return figure.source === FfiThresholdSource.Estimate && figure.value != null;
}

/** Whether a figure is a pace, which the athlete enters as minutes and seconds. */
export function isPace(field: FfiThresholdField): boolean {
  return field === FfiThresholdField.ThresholdPace;
}

/**
 * A figure's name on a sport's card. Running's power reads as threshold power,
 * since the figure is a power the run is judged against and not a cycling FTP.
 */
export function figureLabel(t: TFunction, sport: string, field: FfiThresholdField): string {
  switch (field) {
    case FfiThresholdField.Ftp:
      return sport === 'Run' ? t('thresholds.fields.runningPower') : t('thresholds.fields.ftp');
    case FfiThresholdField.ThresholdHr:
      return t('thresholds.fields.thresholdHr');
    case FfiThresholdField.MaxHr:
      return t('thresholds.fields.maxHr');
    case FfiThresholdField.RestingHr:
      return t('thresholds.fields.restingHr');
    case FfiThresholdField.ThresholdPace:
      return t('thresholds.fields.thresholdPace');
    default:
      return t('thresholds.fields.weightKg');
  }
}

/**
 * The figure the athlete set, in the athlete's unit, or null when the figure
 * comes from elsewhere or is unset. This is what an empty field clears. A pace
 * is not a number in the athlete's unit, so it is kept as its stored speed.
 */
function athleteFigure(figure: FfiThresholdFigure, isMetric: boolean): number | null {
  if (figure.source !== FfiThresholdSource.Athlete || figure.value == null) return null;
  if (isPace(figure.field)) return figure.value;
  return figureInUnit(figure.field, figure.value, isMetric);
}

/**
 * The figure in force as text in the athlete's unit, empty when there is none.
 * `swim` reads a pace per 100 m or 100 yd.
 */
export function effectiveText(figure: FfiThresholdFigure, isMetric: boolean, swim = false): string {
  if (figure.value == null) return '';
  return isPace(figure.field)
    ? formatPaceText(figure.value, isMetric, swim)
    : String(figureInUnit(figure.field, figure.value, isMetric));
}

/** The figure in force with its unit, as the row's value reads. */
export function figureValueText(
  t: TFunction,
  figure: FfiThresholdFigure,
  isMetric: boolean,
  swim = false
): string {
  if (figure.value == null) return t('thresholds.notSet');
  return `${effectiveText(figure, isMetric, swim)} ${fieldUnit(t, figure.field, isMetric, swim)}`;
}

/** Where the figure in force came from, the caption under its name. */
export function figureSource(t: TFunction, figure: FfiThresholdFigure): string {
  switch (figure.source) {
    case FfiThresholdSource.Athlete:
      return figure.effectiveFrom
        ? t('thresholds.source.athleteFrom', { day: figure.effectiveFrom })
        : t('thresholds.source.athlete');
    case FfiThresholdSource.SportSettings:
      return t('thresholds.source.sportSettings');
    case FfiThresholdSource.Profile:
      return t('thresholds.source.profile');
    case FfiThresholdSource.File:
      return t('thresholds.source.file');
    case FfiThresholdSource.Garmin:
      return t('thresholds.profileSource.garmin');
    case FfiThresholdSource.Phone:
      return t('thresholds.profileSource.phone');
    case FfiThresholdSource.HealthConnect:
      return t('thresholds.profileSource.healthConnect');
    case FfiThresholdSource.AppleHealth:
      return t('thresholds.profileSource.appleHealth');
    case FfiThresholdSource.Wellness:
      return t('thresholds.profileSource.wellness');
    case FfiThresholdSource.Estimate:
      return t('thresholds.profileSource.estimate');
    default:
      return '';
  }
}

/**
 * The hint under a threshold field whose figure the athlete has not typed in. An
 * inherited figure shows its value, unit and source, because the field is empty
 * for it and the number would otherwise show nowhere. The athlete's own figure
 * shows the day it holds from, since its value is already in the field. A figure
 * with no value is not set.
 */
export function figureHint(
  t: TFunction,
  figure: FfiThresholdFigure,
  isMetric: boolean,
  swim = false
): string {
  if (figure.value == null || figure.source == null) return t('thresholds.notSet');
  if (figure.source === FfiThresholdSource.Athlete) return figureSource(t, figure);
  return t('thresholds.inForce', {
    value: effectiveText(figure, isMetric, swim),
    unit: fieldUnit(t, figure.field, isMetric, swim),
    source: figureSource(t, figure),
  });
}

/**
 * What a figure's field holds once the athlete leaves it, in the stored unit.
 * A pace is read as minutes and seconds into metres per second; every other
 * figure is a number in the athlete's unit converted back.
 */
export function readFigureEntry(
  figure: FfiThresholdFigure,
  text: string,
  isMetric: boolean,
  swim = false
) {
  const own = athleteFigure(figure, isMetric);
  if (!isPace(figure.field)) {
    const isWeight = figure.field === FfiThresholdField.WeightKg;
    const entry = readThresholdEntry(text, own);
    return entry.kind === 'set'
      ? { kind: 'set' as const, value: fromThresholdDisplay(isWeight, entry.value, isMetric) }
      : entry;
  }
  if (text.trim() === '') return { kind: own === null ? 'unchanged' : 'clear' } as const;
  const value = parsePaceText(text, isMetric, swim);
  return value === null ? ({ kind: 'invalid' } as const) : ({ kind: 'set', value } as const);
}
