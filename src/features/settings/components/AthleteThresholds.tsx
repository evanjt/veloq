import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { useDiscardGuard } from '@/shared/app/useDiscardGuard';
import { readEffectiveDay } from '@/shared/format/thresholdPace';
import { formatLocalDate } from '@/shared/time/localDay';
import { Button, Row, RowGroup, SectionTitle, TextField } from '@/shared/ui';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import {
  FfiThresholdField,
  FfiZoneKind,
  FfiZoneSource,
  type FfiSportThresholds,
  type FfiThresholdFigure,
} from 'veloqrs';
import { useThresholdsScreen } from '../hooks/useThresholdsScreen';
import { settingsStyles } from './settingsStyles';
import { fieldUnit } from '../lib/thresholdEntry';
import {
  effectiveText,
  figureLabel,
  figureHint,
  figureSource,
  figureValueText,
  isPace,
  offersKeep,
  readFigureEntry,
  type ThresholdSaveOutcome,
} from '../lib/thresholdEditor';
import { openThresholdEditor } from '../lib/thresholdEditorSheet';
import { formatZoneEdges, readZoneEntry, zoneTableCells } from '../lib/zoneEntry';
import { InfoButton } from '@/shared/ui/InfoButton';
import { SettingsCard } from './SettingsCard';
import { ProfileSection } from './ProfileSection';

const PROFILE = 'profile';

function sportTitle(t: TFunction, sport: string): string {
  if (sport === PROFILE) return t('thresholds.profile');
  if (sport === 'Ride') return t('thresholds.cycling');
  if (sport === 'Run') return t('thresholds.running');
  if (sport === 'Swim') return t('thresholds.swimming');
  return sport;
}

interface FigureRowProps {
  /** The sport the figure belongs to, or `profile` for the athlete's own. */
  sport: string;
  figure: FfiThresholdFigure;
  today: string;
  save: (figure: FfiThresholdFigure, text: string, day: string) => Promise<ThresholdSaveOutcome>;
}

/** One figure: its name over where it comes from, its value at the right, a tap opens its editor. */
function FigureRow({ sport, figure, today, save }: FigureRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const testID = `threshold-${sport}-${FfiThresholdField[figure.field]}`;
  const label = figureLabel(t, sport, figure.field);
  const swim = sport === 'Swim';
  const value = figureValueText(t, figure, isMetric, swim);
  const source = figureSource(t, figure);
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };

  const open = () =>
    void openThresholdEditor({
      label,
      unit: fieldUnit(t, figure.field, isMetric, swim),
      initial: effectiveText(figure, isMetric, swim),
      initialDay: today,
      hint: figureHint(t, figure, isMetric, swim),
      keyboardType: isPace(figure.field) ? 'numbers-and-punctuation' : 'decimal-pad',
      ...(offersKeep(figure) ? { keepLabel: t('thresholds.keepEstimate') } : {}),
      save: (text, day) => save(figure, text, day),
    });

  return (
    <Row
      testID={testID}
      behaviour="navigate"
      onPress={open}
      accessibilityLabel={[label, value, source].filter(Boolean).join(', ')}
      value={value}
      valueTestID={`${testID}-value`}
    >
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        {source ? (
          <Text style={[styles.caption, note]} testID={`${testID}-source`}>
            {source}
          </Text>
        ) : null}
      </View>
    </Row>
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
 * sport judged by it. The engine sends no power zones for a sport measured
 * without power, so no power list is offered for it. The enums are
 * read when the screen renders rather than when the module loads, so a screen
 * that imports this one under a partial engine mock still loads.
 */
function zonesOf(sport: FfiSportThresholds): ZoneSpec[] {
  const pace = sport.paceZones;
  return [
    ...(sport.powerZones.length > 0
      ? [
          {
            sport: sport.sport,
            kind: FfiZoneKind.Power,
            upper: sport.powerZones,
            source: sport.powerZoneSource,
          },
        ]
      : []),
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

/** Where a zone list came from, in the words the screen shows beneath its table. */
function zoneCaption(t: TFunction, zone: ZoneSpec): string {
  if (zone.source === FfiZoneSource.Athlete) return t('thresholds.source.athlete');
  return zone.source === FfiZoneSource.SportSettings
    ? t('thresholds.source.sportSettings')
    : t('thresholds.zoneSource.default');
}

/**
 * Whether a zone list's edges are drawn as a table. The default heart rate
 * edges are percents of maximum heart rate, not bpm, so only their source shows.
 */
function drawsZoneTable(zone: ZoneSpec): boolean {
  return !(zone.source === FfiZoneSource.Default && zone.kind === FfiZoneKind.HeartRate);
}

interface ZoneFieldProps {
  zone: ZoneSpec;
  text: string;
  error: string | null;
  onChangeText: (key: string, text: string) => void;
}

function ZoneField({ zone, text, error, onChangeText }: ZoneFieldProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const paceZone = zone.kind === FfiZoneKind.Pace;
  const isPower = zone.kind === FfiZoneKind.Power;
  const label = paceZone
    ? t('thresholds.zoneEdges.pace')
    : isPower
      ? t('thresholds.zoneEdges.power')
      : t('thresholds.zoneEdges.hr');
  const unit = paceZone
    ? t('thresholds.zoneUnitPace')
    : isPower
      ? t('thresholds.zoneUnitPower')
      : t('units.bpm');
  const note = { color: isDark ? darkColors.textSecondary : colors.textSecondary };
  const testID = `zones-${zone.sport}-${FfiZoneKind[zone.kind]}`;
  return (
    <>
      <TextField
        label={label}
        unit={unit}
        value={text}
        onChangeText={(next) => onChangeText(zoneDraftKey(zone), next)}
        keyboardType="numbers-and-punctuation"
        error={error}
        testID={testID}
      />
      {drawsZoneTable(zone) ? (
        <View style={styles.zoneTable} testID={`${testID}-table`}>
          {zoneTableCells(zone.upper).map((cell) => (
            <View key={cell.zone} style={styles.zoneCell}>
              <Text style={[styles.zoneLabel, note]}>{`Z${cell.zone}`}</Text>
              <Text style={[styles.zoneValue, note]}>
                {cell.top === null ? t('thresholds.zoneOpenTop') : String(cell.top)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      <Text style={[styles.caption, note]} testID={`${testID}-source`}>
        {zoneCaption(t, zone)}
      </Text>
    </>
  );
}

function withoutKey(record: Record<string, string>, key: string): Record<string, string> {
  const { [key]: _dropped, ...rest } = record;
  return rest;
}

interface Draft {
  /** What each zone field shows, keyed by `zoneDraftKey`, for the fields the athlete has typed in. */
  texts: Record<string, string>;
  /** Why a field's text is refused on Done, keyed the same way. */
  errors: Record<string, string>;
}

/** The fitness and fatigue days are read by the engine and not entered on this screen. */
function isDaysField(field: FfiThresholdField): boolean {
  return field === FfiThresholdField.FitnessDays || field === FfiThresholdField.FatigueDays;
}

/** The athlete's own figures first, then each sport's. */
function groupsOf(data: {
  profile: FfiThresholdFigure[];
  sports: { sport: string; figures: FfiThresholdFigure[] }[];
}) {
  return [
    { sport: PROFILE, figures: data.profile.filter((f) => !isDaysField(f.field)) },
    ...data.sports,
  ];
}

const NO_DRAFT: Draft = { texts: {}, errors: {} };

function SportThresholds({
  sport,
  zones,
  draft,
  today,
  onChangeText,
  saveFigure,
}: {
  sport: { sport: string; figures: FfiThresholdFigure[] };
  /** The sport's zone lists, none for the athlete's own figures. */
  zones: ZoneSpec[];
  draft: Draft;
  today: string;
  onChangeText: (key: string, text: string) => void;
  saveFigure: (
    sport: string,
    figure: FfiThresholdFigure,
    text: string,
    day: string
  ) => Promise<ThresholdSaveOutcome>;
}) {
  const { t } = useTranslation();
  return (
    <>
      <SectionTitle
        level="group"
        testID={`threshold-group-${sport.sport}`}
        style={settingsStyles.groupLabel}
      >
        {sportTitle(t, sport.sport)}
      </SectionTitle>
      <SettingsCard>
        <RowGroup inset="none">
          {sport.figures.map((figure) => (
            <FigureRow
              key={figure.field}
              sport={sport.sport}
              figure={figure}
              today={today}
              save={(target, text, day) => saveFigure(sport.sport, target, text, day)}
            />
          ))}
        </RowGroup>
        {zones.length > 0 ? (
          <View style={styles.group}>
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
        ) : null}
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
 * A figure is a row showing the one in force and where it came from. A tap opens
 * its editor sheet: Done there writes the figure from the day the athlete
 * chooses, today by default, so rides before it keep the figure they were scored
 * against, and Cancel writes nothing. Clearing the field removes the figure in
 * force, and the one before it answers again.
 *
 * Zone edges edit a draft. Done writes every changed list once, and refuses the
 * whole save when any list is not edges each above the one before. Cancel drops
 * the draft.
 */
export function AthleteThresholds() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { data, failed, setFigure, setZones } = useThresholdsScreen();
  const [draft, setDraft] = useState<Draft>(NO_DRAFT);
  const zones = data ? data.sports.flatMap(zonesOf) : [];
  const dirty = zones.some((zone) => isZoneEdited(zone, draft));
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

  const saveFigure = async (
    sport: string,
    figure: FfiThresholdFigure,
    text: string,
    dayText: string
  ): Promise<ThresholdSaveOutcome> => {
    const entry = readFigureEntry(figure, text, isMetric, sport === 'Swim');
    if (entry.kind === 'invalid') {
      const reason = t(isPace(figure.field) ? 'thresholds.invalidPace' : 'thresholds.invalid');
      return { saved: false, field: 'value', reason };
    }
    if (entry.kind === 'unchanged') return { saved: true };
    const day = readEffectiveDay(dayText, today);
    if (entry.kind === 'set' && day === null) {
      return { saved: false, field: 'day', reason: t('thresholds.invalidDay') };
    }
    try {
      await setFigure(
        sport,
        figure.field,
        entry.kind === 'set' ? entry.value : null,
        entry.kind === 'set' ? day : (figure.effectiveFrom ?? null)
      );
    } catch {
      return { saved: false, field: 'value', reason: t('thresholds.invalid') };
    }
    return { saved: true };
  };

  const done = async () => {
    const errors: Record<string, string> = {};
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
      <View style={styles.intro}>
        <Text style={[styles.introText, note]}>{t('thresholds.intro')}</Text>
        <InfoButton
          testID="athlete-thresholds-info"
          title={t('thresholds.explainerTitle')}
          message={[
            t('thresholds.description'),
            t('thresholds.zoneDefaults', { percents: data.hrZoneDefaultPercents.join(', ') }),
          ].join('\n\n')}
        />
      </View>
      <ProfileSection
        days={data.profile.filter((f) => isDaysField(f.field))}
        setFigure={setFigure}
      />
      {groupsOf(data).map((sport) => (
        <SportThresholds
          key={sport.sport}
          sport={sport}
          zones={zones.filter((zone) => zone.sport === sport.sport)}
          draft={draft}
          today={today}
          onChangeText={onChangeText}
          saveFigure={saveFigure}
        />
      ))}
      <SectionTitle level="group" testID="threshold-zones-header" style={settingsStyles.groupLabel}>
        {t('thresholds.zones')}
      </SectionTitle>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { padding: spacing.md, gap: spacing.md },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: typography.bodySmallBold,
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
  intro: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: layout.screenPadding,
    marginVertical: spacing.sm,
  },
  introText: { ...typography.bodySmall, flex: 1 },
  zoneTable: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  zoneCell: { alignItems: 'center' },
  zoneLabel: typography.caption,
  zoneValue: typography.bodySmall,
  caption: typography.caption,
});
