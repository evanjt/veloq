import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { useDiscardGuard } from '@/shared/app/useDiscardGuard';
import { paceUnitLabel } from '@/shared/format/format';
import { formatPaceText, parsePaceText, readEffectiveDay } from '@/shared/format/thresholdPace';
import { weightUnitLabel } from '@/shared/format/weight';
import { formatLocalDate } from '@/shared/time/localDay';
import { Button, SectionTitle, TextField } from '@/shared/ui';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import {
  FfiThresholdField,
  FfiThresholdSource,
  FfiZoneKind,
  FfiZoneSource,
  type FfiSportThresholds,
  type FfiThresholdFigure,
} from 'veloqrs';
import { useThresholdsScreen } from '../hooks/useThresholdsScreen';
import {
  fromThresholdDisplay,
  readThresholdEntry,
  toThresholdDisplay,
} from '../lib/thresholdEntry';
import { formatZoneEdges, readZoneEntry } from '../lib/zoneEntry';
import { SettingsCard } from './SettingsCard';

function fieldLabel(t: TFunction, field: FfiThresholdField): string {
  switch (field) {
    case FfiThresholdField.Ftp:
      return t('thresholds.fields.ftp');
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

/** The unit a field is entered in, the symbol every value of that kind prints with. */
function fieldUnit(t: TFunction, field: FfiThresholdField, isMetric: boolean): string {
  switch (field) {
    case FfiThresholdField.Ftp:
      return t('units.watts');
    case FfiThresholdField.WeightKg:
      return weightUnitLabel(isMetric);
    case FfiThresholdField.ThresholdPace:
      return paceUnitLabel(isMetric);
    default:
      return t('units.bpm');
  }
}

function sourceHint(t: TFunction, source: FfiThresholdSource): string {
  switch (source) {
    case FfiThresholdSource.Athlete:
      return t('thresholds.source.athlete');
    case FfiThresholdSource.SportSettings:
      return t('thresholds.source.sportSettings');
    default:
      return t('thresholds.source.file');
  }
}

const PROFILE = 'profile';

function sportTitle(t: TFunction, sport: string): string {
  if (sport === PROFILE) return t('thresholds.profile');
  if (sport === 'Ride') return t('thresholds.cycling');
  if (sport === 'Run') return t('thresholds.running');
  return sport;
}

/** The draft key of the day an edited figure holds from. */
function dayKey(key: string): string {
  return `${key}/day`;
}

/** The field key of a figure within the screen's draft. */
function draftKey(sport: string, field: FfiThresholdField): string {
  return `${sport}/${field}`;
}

/** Whether a figure is a pace, which the athlete enters as minutes and seconds. */
function isPace(field: FfiThresholdField): boolean {
  return field === FfiThresholdField.ThresholdPace;
}

/**
 * The figure the athlete set, in the athlete's unit, or null when the figure
 * comes from elsewhere or is unset. This is what an empty field clears. A pace
 * is not a number in the athlete's unit, so it has no such figure: see
 * {@link storedText}.
 */
function storedFigure(figure: FfiThresholdFigure, isMetric: boolean): number | null {
  const isWeight = figure.field === FfiThresholdField.WeightKg;
  if (figure.source !== FfiThresholdSource.Athlete || figure.value == null) return null;
  if (isPace(figure.field)) return figure.value;
  const display = toThresholdDisplay(isWeight, figure.value, isMetric);
  return isWeight ? Math.round(display * 10) / 10 : display;
}

/** The field's text before any edit: the athlete's own figure, or empty. */
function storedText(figure: FfiThresholdFigure, isMetric: boolean): string {
  const value = storedFigure(figure, isMetric);
  if (value === null) return '';
  return isPace(figure.field) ? formatPaceText(value, isMetric) : String(value);
}

interface FigureFieldProps {
  /** The sport the figure belongs to, or `profile` for the athlete's own. */
  sport: string;
  figure: FfiThresholdFigure;
  text: string;
  error: string | null;
  /** The day the edited figure will hold from; null while the figure is unedited. */
  dayText: string | null;
  dayError: string | null;
  onChangeText: (key: string, text: string) => void;
}

function FigureField({
  sport,
  figure,
  text,
  error,
  dayText,
  dayError,
  onChangeText,
}: FigureFieldProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const key = draftKey(sport, figure.field);
  const testID = `threshold-${sport}-${FfiThresholdField[figure.field]}`;
  let hint = t('thresholds.notSet');
  if (figure.value != null && figure.source != null) {
    hint =
      figure.source === FfiThresholdSource.Athlete && figure.effectiveFrom
        ? t('thresholds.source.athleteFrom', { day: figure.effectiveFrom })
        : sourceHint(t, figure.source);
  }

  return (
    <>
      <TextField
        label={fieldLabel(t, figure.field)}
        unit={fieldUnit(t, figure.field, isMetric)}
        value={text}
        onChangeText={(next) => onChangeText(key, next)}
        keyboardType={isPace(figure.field) ? 'numbers-and-punctuation' : 'decimal-pad'}
        hint={hint}
        error={error}
        testID={testID}
      />
      {dayText === null ? null : (
        <TextField
          label={t('thresholds.holdsFrom')}
          value={dayText}
          onChangeText={(next) => onChangeText(dayKey(key), next)}
          keyboardType="numbers-and-punctuation"
          hint={t('thresholds.holdsFromHint')}
          error={dayError}
          testID={`${testID}-day`}
        />
      )}
    </>
  );
}

/** One list of zone edges a sport's card edits. */
interface ZoneSpec {
  sport: string;
  kind: FfiZoneKind;
  upper: number[];
  source: FfiZoneSource;
}

/**
 * The zone lists a sport's card edits, power, heart rate, then pace for a
 * sport judged by it. The enums are
 * read when the screen renders rather than when the module loads, so a screen
 * that imports this one under a partial engine mock still loads.
 */
function zonesOf(sport: FfiSportThresholds): ZoneSpec[] {
  const pace = sport.paceZones;
  return [
    {
      sport: sport.sport,
      kind: FfiZoneKind.Power,
      upper: sport.powerZones,
      source: sport.powerZoneSource,
    },
    {
      sport: sport.sport,
      kind: FfiZoneKind.HeartRate,
      upper: sport.hrZones.upper,
      source: sport.hrZones.source,
    },
    ...(pace
      ? [{ sport: sport.sport, kind: FfiZoneKind.Pace, upper: pace.upper, source: pace.source }]
      : []),
  ];
}

/** The draft key of a zone list, apart from every figure's. */
function zoneDraftKey(zone: ZoneSpec): string {
  return `${zone.sport}/zones/${zone.kind}`;
}

/** The edges the athlete set, or null when the sport settings or the defaults answer. */
function storedZones(zone: ZoneSpec): number[] | null {
  return zone.source === FfiZoneSource.Athlete ? zone.upper : null;
}

/** The zone field's text before any edit: the athlete's own edges, or empty. */
function storedZoneText(zone: ZoneSpec): string {
  const stored = storedZones(zone);
  return stored === null ? '' : formatZoneEdges(stored);
}

function isZoneEdited(zone: ZoneSpec, draft: Draft): boolean {
  const text = draft.texts[zoneDraftKey(zone)];
  return text !== undefined && text !== storedZoneText(zone);
}

/** Where a zone list came from, with its edges when they are in the field's own unit. */
function zoneHint(t: TFunction, zone: ZoneSpec): string {
  if (zone.source === FfiZoneSource.Athlete) return t('thresholds.source.athlete');
  const source =
    zone.source === FfiZoneSource.SportSettings
      ? t('thresholds.source.sportSettings')
      : t('thresholds.zoneSource.default');
  // The default heart rate edges are percents of maximum heart rate, not bpm.
  if (zone.source === FfiZoneSource.Default && zone.kind === FfiZoneKind.HeartRate) return source;
  return t('thresholds.zoneHint', { edges: formatZoneEdges(zone.upper), source });
}

interface ZoneFieldProps {
  zone: ZoneSpec;
  text: string;
  error: string | null;
  onChangeText: (key: string, text: string) => void;
}

function ZoneField({ zone, text, error, onChangeText }: ZoneFieldProps) {
  const { t } = useTranslation();
  const isPace = zone.kind === FfiZoneKind.Pace;
  const isPower = zone.kind === FfiZoneKind.Power;
  const label = isPace
    ? t('thresholds.zoneEdges.pace')
    : isPower
      ? t('thresholds.zoneEdges.power')
      : t('thresholds.zoneEdges.hr');
  const unit = isPace
    ? t('thresholds.zoneUnitPace')
    : isPower
      ? t('thresholds.zoneUnitPower')
      : t('units.bpm');
  return (
    <TextField
      label={label}
      unit={unit}
      value={text}
      onChangeText={(next) => onChangeText(zoneDraftKey(zone), next)}
      keyboardType="numbers-and-punctuation"
      hint={zoneHint(t, zone)}
      error={error}
      testID={`zones-${zone.sport}-${FfiZoneKind[zone.kind]}`}
    />
  );
}

function withoutKey(record: Record<string, string>, key: string): Record<string, string> {
  const { [key]: _dropped, ...rest } = record;
  return rest;
}

/** Whether a figure's draft differs from the stored one, so Done has something to write. */
function isEdited(figure: FfiThresholdFigure, sport: string, draft: Draft, isMetric: boolean) {
  const text = draft.texts[draftKey(sport, figure.field)];
  return text !== undefined && text !== storedText(figure, isMetric);
}

/**
 * What a figure's field holds once the athlete leaves it, in the stored unit.
 * A pace is read as minutes and seconds into metres per second; every other
 * figure is a number in the athlete's unit converted back.
 */
function readFigureEntry(figure: FfiThresholdFigure, text: string, isMetric: boolean) {
  if (!isPace(figure.field)) {
    const isWeight = figure.field === FfiThresholdField.WeightKg;
    const entry = readThresholdEntry(text, storedFigure(figure, isMetric));
    return entry.kind === 'set'
      ? { kind: 'set' as const, value: fromThresholdDisplay(isWeight, entry.value, isMetric) }
      : entry;
  }
  if (text.trim() === '') {
    return { kind: storedFigure(figure, isMetric) === null ? 'unchanged' : 'clear' } as const;
  }
  const value = parsePaceText(text, isMetric);
  return value === null ? ({ kind: 'invalid' } as const) : ({ kind: 'set', value } as const);
}

interface Draft {
  /** What each field shows, keyed by `draftKey`, for the fields the athlete has typed in. */
  texts: Record<string, string>;
  /** Why a field's text is refused on Done, keyed the same way. */
  errors: Record<string, string>;
}

/** The athlete's own figures first, then each sport's. */
function groupsOf(data: {
  profile: FfiThresholdFigure[];
  sports: { sport: string; figures: FfiThresholdFigure[] }[];
}) {
  return [{ sport: PROFILE, figures: data.profile }, ...data.sports];
}

const NO_DRAFT: Draft = { texts: {}, errors: {} };

function SportThresholds({
  sport,
  zones,
  draft,
  today,
  onChangeText,
}: {
  sport: { sport: string; figures: FfiThresholdFigure[] };
  /** The sport's zone lists, none for the athlete's own figures. */
  zones: ZoneSpec[];
  draft: Draft;
  today: string;
  onChangeText: FigureFieldProps['onChangeText'];
}) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  return (
    <>
      <SectionTitle level="group" testID={`threshold-group-${sport.sport}`}>
        {sportTitle(t, sport.sport)}
      </SectionTitle>
      <SettingsCard>
        <View style={styles.group}>
          {sport.figures.map((figure) => {
            const key = draftKey(sport.sport, figure.field);
            const text = draft.texts[key] ?? storedText(figure, isMetric);
            const showDay = isEdited(figure, sport.sport, draft, isMetric) && text.trim() !== '';
            return (
              <FigureField
                key={figure.field}
                sport={sport.sport}
                figure={figure}
                text={text}
                error={draft.errors[key] ?? null}
                dayText={showDay ? (draft.texts[dayKey(key)] ?? today) : null}
                dayError={draft.errors[dayKey(key)] ?? null}
                onChangeText={onChangeText}
              />
            );
          })}
          {zones.map((zone) => {
            const key = zoneDraftKey(zone);
            return (
              <ZoneField
                key={key}
                zone={zone}
                text={draft.texts[key] ?? storedZoneText(zone)}
                error={draft.errors[key] ?? null}
                onChangeText={onChangeText}
              />
            );
          })}
        </View>
      </SettingsCard>
    </>
  );
}

/**
 * The figures the engine judges the athlete's rides and runs against, each set
 * by hand or read from the sport settings or the activity files, each sport's
 * power and heart rate zone edges, and the percentages Veloq's heart rate zones
 * default to.
 *
 * Typing edits a draft. Done writes every changed figure and zone list once,
 * and refuses the whole save when any entry is not a positive number or a zone
 * list is not edges each above the one before. Cancel drops the draft.
 * A figure is set from the day the athlete chooses, today by default, so rides before it keep the figure they were
 * scored against; clearing removes the figure in force, and the one before it
 * answers again.
 */
export function AthleteThresholds() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { data, failed, setFigure, setZones } = useThresholdsScreen();
  const [draft, setDraft] = useState<Draft>(NO_DRAFT);
  const zones = data ? data.sports.flatMap(zonesOf) : [];
  const dirty =
    data !== undefined &&
    data !== null &&
    (groupsOf(data).some((sport) =>
      sport.figures.some((figure) => isEdited(figure, sport.sport, draft, isMetric))
    ) ||
      zones.some((zone) => isZoneEdited(zone, draft)));
  useDiscardGuard(dirty);

  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };
  if (failed) {
    return (
      <Text style={[styles.note, note]} testID="athlete-thresholds-failed">
        {t('thresholds.loadFailed')}
      </Text>
    );
  }
  if (!data) return null;

  const onChangeText = (key: string, text: string) =>
    setDraft((current) => ({
      texts: { ...current.texts, [key]: text },
      errors: withoutKey(current.errors, key),
    }));
  const cancel = () => setDraft(NO_DRAFT);
  const today = formatLocalDate(new Date());

  const done = async () => {
    const writes: {
      sport: string;
      field: FfiThresholdField;
      value: number | null;
      effectiveFrom: string | null;
      key: string;
    }[] = [];
    const errors: Record<string, string> = {};
    for (const sport of groupsOf(data)) {
      for (const figure of sport.figures) {
        if (!isEdited(figure, sport.sport, draft, isMetric)) continue;
        const key = draftKey(sport.sport, figure.field);
        const text = draft.texts[key] ?? '';
        const entry = readFigureEntry(figure, text, isMetric);
        const day = readEffectiveDay(draft.texts[dayKey(key)] ?? '', today);
        if (entry.kind === 'invalid') {
          errors[key] = t(isPace(figure.field) ? 'thresholds.invalidPace' : 'thresholds.invalid');
        } else if (entry.kind === 'set' && day === null) {
          errors[dayKey(key)] = t('thresholds.invalidDay');
        } else if (entry.kind !== 'unchanged') {
          writes.push({
            sport: sport.sport,
            field: figure.field,
            value: entry.kind === 'set' ? entry.value : null,
            effectiveFrom: entry.kind === 'set' ? day : (figure.effectiveFrom ?? null),
            key,
          });
        }
      }
    }
    const zoneWrites: { zone: ZoneSpec; upper: number[] | null; key: string }[] = [];
    for (const zone of zones) {
      if (!isZoneEdited(zone, draft)) continue;
      const key = zoneDraftKey(zone);
      const entry = readZoneEntry(draft.texts[key] ?? '', storedZones(zone));
      if (entry.kind === 'invalid') {
        errors[key] = t('thresholds.zonesInvalid');
      } else if (entry.kind !== 'unchanged') {
        zoneWrites.push({ zone, upper: entry.kind === 'set' ? entry.upper : null, key });
      }
    }
    if (Object.keys(errors).length > 0) {
      setDraft((current) => ({ ...current, errors }));
      return;
    }
    const refused: Record<string, string> = {};
    for (const write of writes) {
      try {
        await setFigure(write.sport, write.field, write.value, write.effectiveFrom);
      } catch {
        refused[write.key] = t('thresholds.invalid');
      }
    }
    for (const write of zoneWrites) {
      try {
        await setZones(write.zone.sport, write.zone.kind, write.upper);
      } catch {
        refused[write.key] = t('thresholds.zonesInvalid');
      }
    }
    setDraft(Object.keys(refused).length > 0 ? { texts: draft.texts, errors: refused } : NO_DRAFT);
  };

  return (
    <View testID="athlete-thresholds">
      {dirty ? (
        <View style={styles.editActions}>
          <Button
            testID="athlete-thresholds-cancel"
            label={t('common.cancel')}
            variant="secondary"
            size="sm"
            onPress={cancel}
          />
          <Button
            testID="athlete-thresholds-done"
            label={t('common.done')}
            variant="primary"
            size="sm"
            onPress={done}
          />
        </View>
      ) : null}
      <Text style={[styles.note, note]}>{t('thresholds.description')}</Text>
      {groupsOf(data).map((sport) => (
        <SportThresholds
          key={sport.sport}
          sport={sport}
          zones={zones.filter((zone) => zone.sport === sport.sport)}
          draft={draft}
          today={today}
          onChangeText={onChangeText}
        />
      ))}
      <SectionTitle level="group" testID="threshold-zones-header">
        {t('thresholds.zones')}
      </SectionTitle>
      <Text style={[styles.note, note]} testID="threshold-zone-defaults">
        {t('thresholds.zoneDefaults', {
          percents: data.hrZoneDefaultPercents.join(', '),
        })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { padding: spacing.md, gap: spacing.md },
  editActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginHorizontal: layout.screenPadding,
    marginVertical: spacing.sm,
  },
  note: {
    ...typography.bodySmall,
    marginHorizontal: layout.screenPadding,
    marginVertical: spacing.sm,
  },
});
