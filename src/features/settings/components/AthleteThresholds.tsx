import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { useDiscardGuard } from '@/shared/app/useDiscardGuard';
import { weightUnitLabel } from '@/shared/format/weight';
import { Button, SectionTitle, TextField } from '@/shared/ui';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { FfiThresholdField, FfiThresholdSource, type FfiThresholdFigure } from 'veloqrs';
import { useThresholdsScreen } from '../hooks/useThresholdsScreen';
import {
  fromThresholdDisplay,
  readThresholdEntry,
  toThresholdDisplay,
} from '../lib/thresholdEntry';
import { settingsStyles } from './settingsStyles';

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

/** The field key of a figure within the screen's draft. */
function draftKey(sport: string, field: FfiThresholdField): string {
  return `${sport}/${field}`;
}

/**
 * The figure the athlete set, in the athlete's unit, or null when the figure
 * comes from elsewhere or is unset. This is what an empty field clears.
 */
function storedFigure(figure: FfiThresholdFigure, isMetric: boolean): number | null {
  const isWeight = figure.field === FfiThresholdField.WeightKg;
  if (figure.source !== FfiThresholdSource.Athlete || figure.value == null) return null;
  const display = toThresholdDisplay(isWeight, figure.value, isMetric);
  return isWeight ? Math.round(display * 10) / 10 : display;
}

/** The field's text before any edit: the athlete's own figure, or empty. */
function storedText(figure: FfiThresholdFigure, isMetric: boolean): string {
  const value = storedFigure(figure, isMetric);
  return value === null ? '' : String(value);
}

interface FigureFieldProps {
  /** The sport the figure belongs to, or `profile` for the athlete's own. */
  sport: string;
  figure: FfiThresholdFigure;
  text: string;
  error: string | null;
  onChangeText: (key: string, text: string) => void;
}

function FigureField({ sport, figure, text, error, onChangeText }: FigureFieldProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const hint =
    figure.value == null || figure.source == null
      ? t('thresholds.notSet')
      : sourceHint(t, figure.source);

  return (
    <TextField
      label={fieldLabel(t, figure.field)}
      unit={fieldUnit(t, figure.field, isMetric)}
      value={text}
      onChangeText={(next) => onChangeText(draftKey(sport, figure.field), next)}
      keyboardType="decimal-pad"
      hint={hint}
      error={error}
      testID={`threshold-${sport}-${FfiThresholdField[figure.field]}`}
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
  draft,
  onChangeText,
}: {
  sport: { sport: string; figures: FfiThresholdFigure[] };
  draft: Draft;
  onChangeText: FigureFieldProps['onChangeText'];
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  return (
    <>
      <SectionTitle level="group" testID={`threshold-group-${sport.sport}`}>
        {sportTitle(t, sport.sport)}
      </SectionTitle>
      <View style={[settingsStyles.sectionCard, isDark && settingsStyles.sectionCardDark]}>
        <View style={styles.group}>
          {sport.figures.map((figure) => {
            const key = draftKey(sport.sport, figure.field);
            return (
              <FigureField
                key={figure.field}
                sport={sport.sport}
                figure={figure}
                text={draft.texts[key] ?? storedText(figure, isMetric)}
                error={draft.errors[key] ?? null}
                onChangeText={onChangeText}
              />
            );
          })}
        </View>
      </View>
    </>
  );
}

/**
 * The figures the engine judges the athlete's rides and runs against, each set
 * by hand or read from the sport settings or the activity files, and the
 * percentages Veloq's heart rate zones default to.
 *
 * Typing edits a draft. Done writes every changed figure once, and refuses the
 * whole save when any entry is not a positive number. Cancel drops the draft.
 */
export function AthleteThresholds() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { data, failed, setFigure } = useThresholdsScreen();
  const [draft, setDraft] = useState<Draft>(NO_DRAFT);
  const dirty =
    data !== undefined &&
    data !== null &&
    groupsOf(data).some((sport) =>
      sport.figures.some((figure) => isEdited(figure, sport.sport, draft, isMetric))
    );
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

  const done = async () => {
    const writes: { sport: string; field: FfiThresholdField; value: number | null; key: string }[] =
      [];
    const errors: Record<string, string> = {};
    for (const sport of groupsOf(data)) {
      for (const figure of sport.figures) {
        if (!isEdited(figure, sport.sport, draft, isMetric)) continue;
        const key = draftKey(sport.sport, figure.field);
        const isWeight = figure.field === FfiThresholdField.WeightKg;
        const entry = readThresholdEntry(draft.texts[key] ?? '', storedFigure(figure, isMetric));
        if (entry.kind === 'invalid') {
          errors[key] = t('thresholds.invalid');
        } else if (entry.kind !== 'unchanged') {
          writes.push({
            sport: sport.sport,
            field: figure.field,
            value:
              entry.kind === 'set' ? fromThresholdDisplay(isWeight, entry.value, isMetric) : null,
            key,
          });
        }
      }
    }
    if (Object.keys(errors).length > 0) {
      setDraft((current) => ({ ...current, errors }));
      return;
    }
    const refused: Record<string, string> = {};
    for (const write of writes) {
      try {
        await setFigure(write.sport, write.field, write.value);
      } catch {
        refused[write.key] = t('thresholds.invalid');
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
          draft={draft}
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
