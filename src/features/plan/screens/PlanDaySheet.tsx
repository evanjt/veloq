import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiUnlinkedReceived, FfiWeekPlanActivity, FfiWeekPlanEntry } from 'veloqrs';

import type { ActivityAction } from '@/features/fitness';

import {
  answerable,
  canChooseActivity,
  canStartEntry,
  lineName,
  raceLabel,
  weekOf,
} from '@/features/fitness';
import { dayEndEpochSeconds, dayStartEpochSeconds } from '@/shared/time/startDate';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { formatShortDateWithWeekday, formatWeekdayName } from '@/shared/format/format';
import { BesideTable } from '../components/BesideTable';
import { mayDeleteEvent, standInGoesThere } from '../lib/standIn';
import { Button, IconButton, SheetHeader, Stack, Txt } from '@/shared/ui';
import { MenuPopup } from '@/shared/ui/ContextMenu';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { WorkoutStepBar } from '@/shared/ui/WorkoutStepBar';
import { iconSize, layout, spacing } from '@/theme';
import {
  FfiEntryExchangeAnswer,
  FfiEntryExchangeState,
  FfiPlanOwner,
  FfiWeekPlanKind,
  fitness,
} from 'veloqrs';

/** The mark for a figure or an activity nothing gave. */
const ABSENT = '\u2013';

/** The entry's activity menu: change one, add another, or take one off. */
function ActivityMenu({
  entry,
  onPick,
}: {
  entry: FfiWeekPlanEntry;
  onPick: (action: ActivityAction, activity?: FfiWeekPlanActivity) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const many = entry.activities.length > 1;
  const label = (
    key: 'weekPlan.changeActivity' | 'weekPlan.removeActivity',
    activity: FfiWeekPlanActivity
  ) => (many ? `${t(key)}: ${activity.name}` : t(key));
  return (
    <MenuPopup
      title={t('weekPlan.activityMenu')}
      visible={open}
      onDismiss={() => setOpen(false)}
      entries={[
        ...entry.activities.map((activity) => ({
          key: `change-${activity.id}`,
          label: label('weekPlan.changeActivity', activity),
          icon: 'swap-horizontal' as const,
          testID: `plan-day-change-${activity.id}`,
          onPress: () => onPick('change', activity),
        })),
        {
          key: 'add',
          label: t('weekPlan.addAnotherActivity'),
          icon: 'plus' as const,
          testID: `plan-day-add-activity-${entry.key}`,
          onPress: () => onPick('add'),
        },
        ...entry.activities.map((activity) => ({
          key: `remove-${activity.id}`,
          label: label('weekPlan.removeActivity', activity),
          icon: 'close' as const,
          testID: `plan-day-remove-${activity.id}`,
          onPress: () => onPick('remove', activity),
        })),
      ]}
    >
      <IconButton
        testID={`plan-day-activity-menu-${entry.key}`}
        accessibilityLabel={t('weekPlan.activityMenu')}
        onPress={() => setOpen(true)}
      >
        <IconButton.Glyph name="dots-vertical" size={iconSize.md} />
      </IconButton>
    </MenuPopup>
  );
}

/** The received sessions of the week an own session may be said to be the same as. */
function SameMenu({
  entry,
  choices,
  onPick,
}: {
  entry: FfiWeekPlanEntry;
  choices: readonly FfiUnlinkedReceived[];
  onPick: (event: FfiUnlinkedReceived) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <MenuPopup
      title={t('weekPlan.sameAsMenu')}
      visible={open}
      onDismiss={() => setOpen(false)}
      entries={choices.map((event) => ({
        key: event.eventId,
        label: [formatShortDateWithWeekday(event.day), event.startsAt, event.name]
          .filter(Boolean)
          .join(' \u00B7 '),
        icon: 'link-variant' as const,
        testID: `plan-day-same-${entry.key}-${event.eventId}`,
        onPress: () => onPick(event),
      }))}
    >
      <Button
        testID={`plan-day-same-${entry.key}`}
        label={t('weekPlan.sameAsPick')}
        variant="ghost"
        onPress={() => setOpen(true)}
      />
    </MenuPopup>
  );
}

export function PlanDaySheet() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/plan-day'>();
  const weekStart = input?.week;
  // One read of the week's received sessions, for the menu on each own session.
  const readPlan = useEngineRead(['settings', 'calendar', 'activities']);
  const unlinked = useMemo(() => {
    if (!weekStart) return [];
    const { monday, sunday } = weekOf(weekStart);
    return readPlan(() =>
      fitness.getUnlinkedReceived(dayStartEpochSeconds(monday), dayEndEpochSeconds(sunday))
    );
  }, [weekStart, readPlan]);
  if (!input) return null;

  const { day, entries, week, today, otherActivities = [] } = input;
  const title = day ? formatShortDateWithWeekday(day) : t('weekPlan.anyDay');
  const close = { onCancel: () => goBack(), cancelTestID: 'plan-day-cancel' };

  /** Where a received entry changed in Veloq only stands: one line, under its owner. */
  const changedLine = (entry: FfiWeekPlanEntry): string | null => {
    const mark = entry.changedHere;
    if (!mark) return null;
    if (mark.originalChanged) return t('weekPlan.standInChangedThere');
    return mark.moved
      ? t('weekPlan.standInMoved', { day: formatWeekdayName(mark.originalDay) })
      : t('weekPlan.standInChanged');
  };

  /** Where an own entry stands with intervals.icu while the plan is kept in step there. */
  const exchangeLine = (entry: FfiWeekPlanEntry): string | null => {
    const at = entry.exchange;
    if (!at) return null;
    switch (at.state) {
      case FfiEntryExchangeState.OnIntervals:
        return t('planExchange.line.onIntervals');
      case FfiEntryExchangeState.Waiting:
        return t('planExchange.line.waiting');
      case FfiEntryExchangeState.ChangedOnBoth:
        return at.theirs
          ? t('planExchange.line.changedOnBoth', { theirs: at.theirs })
          : t('planExchange.line.changedOnBothBare');
      case FfiEntryExchangeState.RemovedThere:
        return t('planExchange.line.removedThere');
      case FfiEntryExchangeState.Refused:
        return at.reason
          ? t('planExchange.line.refused', { reason: at.reason })
          : t('planExchange.line.refusedBare');
      case FfiEntryExchangeState.ChangedHere:
        return t('planExchange.line.changedHere');
      case FfiEntryExchangeState.StaysPast:
        return t('planExchange.line.staysPast');
      case FfiEntryExchangeState.StaysAnyDay:
        return t('planExchange.line.staysAnyDay');
      case FfiEntryExchangeState.StaysTarget:
        return t('planExchange.line.staysTarget');
      case FfiEntryExchangeState.StaysAway:
        return t('planExchange.line.staysAway');
      case FfiEntryExchangeState.StaysOnlyHere:
        return t('planExchange.line.staysOnlyHere');
      case FfiEntryExchangeState.StaysNotChosen:
        return t('planExchange.line.stays');
      case FfiEntryExchangeState.Locked:
        return t('planExchange.line.locked');
      case FfiEntryExchangeState.WordsStay:
        return t('planExchange.line.wordsStay');
      case FfiEntryExchangeState.Received:
        break;
    }
    return null;
  };

  /** Why intervals.icu could not send an own entry on to the watch, drawn only when it said. */
  const pushErrorLine = (entry: FfiWeekPlanEntry): string | null => {
    const errors = entry.exchange?.pushErrors ?? [];
    return errors.length > 0
      ? t('planExchange.line.pushErrors', { errors: errors.join(', ') })
      : null;
  };

  /** A received entry's line: where its change stands with intervals.icu, then what changed here. */
  const receivedLine = (entry: FfiWeekPlanEntry): string | null => {
    const state = entry.exchange?.state;
    const sending =
      state != null &&
      state !== FfiEntryExchangeState.Received &&
      state !== FfiEntryExchangeState.ChangedHere;
    return sending ? exchangeLine(entry) : (changedLine(entry) ?? exchangeLine(entry));
  };

  /** What the athlete can answer to that line: the choices its state offers. */
  const exchangeAnswers = (entry: FfiWeekPlanEntry) => {
    const state = entry.exchange?.state;
    const answer = (key: string, label: string, chosen: FfiEntryExchangeAnswer) => (
      <Button
        key={key}
        testID={`plan-day-${key}-${entry.key}`}
        label={label}
        variant="ghost"
        onPress={() => resolve({ kind: 'exchange', entry, answer: chosen })}
      />
    );
    if (state === FfiEntryExchangeState.ChangedOnBoth) {
      return [
        answer('use-theirs', t('planExchange.useTheirs'), FfiEntryExchangeAnswer.UseTheirs),
        answer('keep-mine', t('planExchange.keepMine'), FfiEntryExchangeAnswer.KeepMine),
      ];
    }
    if (state === FfiEntryExchangeState.RemovedThere) {
      return [answer('send-again', t('planExchange.sendAgain'), FfiEntryExchangeAnswer.SendAgain)];
    }
    if (state === FfiEntryExchangeState.ChangedHere || state === FfiEntryExchangeState.Refused) {
      return [
        answer('send-change', t('planExchange.sendChange'), FfiEntryExchangeAnswer.SendChange),
      ];
    }
    return [];
  };

  const renderEntry = (entry: FfiWeekPlanEntry) => {
    const own = entry.owner === FfiPlanOwner.Athlete;
    const line = entry.line;
    const name = line ? lineName(line, t) : entry.name;
    const activity = entry.activities[0];
    return (
      <Stack key={entry.key} gap="xs" testID={`plan-day-entry-${entry.key}`}>
        <Txt role="bodyBold">{entry.startsAt ? `${entry.startsAt} \u00B7 ${name}` : name}</Txt>
        <Txt role="caption" tone="secondary" fit>
          {[
            entry.race ? raceLabel(entry.priority, t) : '',
            own ? t('weekPlan.yours') : t('weekPlan.source'),
          ]
            .filter(Boolean)
            .join(' \u00B7 ')}
        </Txt>
        {/* Held open so a state arriving later never moves the rows below. */}
        <Txt
          role="caption"
          tone="secondary"
          fit
          style={styles.exchange}
          testID={`plan-day-exchange-${entry.key}`}
        >
          {(own ? (changedLine(entry) ?? exchangeLine(entry)) : receivedLine(entry)) ??
            (entry.sameAs ? t('weekPlan.sameAs', { name: entry.sameAs }) : ' ')}
        </Txt>
        {own && pushErrorLine(entry) ? (
          <Txt role="caption" tone="secondary" testID={`plan-day-push-errors-${entry.key}`}>
            {pushErrorLine(entry)}
          </Txt>
        ) : null}
        {entry.description ? (
          <Txt role="caption" tone="secondary" testID={`plan-day-note-${entry.key}`}>
            {entry.description}
          </Txt>
        ) : null}
        {entry.bar.length > 0 ? <WorkoutStepBar blocks={entry.bar} /> : null}
        <BesideTable
          beside={entry.beside}
          isMetric={isMetric}
          testID={`plan-day-beside-${entry.key}`}
        />
        {entry.activities.map((recorded) => (
          <Stack key={recorded.id} gap="xs">
            <Stack row gap="sm" justify="between">
              <Button
                testID={`plan-day-activity-${recorded.id}`}
                label={t('weekPlan.recorded', { name: recorded.name })}
                variant="ghost"
                onPress={() => {
                  goBack();
                  navigateTo({ pathname: '/activity/[id]', params: { id: recorded.id } });
                }}
              />
              {recorded.id === activity?.id && answerable(entry) ? (
                <ActivityMenu
                  entry={entry}
                  onPick={(action, picked) =>
                    resolve({
                      kind: 'activity',
                      action,
                      entry,
                      ...(picked ? { activity: picked } : {}),
                    })
                  }
                />
              ) : null}
            </Stack>
            {recorded.sourcePaired ? (
              <Txt role="caption" tone="secondary" fit testID={`plan-day-paired-${recorded.id}`}>
                {t('weekPlan.pairedOnSource')}
              </Txt>
            ) : null}
          </Stack>
        ))}
        {!activity && canChooseActivity(entry, day, week, today) ? (
          <Button
            testID={`plan-day-choose-${entry.key}`}
            label={t('weekPlan.chooseActivity')}
            variant="ghost"
            onPress={() => resolve({ kind: 'activity', action: 'choose', entry })}
          />
        ) : null}
        {!activity && !canChooseActivity(entry, day, week, today) ? (
          <Txt role="body" tone="secondary" fit testID={`plan-day-no-activity-${entry.key}`}>
            {ABSENT}
          </Txt>
        ) : null}
        {!entry.editable ? (
          <Txt
            role="caption"
            tone="secondary"
            numberOfLines={2}
            testID={`plan-day-locked-${entry.key}`}
          >
            {t('weekPlan.locked')}
          </Txt>
        ) : null}
        <Stack row gap="sm">
          {canStartEntry(entry, week, today) ? (
            <>
              <Button
                testID={`plan-day-start-${entry.key}`}
                label={t('weekPlan.start')}
                variant="ghost"
                onPress={() => resolve({ kind: 'start', entry })}
              />
              <Button
                testID={`plan-day-places-${entry.key}`}
                label={entry.place?.name ?? t('weekPlan.placesRow')}
                variant="ghost"
                onPress={() => resolve({ kind: 'places', entry })}
              />
            </>
          ) : null}
          {!own ? (
            <>
              <Button
                testID={`plan-day-stand-in-move-${entry.key}`}
                label={t(
                  standInGoesThere(entry) ? 'weekPlan.exchangeMove' : 'weekPlan.standInMove'
                )}
                variant="ghost"
                onPress={() => resolve({ kind: 'stand-in-move', entry })}
              />
              <Button
                testID={`plan-day-stand-in-change-${entry.key}`}
                label={t(
                  standInGoesThere(entry) ? 'weekPlan.exchangeChange' : 'weekPlan.standInChange'
                )}
                variant="ghost"
                onPress={() => resolve({ kind: 'stand-in-change', entry })}
              />
              <Button
                testID={`plan-day-stand-in-hide-${entry.key}`}
                label={t('weekPlan.standInHide')}
                variant="ghost"
                onPress={() => resolve({ kind: 'stand-in-hide', entry })}
              />
              {mayDeleteEvent(entry) ? (
                <Button
                  testID={`plan-day-event-delete-${entry.key}`}
                  label={t('planExchange.deleteAction')}
                  variant="ghost"
                  onPress={() => resolve({ kind: 'event-delete', entry })}
                />
              ) : null}
              {entry.changedHere ? (
                <Button
                  testID={`plan-day-use-original-${entry.key}`}
                  label={t('weekPlan.standInOriginal')}
                  variant="ghost"
                  onPress={() => resolve({ kind: 'use-original', entry })}
                />
              ) : null}
            </>
          ) : null}
          {(entry.editable && entry.line) || !own ? exchangeAnswers(entry) : null}
          {entry.editable && entry.line && entry.sameAs ? (
            <Button
              testID={`plan-day-not-same-${entry.key}`}
              label={t('weekPlan.notTheSame')}
              variant="ghost"
              onPress={() => resolve({ kind: 'not-same', entry })}
            />
          ) : null}
          {entry.editable &&
          entry.line &&
          !entry.sameAs &&
          entry.line.kind === FfiWeekPlanKind.Session &&
          unlinked.length > 0 ? (
            <SameMenu
              entry={entry}
              choices={unlinked}
              onPick={(event) => resolve({ kind: 'same', entry, event })}
            />
          ) : null}
          {entry.editable && line ? (
            <>
              <Button
                testID={`plan-day-edit-${entry.key}`}
                label={t('weekPlan.edit')}
                variant="ghost"
                onPress={() => resolve({ kind: 'edit', line })}
              />
              <Button
                testID={`plan-day-move-${entry.key}`}
                label={t('weekPlan.moveTitle')}
                variant="ghost"
                onPress={() => resolve({ kind: 'move', line })}
              />
              <Button
                testID={`plan-day-copy-${entry.key}`}
                label={t('weekPlan.copyTitle')}
                variant="ghost"
                onPress={() => resolve({ kind: 'copy', line })}
              />
              {line.day != null ? (
                <Button
                  testID={`plan-day-next-${entry.key}`}
                  label={t('weekPlan.moveNextDay')}
                  variant="ghost"
                  onPress={() => resolve({ kind: 'next-day', line })}
                />
              ) : null}
            </>
          ) : null}
        </Stack>
      </Stack>
    );
  };

  return (
    <SheetScrollView testID="plan-day-sheet">
      <SheetHeader title={title} {...close} />
      <View style={styles.body}>
        <Stack gap="md">
          {entries.map(renderEntry)}
          {otherActivities.length > 0 ? (
            <Button
              testID="plan-day-others"
              label={t('weekPlan.otherActivities', { count: otherActivities.length })}
              variant="ghost"
              onPress={() => resolve({ kind: 'activities' })}
            />
          ) : null}
          <Button
            testID="plan-day-add"
            label={t('weekPlan.add')}
            onPress={() => resolve({ kind: 'add' })}
          />
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  exchange: { minHeight: layout.minTapTarget / 2 },
});
