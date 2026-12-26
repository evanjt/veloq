import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, strength, FfiWeekPlanCommand, type FfiWeekPlanLine } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetOpener, useSheetRequest } from '@/shared/app/sheetRequest';
import { ABSENT } from '@/shared/format/absent';
import { formatLocalDate } from '@/shared/time/localDay';
import { showNotice } from '@/shared/ui/Notice';
import {
  Button,
  Divider,
  Row,
  SheetActions,
  SheetHeader,
  Stack,
  Stepper,
  SwitchRow,
  TextField,
  Txt,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { IconButton } from '@/shared/ui/IconButton';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { colors, darkColors, iconSize, layout, spacing } from '@/theme';
import { SetValueEditor } from '../components/SetValueEditor';
import type { KeypadMode } from '../lib/keypadEntry';
import {
  MAX_REST_SECS,
  REST_STEP_SECS,
  addExercise,
  addSet,
  buildAsk,
  buildFromRead,
  buildHasSets,
  endsRest,
  groupedWithNext,
  moveExercise,
  removeExercise,
  removeSet,
  restAfter,
  setRest,
  toggleGroupWithNext,
  updateSet,
  type BuildState,
} from '../lib/strengthBuild';

/** What the builder opens with: a plan entry's own workout, or a new saved one. */
export interface StrengthBuildSheetInput {
  mode: 'plan' | 'saved';
  /** The entry's workout to edit, none for a new one. */
  workoutId?: string | null;
  /** The saved lift to edit in `saved` mode, none for a new one. */
  savedId?: string | null;
  gender: 'male' | 'female';
}

/** What the builder answers: the entry's new workout and the saved lift, each when it was written. */
export interface StrengthBuildResult {
  workoutId: string | null;
  savedId: string | null;
}

const KG_STEP = 2.5;
const LB_STEP = 5;
const TIME_STEP_SECS = 5;

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

export function StrengthBuildSheet() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const openSheet = useSheetOpener();
  const { input, resolve } = useSheetRequest<'sheets/strength-build'>();
  const [read] = useState(() =>
    strength.readPlanStrengthBuild(input?.savedId ?? input?.workoutId ?? null)
  );
  const [state, setState] = useState<BuildState>(() => buildFromRead(read));
  const [open, setOpen] = useState<{ exercise: number; set: number } | null>(null);
  const [field, setField] = useState<KeypadMode>('reps');
  const [refused, setRefused] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  /** The coming entries the save offered the change to, and the ones ticked. */
  const [offer, setOffer] = useState<{ saved: string; entries: FfiWeekPlanLine[] } | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  if (!input) return null;
  const pound = read.weightSymbol === 'lb';
  const weightText = (value: number) =>
    t(pound ? 'strength.recorder.weightLb' : 'strength.recorder.weightKg', { value });
  const change = (next: BuildState) => {
    setRefused(false);
    setState(next);
  };

  const pick = async () => {
    const last = state.exercises.at(-1);
    const result = await openSheet('sheets/exercise-picker', {
      gender: input.gender,
      after: last?.name !== undefined ? { category: last.category, name: last.name } : null,
    });
    if (result.kind !== 'selected') return;
    const { category, name, displayName } = result.value;
    change(addExercise(state, { category, name, label: displayName }));
  };

  const setReading = (exercise: number, set: number): string => {
    const value = state.exercises[exercise]?.sets[set];
    if (!value) return ABSENT;
    const parts: string[] = [];
    if (value.reps != null) parts.push(String(value.reps));
    else if (value.durationSecs != null) parts.push(clock(value.durationSecs));
    if (value.weight != null) parts.push(weightText(value.weight));
    return parts.length > 0 ? parts.join(' × ') : ABSENT;
  };

  const editing = open ? state.exercises[open.exercise]?.sets[open.set] : undefined;
  const editorValue = (): number | undefined =>
    field === 'reps' ? editing?.reps : field === 'weight' ? editing?.weight : editing?.durationSecs;
  const editorReading = (value: number) =>
    field === 'weight' ? weightText(value) : field === 'time' ? clock(value) : String(value);
  const editorStep =
    field === 'weight' ? (pound ? LB_STEP : KG_STEP) : field === 'time' ? TIME_STEP_SECS : 1;
  const answer = (value: number | undefined) => {
    if (!open) return;
    const patch =
      field === 'reps'
        ? { reps: value }
        : field === 'weight'
          ? { weight: value }
          : { durationSecs: value };
    // A count and a time exclude each other, as in the live sheet.
    const cleared =
      field === 'reps' ? { durationSecs: undefined } : field === 'time' ? { reps: undefined } : {};
    change(updateSet(state, open.exercise, open.set, { ...cleared, ...patch }));
  };

  const writeSaved = (): string | null => {
    const ask = buildAsk(state);
    try {
      return strength.saveStrengthWorkoutDraft(
        input.mode === 'saved' ? (input.savedId ?? null) : savedId,
        state.name.trim(),
        ask.exercises,
        ask.groups,
        Date.now() / 1000
      );
    } catch {
      setRefused(true);
      return null;
    }
  };

  const saveForReuse = () => {
    const id = writeSaved();
    if (id) setSavedId(id);
  };

  const done = () => {
    if (!buildHasSets(state)) {
      setRefused(true);
      return;
    }
    if (input.mode === 'saved') {
      const id = writeSaved();
      if (!id) return;
      // Only an edit has copies to offer the change to.
      const entries = input.savedId
        ? fitness.getPlanEntriesFromSaved(id, formatLocalDate(new Date()))
        : [];
      if (entries.length === 0) {
        resolve({ workoutId: null, savedId: id });
        return;
      }
      setOffer({ saved: id, entries });
      return;
    }
    const ask = buildAsk(state);
    try {
      const workoutId = strength.writePlanStrengthWorkout(
        state.name,
        ask.exercises,
        ask.groups,
        Date.now() / 1000
      );
      resolve({ workoutId, savedId });
    } catch {
      setRefused(true);
    }
  };

  const finishOffer = (apply: boolean) => {
    if (!offer) return;
    const ids = offer.entries.map((e) => e.id).filter((id) => ticked.has(id));
    if (apply && ids.length > 0) {
      try {
        const made = fitness.changeWeekPlanAll([
          FfiWeekPlanCommand.Refresh.new({ ids, today: formatLocalDate(new Date()) }),
        ] as Parameters<typeof fitness.changeWeekPlanAll>[0]);
        showNotice({
          message: t('strength.build.offerDone'),
          action: { label: t('common.undo'), onPress: () => fitness.undoWeekPlan(made) },
        });
      } catch {
        showNotice({ message: t('weekPlan.notSaved') });
      }
    }
    resolve({ workoutId: null, savedId: offer.saved });
  };

  const toggle = (id: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  if (offer) {
    const offerActions = {
      onCancel: () => finishOffer(false),
      cancelTestID: 'strength-build-offer-skip',
      confirm: {
        label: t('strength.build.offerApply'),
        onPress: () => finishOffer(true),
        disabled: ticked.size === 0,
        testID: 'strength-build-offer-apply',
      },
    };
    return (
      <SheetScrollView testID="strength-build-offer" footer={<SheetActions {...offerActions} />}>
        <SheetHeader title={t('strength.build.offerTitle')} {...offerActions} />
        <View style={styles.body}>
          <Stack gap="sm">
            <Txt role="caption" tone="secondary">
              {t('strength.build.offerNote', { name: state.name.trim() })}
            </Txt>
            {offer.entries.map((entry) => (
              <SwitchRow
                key={entry.id}
                testID={`strength-build-offer-${entry.id}`}
                title={`${entry.day ?? entry.week}`}
                value={ticked.has(entry.id)}
                onValueChange={(on) => toggle(entry.id, on)}
              />
            ))}
          </Stack>
        </View>
      </SheetScrollView>
    );
  }

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'strength-build-cancel',
    confirm: {
      label: t('common.done'),
      onPress: done,
      disabled: !buildHasSets(state) || (input.mode === 'saved' && state.name.trim() === ''),
      testID: 'strength-build-done',
    },
  };

  return (
    <SheetScrollView testID="strength-build-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={t('strength.build.title')} {...actions} />
      <View style={styles.body}>
        <Stack gap="md">
          <TextField
            testID="strength-build-name"
            label={t('strength.build.name')}
            value={state.name}
            onChangeText={(name) => change({ ...state, name })}
            maxLength={80}
          />
          {state.exercises.length === 0 ? (
            <Txt role="caption" tone="secondary" testID="strength-build-empty">
              {t('strength.build.noExercises')}
            </Txt>
          ) : null}
          {state.exercises.map((exercise, index) => (
            <Stack key={`${index}-${exercise.category}-${exercise.name ?? ''}`} gap="md">
              {index > 0 ? <Divider /> : null}
              <Stack gap="sm" testID={`strength-build-exercise-${index}`}>
                <Stack row align="center" gap="xs">
                  <Txt role="bodyBold" style={styles.title}>
                    {exercise.label}
                  </Txt>
                  <IconButton
                    testID={`strength-build-up-${index}`}
                    compact
                    variant="ghost"
                    disabled={index === 0}
                    accessibilityLabel={t('strength.recorder.moveUp')}
                    onPress={() => {
                      setOpen(null);
                      change(moveExercise(state, index, -1));
                    }}
                  >
                    <Icon name="chevron-up" size={iconSize.md} color={palette.textSecondary} />
                  </IconButton>
                  <IconButton
                    testID={`strength-build-down-${index}`}
                    compact
                    variant="ghost"
                    disabled={index === state.exercises.length - 1}
                    accessibilityLabel={t('strength.recorder.moveDown')}
                    onPress={() => {
                      setOpen(null);
                      change(moveExercise(state, index, 1));
                    }}
                  >
                    <Icon name="chevron-down" size={iconSize.md} color={palette.textSecondary} />
                  </IconButton>
                  <IconButton
                    testID={`strength-build-remove-${index}`}
                    compact
                    variant="ghost"
                    accessibilityLabel={t('strength.recorder.removeExercise')}
                    onPress={() => {
                      setOpen(null);
                      change(removeExercise(state, index));
                    }}
                  >
                    <Icon name="close" size={iconSize.md} color={palette.textSecondary} />
                  </IconButton>
                </Stack>
                {exercise.sets.map((set, setIndex) => {
                  const isOpen = open?.exercise === index && open.set === setIndex;
                  return (
                    <Row
                      key={setIndex}
                      testID={`strength-build-set-${index}-${setIndex}`}
                      behaviour="act"
                      inset="none"
                      dense
                      accessibilityLabel={t('strength.build.editSet', { n: setIndex + 1 })}
                      onPress={() => {
                        setOpen(isOpen ? null : { exercise: index, set: setIndex });
                        setField(set.durationSecs != null ? 'time' : 'reps');
                      }}
                      accessory={
                        <IconButton
                          testID={`strength-build-remove-set-${index}-${setIndex}`}
                          compact
                          variant="ghost"
                          accessibilityLabel={t('strength.recorder.removeSet')}
                          onPress={() => {
                            setOpen(null);
                            change(removeSet(state, index, setIndex));
                          }}
                        >
                          <Icon name="minus" size={iconSize.md} color={palette.textSecondary} />
                        </IconButton>
                      }
                    >
                      <Txt role={isOpen ? 'bodyBold' : 'body'} style={styles.title}>
                        {`${set.warmUp ? t('strength.recorder.warmUp') : setIndex + 1} · ${setReading(index, setIndex)}`}
                      </Txt>
                    </Row>
                  );
                })}
                {open?.exercise === index && editing ? (
                  <Stack gap="md">
                    <SwitchRow
                      testID="strength-build-warm-up"
                      title={t('strength.recorder.warmUp')}
                      value={editing.warmUp}
                      onValueChange={(warmUp) =>
                        change(updateSet(state, index, open.set, { warmUp }))
                      }
                    />
                    <SetValueEditor
                      key={`${open.exercise}-${open.set}-${field}`}
                      testIDPrefix="strength-build-set-edit"
                      fields={['reps', 'weight', 'time']}
                      field={field}
                      onFieldChange={setField}
                      value={editorValue()}
                      reading={editorReading}
                      step={editorStep}
                      onChange={answer}
                    />
                  </Stack>
                ) : null}
                <Button
                  testID={`strength-build-add-set-${index}`}
                  variant="ghost"
                  size="sm"
                  label={t('strength.recorder.addSetShort')}
                  onPress={() => change(addSet(state, index))}
                />
                {index < state.exercises.length - 1 ? (
                  <Button
                    testID={`strength-build-group-${index}`}
                    variant="ghost"
                    size="sm"
                    label={t(
                      groupedWithNext(state, index)
                        ? 'strength.recorder.ungroup'
                        : 'strength.recorder.groupWithNext'
                    )}
                    onPress={() => change(toggleGroupWithNext(state, index))}
                  />
                ) : null}
                {endsRest(state, index) ? (
                  <Stack gap="xs">
                    <Txt role="captionBold" tone="secondary">
                      {t('strength.build.rest')}
                    </Txt>
                    <Stepper
                      testID={`strength-build-rest-${index}`}
                      accessibilityLabel={t('strength.build.rest')}
                      decrementLabel={t('strength.build.restLess')}
                      incrementLabel={t('strength.build.restMore')}
                      value={restAfter(state, index) ?? 0}
                      min={0}
                      max={MAX_REST_SECS}
                      scale={{ perStored: 1, step: REST_STEP_SECS }}
                      format={(v) => (v > 0 ? clock(v) : t('strength.recorder.restOff'))}
                      onChange={(v) => change(setRest(state, index, v))}
                    />
                  </Stack>
                ) : null}
              </Stack>
            </Stack>
          ))}
          <Button
            testID="strength-build-add-exercise"
            variant="secondary"
            label={t('strength.recorder.addExercise')}
            onPress={() => void pick()}
          />
          {input.mode === 'plan' ? (
            <Button
              testID="strength-build-save-for-reuse"
              variant="ghost"
              label={t('strength.build.saveForReuse')}
              disabled={!buildHasSets(state) || state.name.trim() === '' || savedId !== null}
              onPress={saveForReuse}
            />
          ) : null}
          {refused ? (
            <Txt role="caption" tone="danger" testID="strength-build-refused">
              {t('strength.build.refused')}
            </Txt>
          ) : null}
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  title: { flex: 1 },
});
