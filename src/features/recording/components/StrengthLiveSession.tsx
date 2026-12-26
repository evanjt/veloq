import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from 'react-native';
import { Stack } from 'expo-router';
import type { FfiLiveStrengthSession } from 'veloqrs';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useAthlete, useTheme } from '@/shared/app';
import { useRecordingKeepAwake } from '@/features/recording/hooks/useRecordingKeepAwake';
import type { LiveStrengthSessionHandle } from '@/features/recording/hooks/useLiveStrengthSession';
import { useStrengthFocus } from '@/features/recording/hooks/useStrengthFocus';
import { useRestAnnouncements } from '@/features/recording/hooks/useRestAnnouncements';
import { useStrengthHeartRate } from '@/features/recording/hooks/useStrengthHeartRate';
import { useStrengthWatch, useWatchSheet } from '@/features/recording/hooks/useStrengthWatch';
import { dropPoint, resolveDrop, type CardBox } from '@/features/recording/lib/strengthDrop';
import { focusList } from '@/features/recording/lib/strengthFocus';
import { Button } from '@/shared/ui/Button';
import { PressTarget } from '@/shared/ui/PressTarget';
import { raiseNotices, showNotice } from '@/shared/ui/Notice';
import { KeyboardClearance } from '@/shared/ui/KeyboardClearance';
import { formKeyboardProps } from '@/shared/ui/ScreenScrollView';
import { Txt } from '@/shared/ui/Txt';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { useBackDismiss } from '@/shared/app/useBackDismiss';
import { useBottomClearance } from '@/shared/ui/tabBarClearance';
import { confirmAction } from '@/shared/ui/dialog';
import { colors, darkColors, spacing, stroke, typography } from '@/theme';

import { StrengthExerciseCard, StrengthGroupHeader } from './StrengthExerciseCard';
import { restClock } from '../lib/strengthRest';
import { askNothingTicked, untickedSets } from '../lib/strengthFinishAsk';
import { StrengthFocusView, type FocusStepField } from './StrengthFocusView';
import { StrengthHeaderActions, StrengthHeaderTitle } from './StrengthLiveHeader';
import { STRENGTH_NOW_BAR_HEIGHT, StrengthNowBar } from './StrengthNowBar';
import { StrengthReorderRow } from './StrengthReorderRow';

interface StrengthLiveSessionProps {
  live: LiveStrengthSessionHandle;
  /** Log a workout with no working set ticked by hand instead. */
  onLogManual: (session: FfiLiveStrengthSession, finishedAt: number) => void;
}

/**
 * The session being recorded: exercises with their set rows, the picker to add one, a rest per
 * exercise or group and the finish. It holds none of the session. Each control sends one edit
 * through `live` and the screen draws the session the engine answers with.
 */
export function StrengthLiveSession({ live, onLogManual }: StrengthLiveSessionProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const { data: athlete } = useAthlete();
  const { session, focus, refused, edit, discard, refresh } = live;
  const openSheet = useSheetOpener();
  const [focusing, setFocusing] = useState(false);
  const [reordering, setReordering] = useState(false);
  const stopReordering = useCallback(() => setReordering(false), []);
  useBackDismiss(reordering, stopReordering);
  const bottomClearance = useBottomClearance();
  const { names, nowMs } = useStrengthFocus(session, focus);
  useStrengthHeartRate(session);
  const watch = useStrengthWatch(live);
  const openWatchSheet = useWatchSheet(true);
  const boxes = useRef<(CardBox | undefined)[]>([]);
  const listRef = useRef<ScrollViewInstance>(null);
  // The set in hand is scrolled to once, when the list first lays out.
  const handShown = useRef(false);
  const [notesOpen, setNotesOpen] = useState(false);
  // The list's scroll, read as it moves, and as it stood when a handle was taken up.
  const scrollY = useRef(0);
  const dragStartScrollY = useRef(0);
  useRecordingKeepAwake();
  const restingSet = focus?.restStartedAt != null ? focus.current : undefined;
  useRestAnnouncements(
    focus?.restStartedAt,
    focus?.restEndsAt,
    restingSet
      ? restingSet.warmUp
        ? t('strength.nowBar.restNextWarmUp', { exercise: names.current })
        : t('strength.nowBar.restNext', { exercise: names.current, n: restingSet.setNumber })
      : '',
    t('strength.nowBar.restOver')
  );

  // A live row the engine reads as not begun, stored before the engine began workouts itself, is
  // begun once on open. A refusal leaves it as it was and the effect does not run again.
  const needsBegin = session != null && !session.begun;
  useEffect(() => {
    if (needsBegin) edit({ kind: 'Begin' });
  }, [needsBegin, edit]);

  // The answer is returned so a caller can tell a change the engine took from one it refused.
  const send = useCallback((change: Parameters<typeof edit>[0]) => edit(change), [edit]);

  // Ending a set asks the count done in a sheet and completes the set once with it. Closing the
  // sheet any other way ends nothing. The engine starts the rest the completion calls for.
  const endSet = useCallback(
    async (exercise: number, set: number) => {
      const lift = session?.exercises[exercise];
      if (!lift) return;
      const result = await openSheet('sheets/strength-set', {
        exercise,
        set,
        field: lift.timed ? 'time' : 'reps',
        ending: true,
      });
      if (result?.kind === 'selected' && typeof result.value === 'number') {
        edit({ kind: 'CompleteSet', exercise, set, value: result.value });
      }
    },
    [session, openSheet, edit]
  );

  // A set not done is ended through the confirm; a done set is reopened with one tap.
  const toggleDone = useCallback(
    (exercise: number, set: number) => {
      const row = session?.exercises[exercise]?.sets[set];
      if (!row) return;
      if (row.done) edit({ kind: 'ReopenSet', exercise, set });
      else void endSet(exercise, set);
    },
    [session, edit, endSet]
  );

  // The sheet sends its own edits, so the list reads the session again once it settles.
  const editValue = useCallback(
    (exercise: number, set: number, field: 'weight' | 'reps' | 'time') => {
      void openSheet('sheets/strength-set', { exercise, set, field }).then(refresh);
    },
    [openSheet, refresh]
  );

  // The engine moves the running rest's end by its own step, so the pair sends only a direction.
  const adjustRest = useCallback(
    (direction: 1 | -1) => edit({ kind: 'AdjustRest', value: direction }),
    [edit]
  );

  const nextSet = useCallback(() => edit({ kind: 'NextSet' }), [edit]);
  const focusRows = useMemo(() => (session ? focusList(session) : []), [session]);
  const focusSet = useCallback(
    (exercise: number, set: number) => edit({ kind: 'Focus', exercise, set }),
    [edit]
  );
  const previousSet = useCallback(() => edit({ kind: 'PreviousSet' }), [edit]);
  const nextExercise = useCallback(() => edit({ kind: 'NextExercise' }), [edit]);

  // Moving on ends the rest if one runs, and otherwise ends the set in hand.
  const advance = useCallback(() => {
    if (focus?.restStartedAt != null) {
      edit({ kind: 'EndRest' });
      return;
    }
    const exercise = session?.currentExercise;
    const set = session?.currentSet;
    if (exercise == null || set == null) return;
    toggleDone(exercise, set);
  }, [focus, session, edit, toggleDone]);

  const step = useCallback(
    (field: FocusStepField, direction: 1 | -1) => {
      const exercise = session?.currentExercise;
      const set = session?.currentSet;
      if (exercise == null || set == null) return;
      const kind =
        field === 'weight' ? 'StepWeight' : field === 'reps' ? 'StepReps' : 'StepDuration';
      edit({ kind, exercise, set, value: direction });
    },
    [session, edit]
  );

  // The list's own scroll claims a vertical touch and cancels the handle's pan, so it is held still
  // from touch down on a handle until the touch ends.
  const [dragging, setDragging] = useState(false);
  const dragStart = useCallback(() => {
    dragStartScrollY.current = scrollY.current;
    setDragging(true);
  }, []);
  const dragEnd = useCallback(() => setDragging(false), []);

  const drop = useCallback(
    (index: number, translationY: number) => {
      const box = boxes.current[index];
      if (!box) return;
      const scrolledBy = scrollY.current - dragStartScrollY.current;
      const change = resolveDrop(boxes.current, index, dropPoint(box, translationY, scrolledBy));
      if (change) edit(change);
    },
    [edit]
  );

  const measure = (index: number) => (event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    boxes.current[index] = { top: y, height };
  };

  // A card to scroll to once it lays out, asked for while the reorder rows stood in its place.
  const scrollPending = useRef<number | null>(null);
  const showHand = (index: number) => (event: LayoutChangeEvent) => {
    measure(index)(event);
    const { y } = event.nativeEvent.layout;
    if (scrollPending.current === index) {
      scrollPending.current = null;
      listRef.current?.scrollTo({ y, animated: true });
    }
    if (!handShown.current && index === session?.currentExercise) {
      handShown.current = true;
      if (y > 0) listRef.current?.scrollTo({ y, animated: false });
    }
  };

  // A refused edit is told as a notice, which stays on screen wherever the list is scrolled.
  useEffect(() => {
    if (refused) showNotice({ message: t('strength.recorder.refused') });
  }, [refused, t]);

  // A notice shown while the session stands sits above the now bar rather than over it.
  const hasSession = session != null;
  useEffect(() => {
    if (!hasSession) return undefined;
    raiseNotices(STRENGTH_NOW_BAR_HEIGHT);
    return () => raiseNotices(0);
  }, [hasSession]);

  // The picker is a sheet over the list, so the list keeps its place. The lift it offers followers
  // of is the one done last, else the last on the list.
  const addExercise = useCallback(async () => {
    const exercises = session?.exercises ?? [];
    const anchor = exercises[session?.lastDoneExercise ?? exercises.length - 1];
    const result = await openSheet('sheets/exercise-picker', {
      gender: athlete?.sex === 'F' ? 'female' : 'male',
      after: anchor?.name != null ? { category: anchor.category, name: anchor.name } : null,
    });
    if (result.kind !== 'selected') return;
    edit({ kind: 'AddExercise', category: result.value.category, name: result.value.name });
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
  }, [session, athlete, openSheet, edit]);

  const askDiscard = () =>
    confirmAction({
      title: t('strength.recorder.discardTitle'),
      message: t('strength.recorder.discardMessage'),
      confirmLabel: t('strength.recorder.discard'),
      cancelLabel: t('strength.recorder.cancel'),
      destructive: true,
      onConfirm: discard,
    });

  const startReordering = () => {
    // The rows measure themselves as they mount, so no box of an earlier visit is kept.
    boxes.current = [];
    setReordering(true);
  };

  if (!session) return null;

  // Finish stops the workout in the engine, once what is left unticked has been checked.
  const stop = () => edit({ kind: 'Stop' });
  const finish = () => {
    if (session.workingSetsDone === 0) {
      askNothingTicked(t, {
        onLogManual: () => onLogManual(session, Date.now() / 1000),
        onDiscard: discard,
      });
      return;
    }
    const unticked = untickedSets(session, t);
    if (unticked.firstExercise == null) {
      stop();
      return;
    }
    const first = unticked.firstExercise;
    confirmAction({
      title: t('strength.recorder.untickedTitle'),
      message: unticked.text,
      confirmLabel: t('strength.recorder.finish'),
      cancelLabel: t('strength.recorder.keepGoing'),
      onConfirm: stop,
      onCancel: () => {
        setFocusing(false);
        if (reordering) {
          scrollPending.current = first;
          stopReordering();
          return;
        }
        const box = boxes.current[first];
        if (box) listRef.current?.scrollTo({ y: box.top, animated: true });
      },
    });
  };

  const header = (
    <Stack.Screen
      options={{
        headerShown: true,
        headerTitle: () => (
          <StrengthHeaderTitle
            startedAt={session.startedAt ?? Date.now() / 1000}
            setsDone={session.setsDone}
            setCount={session.setCount}
            heartRate={session.latestHeartRate}
            heartRateTrace={session.heartRateTrace}
            watch={watch.mark}
            onWatchPress={openWatchSheet}
          />
        ),
        headerRight: () => (
          <StrengthHeaderActions
            setsDone={session.setsDone}
            onFocus={() => {
              setReordering(false);
              setFocusing(true);
            }}
            onReorder={session.exercises.length > 1 ? startReordering : undefined}
            onChangeWorkout={discard}
            onDiscard={askDiscard}
            onFinish={finish}
            onUndoWatch={watch.mark?.group === 'linked' && watch.canUndo ? watch.undo : undefined}
          />
        ),
      }}
    />
  );

  const exercises = session.exercises;
  const inHand = session.currentExercise == null ? undefined : exercises[session.currentExercise];
  const covered = focusing && focus != null;
  return (
    // Drawn bottom up, so the now bar comes before the list in the tree a screen reader walks.
    <View
      style={[styles.screen, { backgroundColor: palette.surfacePage }]}
      testID="strength-session"
    >
      {header}
      {reordering ? (
        <View style={{ paddingBottom: bottomClearance }}>
          <View
            testID="strength-reorder-bar"
            style={[styles.reorderBar, { borderTopColor: palette.border }]}
          >
            <Txt role="bodyBold">{t('strength.recorder.reorder')}</Txt>
            <Button
              testID="strength-reorder-done"
              label={t('common.done')}
              onPress={stopReordering}
            />
          </View>
        </View>
      ) : (
        <StrengthNowBar
          session={session}
          focus={focus}
          onEndSet={toggleDone}
          onEdit={editValue}
          onOpenFocus={() => setFocusing(true)}
          onStartSet={() => send({ kind: 'EndRest' })}
          onAdjustRest={adjustRest}
          onFinish={finish}
          onAddExercise={addExercise}
          covered={covered}
        />
      )}
      <KeyboardClearance>
        <ScrollView
          testID="strength-list"
          ref={listRef}
          accessibilityElementsHidden={covered}
          importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
          contentContainerStyle={styles.content}
          {...formKeyboardProps}
          onScroll={(event) => {
            scrollY.current = event.nativeEvent.contentOffset.y;
          }}
          scrollEventThrottle={16}
          scrollEnabled={!dragging}
        >
          {session.notes ? (
            // press-area: the workout notes, which a tap unfolds
            <PressTarget
              testID="strength-plan-notes"
              accessibilityRole="button"
              accessibilityState={{ expanded: notesOpen }}
              onPress={() => setNotesOpen((open) => !open)}
            >
              <Text
                numberOfLines={notesOpen ? undefined : 2}
                style={[styles.note, { color: palette.textSecondary }]}
              >
                {session.notes}
              </Text>
            </PressTarget>
          ) : null}

          {exercises.map((exercise, index) => {
            const next = exercises[index + 1];
            const startsGroup =
              exercise.groupNo != null && exercises[index - 1]?.groupNo !== exercise.groupNo;
            const members =
              exercise.groupNo == null
                ? 0
                : exercises.filter((e) => e.groupNo === exercise.groupNo).length;
            const groupRest = session.groups.find((g) => g.groupNo === exercise.groupNo)?.restSecs;
            const name = t(
              members >= 3 ? 'strength.recorder.circuit' : 'strength.recorder.superset'
            );
            const rail = exercise.groupNo != null && {
              borderLeftWidth: stroke.three,
              borderLeftColor: palette.actionPrimary,
            };
            if (reordering) {
              return (
                <View key={`reorder-${index}`} onLayout={measure(index)} style={rail}>
                  <StrengthReorderRow
                    index={index}
                    exercise={exercise}
                    hasPrevious={index > 0}
                    hasNext={index < exercises.length - 1}
                    edit={send}
                    onDragStart={dragStart}
                    onDragEnd={dragEnd}
                    onDrop={(translationY) => drop(index, translationY)}
                  />
                </View>
              );
            }
            return (
              // The list is the session's order; an exercise has no id of its own.
              <View
                key={index}
                onLayout={showHand(index)}
                style={[
                  styles.item,
                  index > 0 && {
                    borderTopWidth: stroke.hairline,
                    borderTopColor: palette.border,
                    paddingTop: spacing.sm,
                  },
                  rail,
                ]}
              >
                {startsGroup && exercise.groupNo != null ? (
                  <StrengthGroupHeader
                    testID={`strength-group-${exercise.groupNo}-rest`}
                    label={
                      groupRest == null
                        ? name
                        : t('strength.recorder.groupHeader', {
                            name,
                            time: restClock(groupRest),
                          })
                    }
                    secs={groupRest}
                    onChange={(secs) =>
                      send({
                        kind: 'GroupRest',
                        groupNo: exercise.groupNo as number,
                        ...(secs === 0 ? {} : { value: secs }),
                      })
                    }
                  />
                ) : null}
                <StrengthExerciseCard
                  index={index}
                  exercise={exercise}
                  weightUnit={session.weightUnit}
                  currentSet={session.currentExercise === index ? session.currentSet : undefined}
                  hasPrevious={index > 0}
                  hasNext={index < exercises.length - 1}
                  nextGroupNo={next?.groupNo}
                  edit={send}
                  toggleDone={(set) => toggleDone(index, set)}
                  editValue={(set, field) => editValue(index, set, field)}
                  onReorder={startReordering}
                />
              </View>
            );
          })}

          {reordering ? null : (
            <Button
              testID="strength-add-exercise"
              variant="secondary"
              icon="plus"
              label={t('strength.recorder.addExercise')}
              onPress={addExercise}
            />
          )}
        </ScrollView>
      </KeyboardClearance>

      {covered ? (
        <View
          accessibilityViewIsModal
          style={[StyleSheet.absoluteFill, { backgroundColor: palette.surfacePage }]}
        >
          <StrengthFocusView
            focus={focus}
            names={names}
            exercises={focusRows}
            onFocusSet={focusSet}
            lift={{ weighted: inHand?.weighted ?? false, timed: inHand?.timed ?? false }}
            gender={athlete?.sex === 'F' ? 'female' : 'male'}
            nowMs={nowMs}
            onAdvance={advance}
            onStep={step}
            onAdjustRest={adjustRest}
            setDone={
              session.currentSet != null && (inHand?.sets[session.currentSet]?.done ?? false)
            }
            onPreviousSet={previousSet}
            onNextSet={nextSet}
            onNextExercise={nextExercise}
            onFinish={finish}
            onAddExercise={addExercise}
            onClose={() => setFocusing(false)}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, flexDirection: 'column-reverse' },
  content: { padding: spacing.md, gap: spacing.sm },
  item: { gap: spacing.xs },
  note: { ...typography.caption },
  reorderBar: {
    height: STRENGTH_NOW_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    borderTopWidth: stroke.hairline,
  },
});
