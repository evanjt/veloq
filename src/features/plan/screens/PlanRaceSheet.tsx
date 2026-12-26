import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, FfiPlanOwner, FfiWeekPlanPriority } from 'veloqrs';

import { canChooseActivity, canStartEntry, raceLabel } from '@/features/fitness';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { ABSENT } from '@/shared/format/absent';
import { formatDistance, formatDuration, formatShortDateWithWeekday } from '@/shared/format/format';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { Button, SheetHeader, Stack, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing } from '@/theme';

import { daysToGoText, raceSheetEntry } from '../lib/race';

/** One fixed row: a label and its value, each on one line. */
function Field({ label, value, testID }: { label: string; value: string; testID: string }) {
  const { t } = useTranslation();
  return (
    <Stack row justify="between" gap="sm" style={styles.field} testID={testID}>
      <Txt role="caption" tone="secondary" numberOfLines={1}>
        {label}
      </Txt>
      <Txt
        role="body"
        numberOfLines={1}
        style={styles.value}
        accessibilityLabel={value === ABSENT ? t('common.noData') : undefined}
      >
        {value}
      </Txt>
    </Stack>
  );
}

/**
 * A race on its own: its day and the days to go from the athlete's today, start time, distance,
 * priority, goal and note, and, once raced, the time it took from the activities on it, legs summed.
 * Every row is drawn whatever the race holds, so a sync that fills one moves nothing.
 */
export function PlanRaceSheet() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/plan-race'>();
  const read = useEngineRead(
    ['settings', 'calendar', 'activities'],
    [input?.owner, input?.key, input?.week, input?.today]
  );
  const race = useMemo(
    () =>
      input
        ? read(() => fitness.getPlanRace(input.owner, input.key, input.week, input.today))
        : null,
    [read, input]
  );
  if (!input) return null;
  const close = { onCancel: () => goBack(), cancelTestID: 'plan-race-cancel' };

  if (!race) {
    return (
      <SheetScrollView testID="plan-race-sheet">
        <SheetHeader title={t('plan.race.title')} {...close} />
        <View style={styles.body}>
          <Txt role="body" tone="secondary" testID="plan-race-gone">
            {t('plan.race.gone')}
          </Txt>
        </View>
      </SheetScrollView>
    );
  }

  const { entry } = race;
  const own = entry.owner === FfiPlanOwner.Athlete;
  const editLine = entry.line;
  const sheetEntry = raceSheetEntry(race);
  const letter = entry.priority == null ? undefined : FfiWeekPlanPriority[entry.priority];
  const finish = race.finishSeconds != null ? formatDuration(race.finishSeconds) : ABSENT;
  const goal = race.goalSeconds != null ? formatDuration(race.goalSeconds) : ABSENT;
  const startable = canStartEntry(sheetEntry, race.week, input.today);
  const choosable = canChooseActivity(sheetEntry, race.day ?? null, race.week, input.today);

  return (
    <SheetScrollView testID="plan-race-sheet">
      <SheetHeader title={entry.name || t('plan.race.title')} {...close} />
      <View style={styles.body}>
        <Stack gap="xs">
          <Txt role="caption" tone="secondary" numberOfLines={1} testID="plan-race-kind">
            {`${raceLabel(entry.priority, t)} \u00B7 ${own ? t('weekPlan.yours') : t('weekPlan.source')}`}
          </Txt>
          <Txt role="bodyBold" numberOfLines={1} testID="plan-race-days">
            {daysToGoText(race, t)}
          </Txt>
          <Field
            label={t('plan.race.date')}
            value={race.day ? formatShortDateWithWeekday(race.day) : t('weekPlan.anyDay')}
            testID="plan-race-date"
          />
          <Field
            label={t('plan.race.startTime')}
            value={entry.startsAt ?? ABSENT}
            testID="plan-race-start-time"
          />
          <Field
            label={t('plan.race.distance')}
            value={
              entry.plannedMetres != null && entry.plannedMetres > 0
                ? formatDistance(entry.plannedMetres, isMetric)
                : ABSENT
            }
            testID="plan-race-distance"
          />
          <Field
            label={t('plan.race.priority')}
            value={letter ?? ABSENT}
            testID="plan-race-priority"
          />
          <Field label={t('plan.race.goal')} value={goal} testID="plan-race-goal" />
          <Field label={t('plan.race.finish')} value={finish} testID="plan-race-finish" />
          {race.legs.length > 1 ? (
            <Txt role="captionBold" tone="secondary" testID="plan-race-legs">
              {t('plan.race.legs')}
            </Txt>
          ) : null}
          {race.legs.map((leg) => (
            <Button
              key={leg.id}
              testID={`plan-race-leg-${leg.id}`}
              label={`${leg.name} \u00B7 ${leg.elapsedSeconds != null ? formatDuration(leg.elapsedSeconds) : ABSENT}`}
              variant="ghost"
              onPress={() => {
                goBack();
                navigateTo({ pathname: '/activity/[id]', params: { id: leg.id } });
              }}
            />
          ))}
          {race.note ? (
            <Stack gap="xs" testID="plan-race-note">
              <Txt role="caption" tone="secondary">
                {t('plan.race.note')}
              </Txt>
              <Txt role="body">{race.note}</Txt>
            </Stack>
          ) : null}
        </Stack>
        <Stack gap="sm" style={styles.actions}>
          {startable ? (
            <Button
              testID="plan-race-start"
              label={t('weekPlan.start')}
              onPress={() => resolve({ kind: 'start', entry: sheetEntry })}
            />
          ) : null}
          {choosable ? (
            <Button
              testID="plan-race-choose"
              label={t('weekPlan.chooseActivity')}
              variant="ghost"
              onPress={() => resolve({ kind: 'choose', entry: sheetEntry })}
            />
          ) : null}
          {entry.mayChange && editLine ? (
            <Button
              testID="plan-race-edit"
              label={t('weekPlan.edit')}
              variant="ghost"
              onPress={() => resolve({ kind: 'edit', line: editLine })}
            />
          ) : null}
          <Button
            testID="plan-race-weeks"
            label={t('plan.race.weeksBefore')}
            variant="ghost"
            onPress={() => resolve({ kind: 'weeks', week: race.week })}
          />
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  field: { minHeight: layout.minTapTarget, alignItems: 'center' },
  value: { flexShrink: 1, textAlign: 'right' },
  actions: { paddingTop: spacing.md },
});
