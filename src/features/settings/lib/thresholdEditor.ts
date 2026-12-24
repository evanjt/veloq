import type { TFunction } from 'i18next';
import {
  FfiSourceKind,
  FfiThresholdField,
  FfiThresholdSource,
  type FfiProfileFieldEntry,
  type FfiThresholdFigure,
  type FfiThresholdsScreenData,
} from 'veloqrs';
import { formatPaceText } from '@/shared/format/thresholdPace';
import { figureInUnit, fieldUnit } from './thresholdEntry';

/** A sport's name on the thresholds pages. */
export function sportTitle(t: TFunction, sport: string): string {
  if (sport === 'Ride') return t('thresholds.cycling');
  if (sport === 'Run') return t('thresholds.running');
  if (sport === 'Swim') return t('thresholds.swimming');
  return sport;
}

/** Whether a figure is a pace, which reads as minutes and seconds. */
function isPace(field: FfiThresholdField): boolean {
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

/** A stored value as text in the athlete's unit. `swim` reads a pace per 100 m or 100 yd. */
function valueInUnit(field: FfiThresholdField, value: number, isMetric: boolean, swim: boolean) {
  return isPace(field)
    ? formatPaceText(value, isMetric, swim)
    : String(figureInUnit(field, value, isMetric));
}

/** The figure in force with its unit, as the row's value reads, empty when no source gives one. */
export function figureValueText(
  t: TFunction,
  figure: FfiThresholdFigure,
  isMetric: boolean,
  swim = false
): string {
  if (figure.value == null) return '';
  return `${valueInUnit(figure.field, figure.value, isMetric, swim)} ${fieldUnit(t, figure.field, isMetric, swim)}`;
}

/** The name a source goes by in a list of sources, or null for a source that is not a provider. */
function thresholdSourceName(t: TFunction, source: FfiThresholdSource): string | null {
  switch (source) {
    case FfiThresholdSource.SportSettings:
    case FfiThresholdSource.Profile:
    case FfiThresholdSource.IntervalsIcu:
      return t('sources.kind.intervals');
    case FfiThresholdSource.File:
      return t('sources.kind.files');
    case FfiThresholdSource.Garmin:
      return t('sources.kind.garmin');
    case FfiThresholdSource.Phone:
      return t('sources.kind.phone');
    case FfiThresholdSource.HealthConnect:
      return t('sources.kind.healthConnect');
    case FfiThresholdSource.AppleHealth:
      return t('sources.kind.appleHealth');
    default:
      return null;
  }
}

/** The name a source kind goes by in a list of sources. */
function sourceKindName(t: TFunction, kind: FfiSourceKind): string {
  switch (kind) {
    case FfiSourceKind.Intervals:
      return t('sources.kind.intervals');
    case FfiSourceKind.Garmin:
      return t('sources.kind.garmin');
    case FfiSourceKind.Files:
      return t('sources.kind.files');
    case FfiSourceKind.Phone:
      return t('sources.kind.phone');
    case FfiSourceKind.HealthConnect:
      return t('sources.kind.healthConnect');
    default:
      return t('sources.kind.appleHealth');
  }
}

/** Where the figure in force came from, the caption under its name, empty when no source gives it. */
export function figureSource(t: TFunction, figure: FfiThresholdFigure): string {
  switch (figure.source) {
    case FfiThresholdSource.SportSettings:
    case FfiThresholdSource.Profile:
    case FfiThresholdSource.IntervalsIcu:
      return t('thresholds.profileSource.intervals');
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
    case FfiThresholdSource.Default:
      return t('thresholds.zoneSource.default');
    default:
      return '';
  }
}

/** One line under a row for each other source's value of a figure: the source's name and the value. */
export function figureOtherLines(
  t: TFunction,
  figure: FfiThresholdFigure,
  isMetric: boolean,
  swim = false
): string[] {
  return figure.others.flatMap((other) => {
    const source = thresholdSourceName(t, other.source);
    if (source === null) return [];
    const value = `${valueInUnit(figure.field, other.value, isMetric, swim)} ${fieldUnit(t, figure.field, isMetric, swim)}`;
    return [t('thresholds.otherValue', { source, value })];
  });
}

/** One line under a profile field for each other source's value: the source's name and the value. */
export function profileOtherLines(t: TFunction, entry: FfiProfileFieldEntry): string[] {
  return entry.others.map((other) =>
    t('thresholds.otherValue', { source: sourceKindName(t, other.source), value: other.value })
  );
}

/**
 * The providers that gave a value anywhere on the page, each named once in the
 * order they first appear.
 */
export function sourceNamesOf(
  t: TFunction,
  data: FfiThresholdsScreenData,
  fields: readonly FfiProfileFieldEntry[]
): string[] {
  const figures = [...data.profile, ...data.sports.flatMap((sport) => sport.figures)];
  const names = [
    ...figures.flatMap((figure) =>
      [figure.source, ...figure.others.map((other) => other.source)].map((source) =>
        source == null ? null : thresholdSourceName(t, source)
      )
    ),
    ...fields.flatMap((entry) => [
      entry.source == null ? null : sourceKindName(t, entry.source),
      ...entry.others.map((other) => sourceKindName(t, other.source)),
    ]),
  ];
  return [...new Set(names.filter((name): name is string => name !== null))];
}
