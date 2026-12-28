import { useCallback, useEffect, useReducer } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FfiNearbyKind,
  fitness,
  strength,
  type FfiActivityPlanEntry,
  type FfiPlanOwner,
  type FfiWeekPlanActivity,
  type FfiWeekPlanChange,
  FfiWeekPlanCommand,
  type FfiWeekPlanEntry,
  type FfiWeekPlanLine,
} from 'veloqrs';

import { useOpenDayActivities, type DayActivity } from '@/features/activity/light';
import { planEntryHref, useRecordingLiveStore } from '@/features/recording';
import { navigateTo } from '@/shared/app/navigation';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { getEngine } from '@/shared/native/engine';
import { engineErrorTag } from '@/shared/native/engineError';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';
import { showNotice } from '@/shared/ui/Notice';
import { confirmAction } from '@/shared/ui/dialog';

import {
  clearLastChange,
  daySheetActivities,
  daySheetEntries,
  getLastChange,
  notSameCommand,
  originalCommand,
  sameCommand,
  setLastChange,
  eventDeleteCommand,
  standInAsksFirst,
  standInGoesThere,
  standInHideCommand,
  type PlanWeekSheetInput,
} from '@/features/plan';

import { activityPlanCommands, type ActivityPlanSubject } from '../lib/activityPlan';
import {
  activityCommands,
  nextDayCommand,
  nextWeekCommand,
  placeCommand,
  type ActivityAction,
} from '../lib/weekPlanSheet';
import { lineName, shiftWeek, weekOf } from '../lib/weekPlanView';

/** Whether a change hid a received event it did not hide before, as the engine answered it. */
function hidEvent(change: FfiWeekPlanChange): boolean {
  return change.standInsAfter.some(
    (after) =>
      after.hidden &&
      !change.standInsBefore.some((before) => before.eventId === after.eventId && before.hidden)
  );
}

/**
 * A count that moves on every plan change and every synced calendar workout, for a read to key on.
 * A source's planned workouts that sync in are announced by kind, which a read of channels alone
 * does not hear.
 */
export function useWeekPlanVersion(): [number, () => void] {
  const [version, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const engine = getEngine();
    if (!engine) return undefined;
    return engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      if (payloadKind(payload) === 'calendar') refresh();
    });
  }, []);
  return [version, refresh];
}

interface WeekPlanActionsInput {
  /** The Monday of the week shown, which the sheets are opened on. */
  monday: string;
  /** The athlete's local day now, which decides whether the day sheet offers Start. */
  today: string;
  /** The Monday of the athlete's current week; the week holding `today` when not given. */
  thisMonday?: string | undefined;
  /** The sport the library holds most of, which a new line starts on. */
  usualSport?: string | null | undefined;
  hasIntervals?: boolean | undefined;
  hasGarmin?: boolean | undefined;
  /** Whether the plan is kept in step with intervals.icu, for the help line. */
  exchangeOn?: boolean | undefined;
  /** Called after every write and every refusal, so the reads are taken again. */
  refresh: () => void;
}

/**
 * What a week of the plan does on a tap: add or edit a line, open a day, copy a week, and undo the
 * last change. Every change is one engine write with one Undo, and a refused one leaves the plan as
 * it was and says why. Every surface that opens a plan day acts through it, the card, the Plan
 * screen and Insights' rows, so an entry is read and changed in one place.
 */
export function useWeekPlanActions({
  monday,
  today,
  thisMonday: givenThisMonday,
  usualSport,
  hasIntervals,
  hasGarmin,
  exchangeOn,
  refresh,
}: WeekPlanActionsInput) {
  const { t } = useTranslation();
  const openSheet = useSheetOpener();
  const openDayActivities = useOpenDayActivities();
  const thisMonday = givenThisMonday ?? weekOf(today).monday;

  /** Tells the athlete the engine refused a change, which leaves the plan as it was. */
  const refuse = useCallback(
    (error: unknown) => {
      const tag = engineErrorTag(error);
      if (tag === 'WeekPlanChanged') {
        const id = (error as { inner?: { id?: string } }).inner?.id;
        const kept = getLastChange()?.change;
        const line = kept?.after.find((l) => l.id === id) ?? kept?.before.find((l) => l.id === id);
        showNotice({
          message: t('weekPlan.changedSince', { name: line ? lineName(line, t) : '' }),
        });
        return;
      }
      showNotice({
        message: t(tag === 'WeekPlanFull' ? 'weekPlan.weekFull' : 'weekPlan.notSaved'),
      });
    },
    [t]
  );

  /** Undoes the last change in one engine call, however long ago its notice went. */
  const undoLast = useCallback(() => {
    const last = getLastChange();
    if (!last) return;
    let undone: FfiWeekPlanChange;
    try {
      undone = fitness.undoWeekPlan(last.change);
    } catch (error) {
      refuse(error);
      return;
    } finally {
      refresh();
    }
    clearLastChange();
    // The deletion already went there, so the entry comes back as a new event.
    if (undone.resent) showNotice({ message: t('weekPlan.undoneSentAgain') });
  }, [refresh, refuse, t]);

  const run = useCallback(
    (commands: readonly FfiWeekPlanCommand[], message: string, stillThere?: string) => {
      let change: FfiWeekPlanChange;
      try {
        change = fitness.changeWeekPlanAll([...commands]);
      } catch (error) {
        refresh();
        refuse(error);
        return;
      }
      refresh();
      // A removed entry's event stays on intervals.icu and is hidden in Veloq only.
      const said = stillThere && hidEvent(change) ? stillThere : message;
      setLastChange(change, said);
      showNotice({
        message: said,
        action: { label: t('common.undo'), onPress: undoLast },
      });
    },
    [refresh, refuse, t, undoLast]
  );

  const openLine = useCallback(
    async (line: FfiWeekPlanLine | null, day?: string, race?: boolean) => {
      const workouts = strength
        .getStrengthStartData(Math.floor(Date.now() / 1000))
        .workouts.map((w) => ({ id: w.id, name: w.name }));
      const answer = await openSheet('sheets/plan-line', {
        week: monday,
        line,
        ...(day ? { day } : {}),
        ...(race ? { race } : {}),
        workouts,
        usualSport: usualSport ?? null,
        hasIntervals: hasIntervals ?? false,
        hasGarmin: hasGarmin ?? false,
        exchangeOn: exchangeOn ?? false,
      });
      if (answer.kind !== 'selected' || answer.value.length === 0) return;
      const removed = answer.value.some((c) => c.tag === 'Remove');
      const built = answer.value.flatMap((c) =>
        (c.tag === 'Add' || c.tag === 'Edit') && c.inner.draft.workoutId != null
          ? [c.inner.draft.workoutId]
          : []
      );
      const text = line ? lineName(line, t) : '';
      run(
        answer.value,
        t(removed ? 'weekPlan.removed' : line ? 'weekPlan.saved' : 'weekPlan.added', { text }),
        removed ? t('weekPlan.removedStillThere', { text }) : undefined
      );
      // The entry holds its own copy of a built workout, so the one it was built as is dropped.
      built.forEach((id) => strength.discardUnusedPlanWorkout(id));
    },
    [monday, openSheet, run, t, usualSport, hasIntervals, hasGarmin, exchangeOn]
  );

  /** Move or copy one entry through the move sheet, which counts what will change first. */
  const openMove = useCallback(
    async (mode: 'move' | 'copy', line: FfiWeekPlanLine) => {
      const answer = await openSheet('sheets/plan-move', { mode, line, week: monday });
      if (answer.kind !== 'selected') return;
      run(
        [answer.value],
        t(mode === 'copy' ? 'weekPlan.copied' : 'weekPlan.saved', { text: lineName(line, t) })
      );
    },
    [monday, openSheet, run, t]
  );

  /** Move a line to the next day or week, or remove it, in one write: the hold menu's choices. */
  const quickChange = useCallback(
    (kind: 'tomorrow' | 'next-week' | 'remove', line: FfiWeekPlanLine) => {
      const text = lineName(line, t);
      if (kind === 'remove') {
        run(
          [FfiWeekPlanCommand.Remove.new({ id: line.id }) as never],
          t('weekPlan.removed', { text }),
          t('weekPlan.removedStillThere', { text })
        );
        return;
      }
      const command = kind === 'tomorrow' ? nextDayCommand(line) : nextWeekCommand(line);
      if (command) run([command], t('weekPlan.saved', { text }));
    },
    [run, t]
  );

  /** Move the whole week shown to another week, after the sheet has counted what moves. */
  const openMoveWeek = useCallback(async () => {
    const answer = await openSheet('sheets/plan-move', { mode: 'weeks', week: monday });
    if (answer.kind === 'selected') run([answer.value], t('weekPlan.weekMoved'));
  }, [monday, openSheet, run, t]);

  /** Choose, change or take off an entry's activity, the choice from the pair sheet. */
  const pair = useCallback(
    async (
      action: ActivityAction,
      entry: FfiWeekPlanEntry,
      activity: FfiWeekPlanActivity | undefined,
      day: string | null
    ) => {
      let picked = null;
      if (action !== 'remove') {
        const chosen = await openSheet('sheets/plan-activity', {
          entry,
          week: day ? weekOf(day).monday : monday,
          today,
        });
        if (chosen.kind !== 'selected') return;
        picked = chosen.value;
      }
      const commands = activityCommands(action, entry, picked, activity);
      if (commands.length === 0) return;
      const entryName = entry.line ? lineName(entry.line, t) : entry.name;
      const holder = picked?.on;
      const message =
        action === 'remove'
          ? t('weekPlan.activityRemoved', { activity: activity?.name ?? '', entry: entryName })
          : holder && (holder.owner !== entry.owner || holder.key !== entry.key)
            ? t('weekPlan.activityMoved', {
                activity: picked?.name ?? '',
                from: holder.name || t('weekPlan.otherEntry'),
                entry: entryName,
              })
            : t(action === 'change' ? 'weekPlan.activityChanged' : 'weekPlan.activityAdded', {
                activity: picked?.name ?? '',
                entry: entryName,
              });
      run(commands, message);
    },
    [monday, today, openSheet, run, t]
  );

  // Start moves nothing: a received entry starts by its event number, an own one by its key.
  // A received entry changed in Veloq only answers the copy, so it sends no event number.
  // A chosen route is held as the sport's followed one before Record opens, so it follows at once.
  const startEntry = useCallback((entry: FfiWeekPlanEntry) => {
    if (entry.place?.kind === FfiNearbyKind.Route) {
      useRecordingLiveStore.getState().setRouteChoice(entry.sport, entry.place.id);
    }
    navigateTo(planEntryHref(entry));
  }, []);

  const openDay = useCallback(
    async (
      day: string | null,
      entries: readonly FfiWeekPlanEntry[],
      otherActivities: readonly FfiWeekPlanActivity[] = []
    ) => {
      const answer = await openSheet('sheets/plan-day', {
        week: monday,
        day,
        entries,
        today,
        otherActivities,
      });
      if (answer.kind !== 'selected') return;
      const pick = answer.value;
      if (pick.kind === 'activities') {
        const list: DayActivity[] = otherActivities.map((a) => ({
          id: a.id,
          name: a.name,
          type: a.sportType as DayActivity['type'],
          load: a.trainingLoad,
          startDateLocal: a.startDateLocal,
          movingTime: a.movingTime,
          distance: a.distance,
        }));
        await openDayActivities(list);
        return;
      }
      if (pick.kind === 'activity') {
        await pair(pick.action, pick.entry, pick.activity, day);
        return;
      }
      if (pick.kind === 'start') {
        startEntry(pick.entry);
        return;
      }
      if (pick.kind === 'places') {
        const chosen = await openSheet('sheets/plan-places', { entry: pick.entry });
        if (chosen.kind !== 'selected') return;
        const entryName = pick.entry.line ? lineName(pick.entry.line, t) : pick.entry.name;
        const answer = chosen.value;
        run(
          [placeCommand(pick.entry, answer.kind === 'choose' ? answer.place : null)],
          answer.kind === 'choose'
            ? t('weekPlan.placeChosen', { place: answer.name, entry: entryName })
            : t('weekPlan.placeCleared', { entry: entryName })
        );
        return;
      }
      if (pick.kind === 'stand-in-hide') {
        run(
          [standInHideCommand(pick.entry)],
          t('weekPlan.standInHidden', { text: pick.entry.name })
        );
        return;
      }
      if (pick.kind === 'event-delete') {
        // It cannot be put back on intervals.icu, so the athlete's own tap is asked every time.
        const { entry } = pick;
        confirmAction({
          title: t('planExchange.deleteTitle'),
          message: t('planExchange.deleteMessage', { name: entry.name }),
          confirmLabel: t('planExchange.deleteConfirm'),
          cancelLabel: t('common.cancel'),
          destructive: true,
          onConfirm: () =>
            run([eventDeleteCommand(entry)], t('weekPlan.eventDeleted', { text: entry.name })),
        });
        return;
      }
      if (pick.kind === 'same') {
        run(
          [sameCommand(pick.entry.key, pick.event.eventId)],
          t('weekPlan.sameSaved', { text: pick.entry.name, other: pick.event.name })
        );
        return;
      }
      if (pick.kind === 'exchange') {
        try {
          if (pick.entry.line) fitness.answerPlanEntry(pick.entry.key, pick.answer);
          else fitness.answerPlanEvent(pick.entry.key, pick.answer);
        } catch (error) {
          refuse(error);
        } finally {
          refresh();
        }
        return;
      }
      if (pick.kind === 'not-same') {
        run([notSameCommand(pick.entry.key)], t('weekPlan.sameUndone', { text: pick.entry.name }));
        return;
      }
      if (pick.kind === 'use-original') {
        run(
          [originalCommand(pick.entry)],
          t('weekPlan.standInRestored', { text: pick.entry.name })
        );
        return;
      }
      if (pick.kind === 'stand-in-move' || pick.kind === 'stand-in-change') {
        const changed = await openSheet('sheets/plan-stand-in', {
          mode: pick.kind === 'stand-in-move' ? 'move' : 'change',
          entry: pick.entry,
          day,
          week: monday,
        });
        if (changed.kind !== 'selected') return;
        const command = changed.value;
        const message = t(
          standInGoesThere(pick.entry) ? 'weekPlan.exchangeSaved' : 'weekPlan.standInSaved',
          { text: pick.entry.name }
        );
        // Someone else made it, so their name or words change only once the athlete says so.
        if (standInAsksFirst(pick.entry, command)) {
          confirmAction({
            title: t('planExchange.askFirstTitle'),
            message: t('planExchange.askFirstMessage', { name: pick.entry.name }),
            confirmLabel: t('planExchange.askFirstConfirm'),
            cancelLabel: t('common.cancel'),
            onConfirm: () => run([command], message),
          });
          return;
        }
        run([command], message);
        return;
      }
      if (pick.kind === 'add') {
        await openLine(null, day ?? undefined);
        return;
      }
      if (pick.kind === 'edit') {
        await openLine(pick.line);
        return;
      }
      if (pick.kind === 'move' || pick.kind === 'copy') {
        await openMove(pick.kind, pick.line);
        return;
      }
      const move = nextDayCommand(pick.line);
      if (move) run([move], t('weekPlan.saved', { text: lineName(pick.line, t) }));
    },
    [
      monday,
      today,
      openDayActivities,
      openLine,
      openMove,
      openSheet,
      pair,
      refresh,
      refuse,
      run,
      startEntry,
      t,
    ]
  );

  /**
   * Open a race on its own sheet. Its Start, Choose activity and Edit act as the day sheet's do;
   * "Show the weeks before it" answers the race's Monday, for the screen to open Weeks on.
   */
  const openRace = useCallback(
    async (
      owner: FfiPlanOwner,
      key: string,
      week: string,
      day: string | null
    ): Promise<string | undefined> => {
      const answer = await openSheet('sheets/plan-race', { owner, key, week, today });
      if (answer.kind !== 'selected') return undefined;
      const pick = answer.value;
      if (pick.kind === 'weeks') return pick.week;
      if (pick.kind === 'start') startEntry(pick.entry);
      else if (pick.kind === 'choose') await pair('choose', pick.entry, undefined, day);
      else await openLine(pick.line);
      return undefined;
    },
    [today, openLine, openSheet, pair, startEntry]
  );

  const openCopy = useCallback(async () => {
    const fill = fitness.weekPlanFill(monday, shiftWeek(monday, -1));
    if (!fill) return;
    const answer = await openSheet('sheets/plan-fill', {
      week: monday,
      thisWeek: thisMonday,
      fill,
    });
    if (answer.kind === 'selected') run([answer.value], t('weekPlan.filled'));
  }, [monday, thisMonday, openSheet, run, t]);

  /** Move or copy ticked weeks through the weeks sheet, which counts what will change first. */
  const openWeeks = useCallback(
    async (mode: 'move' | 'copy', weeks: readonly string[]) => {
      const answer = await openSheet('sheets/plan-weeks', { mode, weeks });
      if (answer.kind !== 'selected') return false;
      run(
        [answer.value],
        t(mode === 'copy' ? 'plan.weeks.copied' : 'plan.weeks.moved', { count: weeks.length })
      );
      return true;
    },
    [openSheet, run, t]
  );

  const openWeek = useCallback(
    async (input: Omit<PlanWeekSheetInput, 'week'>) => {
      const answer = await openSheet('sheets/plan-week', { week: monday, ...input });
      if (answer.kind === 'selected' && answer.value.length > 0) {
        run(answer.value, t('plan.weekSaved'));
      }
    },
    [monday, openSheet, run, t]
  );

  /** Chooses the entry an activity answers, adds one from it, or says it is in no plan. */
  const openActivityPlan = useCallback(
    async (subject: ActivityPlanSubject, current: FfiActivityPlanEntry | null) => {
      const answer = await openSheet('sheets/plan-for-activity', {
        subject,
        current,
        week: weekOf(subject.day).monday,
        today,
      });
      if (answer.kind !== 'selected') return;
      const choice = answer.value;
      const entryName =
        choice.kind === 'entry'
          ? choice.entry.line
            ? lineName(choice.entry.line, t)
            : choice.entry.name
          : subject.name;
      const message =
        choice.kind === 'none'
          ? t('weekPlan.activityParted', { activity: subject.name })
          : choice.kind === 'new'
            ? t('weekPlan.entryFromActivity', { activity: subject.name })
            : t(current ? 'weekPlan.activityChanged' : 'weekPlan.activityAdded', {
                activity: subject.name,
                entry: entryName,
              });
      run(activityPlanCommands(choice, subject), message);
    },
    [openSheet, run, t, today]
  );

  /** Opens the day sheet of the entry an activity answers. */
  const openEntryDay = useCallback(
    async (entry: FfiActivityPlanEntry) => {
      const week = fitness.getPlanWeek(entry.week, today);
      const slot = week?.days.find((d) => (d.day ?? null) === (entry.day ?? null));
      if (!slot) return;
      await openDay(
        entry.day ?? null,
        daySheetEntries(slot.entries),
        daySheetActivities(slot.otherActivities)
      );
    },
    [openDay, today]
  );

  return {
    openLine,
    openDay,
    openRace,
    openMove,
    openMoveWeek,
    quickChange,
    openCopy,
    openWeek,
    openWeeks,
    undoLast,
    applyCommands: run,
    openActivityPlan,
    openEntryDay,
  };
}
