import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  barSteps,
  itemsFromBody,
  sportName,
  totalSeconds,
  type StepKind,
} from '@/features/fitness';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { useSheetOpener, useSheetRequest } from '@/shared/app/sheetRequest';
import { useTheme } from '@/shared/app';
import { formatDuration, formatShortDateWithWeekday } from '@/shared/format/format';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import { Button, SheetActions, SheetHeader, Stack, ToggleButtonRow, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing, zoneColorsDark, zoneColorsLight } from '@/theme';

import { stemOf } from '../lib/workoutFile';

const SPORTS = ['Run', 'Ride', 'Swim'] as const;
const PICK_AHEAD_DAYS = 730;
const BAR_HEIGHT = spacing.md;

/** The zone each kind of step is drawn in on the bar, as in the step builder. */
const KIND_ZONE: Record<StepKind, 'zone1' | 'zone2' | 'zone3' | 'zone4'> = {
  warmUp: 'zone1',
  work: 'zone4',
  recover: 'zone2',
  coolDown: 'zone1',
  open: 'zone3',
};

/**
 * A workout file read, before anything is written: its bar and steps, its sport, and what the
 * steps do not carry. A file with no sport asks for one. A refused file says why, and points a
 * recording to the activity import and a strength file to the strength import. Add to a day and
 * Save for reuse each write once, and the screen that opened this gives the Undo.
 */
export function PlanFileSheet() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const openSheet = useSheetOpener();
  const { input, resolve } = useSheetRequest<'sheets/plan-file'>();
  const [picked, setPicked] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const items = useMemo(
    () => (input?.read.refusal == null && input ? itemsFromBody(input.read.steps) : null),
    [input]
  );
  if (!input) return null;

  const { read, fileName, today } = input;
  const sport = read.sport ?? picked;
  const chosenDay = day ?? today;
  const name = (read.name ?? '').trim() || stemOf(fileName);
  const zones = isDark ? zoneColorsDark : zoneColorsLight;
  const ready = read.refusal == null && items != null && sport != null;

  const answer = (action: 'add' | 'save') => {
    if (!ready || sport == null) return;
    resolve({ action, sport, name, day: chosenDay });
  };
  const pickDay = async () => {
    const result = await openSheet('sheets/pick-date', {
      title: t('planLibrary.fileDay'),
      chosen: chosenDay,
      first: today,
      last: formatLocalDate(addLocalDays(new Date(`${today}T12:00:00`), PICK_AHEAD_DAYS)),
    });
    if (result.kind === 'selected') setDay(result.value);
  };
  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-file-cancel',
    confirm: {
      label: t('planLibrary.addToDay'),
      onPress: () => answer('add'),
      disabled: !ready,
      testID: 'plan-file-add',
    },
  };

  const refusal =
    read.refusal == null
      ? null
      : read.refusal === 'activity'
        ? t('planLibrary.fileActivity')
        : read.refusal === 'not_endurance'
          ? t('planLibrary.fileStrength')
          : t('planLibrary.fileRefused', { reason: read.reason ?? '' });
  const bar = items ? barSteps(items) : [];
  const total = items ? totalSeconds(items) : null;
  const notCarried = read.notCarried.map((n) => n.detail).filter((d) => d !== '');

  return (
    <SheetScrollView testID="plan-file-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={name} {...actions} />
      <View style={styles.body}>
        <Stack gap="md">
          {refusal != null ? (
            <Stack gap="sm">
              <Txt role="body" testID="plan-file-refusal">
                {refusal}
              </Txt>
              {read.refusal === 'activity' ? (
                <Button
                  testID="plan-file-to-import"
                  label={t('planLibrary.fileOpenImport')}
                  variant="secondary"
                  onPress={() => navigateTo({ pathname: '/import-collection' })}
                />
              ) : null}
            </Stack>
          ) : (
            <>
              {bar.length > 0 ? (
                <View style={styles.bar} testID="plan-file-bar">
                  {bar.map((s, i) => (
                    <View
                      key={i}
                      style={{
                        flex: s.length.by === 'time' ? s.length.seconds : 60,
                        backgroundColor: zones[KIND_ZONE[s.kind]],
                      }}
                    />
                  ))}
                </View>
              ) : null}
              <Txt role="caption" tone="secondary" testID="plan-file-summary">
                {[
                  t('planLibrary.fileSteps', { count: bar.length }),
                  total != null ? formatDuration(total) : '',
                  sport != null ? sportName(sport, t) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Txt>
              {read.sport == null ? (
                <Stack gap="xs">
                  <Txt role="caption" tone="secondary">
                    {t('planLibrary.fileNeedsSport')}
                  </Txt>
                  <ToggleButtonRow
                    layout="hug"
                    testID="plan-file-sport"
                    value={picked ?? ''}
                    onValueChange={setPicked}
                    options={SPORTS.map((value) => ({
                      value,
                      label: sportName(value, t),
                      testID: `plan-file-sport-${value}`,
                    }))}
                  />
                </Stack>
              ) : null}
              {notCarried.length > 0 ? (
                <Stack gap="xs" testID="plan-file-not-carried">
                  <Txt role="bodyBold">{t('planLibrary.fileNotCarried')}</Txt>
                  {notCarried.map((detail, i) => (
                    <Txt key={i} role="caption" tone="secondary">
                      {detail}
                    </Txt>
                  ))}
                </Stack>
              ) : null}
              <Button
                testID="plan-file-day"
                label={t('planLibrary.fileDayIs', { day: formatShortDateWithWeekday(chosenDay) })}
                variant="ghost"
                onPress={() => void pickDay()}
              />
              <Button
                testID="plan-file-save"
                label={t('weekPlan.saveForReuse')}
                variant="secondary"
                disabled={!ready}
                onPress={() => answer('save')}
              />
            </>
          )}
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  bar: { flexDirection: 'row', height: BAR_HEIGHT, gap: spacing.xxs },
});
