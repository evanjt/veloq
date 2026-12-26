import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  DEFAULT_LINE_SPORT,
  STRENGTH_SPORT,
  WEEK_PLAN_TEXT_LIMIT,
  followShown,
  formChanged,
  hasMoreFields,
  itemsFromReadSteps,
  stepsBody,
  lineCanSave,
  lineForm,
  lineHasContent,
  MAX_REPEAT_WEEKS,
  NO_REPEAT,
  nextEntryForm,
  raceNeedsDay,
  removeCommand,
  repeatCommand,
  savedWeek,
  reachOffersLater,
  seriesReachOrUnknown,
  stepsCommandFor,
  addStepsCommand,
  sportName,
  saveCommands,
  startsAtValid,
  stepsSeconds,
  type BuilderItem,
  type LineForm,
  type RepeatForm,
  type SeriesScope,
} from '@/features/fitness';
import { SeriesScopeRow } from '@/features/fitness/components/SeriesScopeRow';
import { getActivityCategory } from '@/shared/activity/sportCategories';
import { PLAN_LINE_SPORTS } from '@/shared/activity/planLineSports';
import { useAthlete } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetOpener, useSheetRequest } from '@/shared/app/sheetRequest';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import {
  formatDistance,
  formatDuration,
  formatShortDateWithWeekday,
  formatWeekdayName,
} from '@/shared/format/format';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { confirmAction } from '@/shared/ui/dialog';
import { showNotice } from '@/shared/ui/Notice';
import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';
import {
  Button,
  SheetActions,
  SheetHeader,
  Stack,
  Stepper,
  SwitchRow,
  TextField,
  ToggleButton,
  ToggleButtonRow,
  Txt,
} from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { SportIconRow } from '@/shared/ui/SportIconRow';
import { layout, spacing } from '@/theme';
import {
  fitness,
  strength,
  FfiWeekPlanCommand,
  FfiWeekPlanPriority,
  FfiWeekPlanKind,
  type FfiWeekPlanLine,
  type FfiWeekPlanRepeatPreview,
  type FfiWeekPlanStep,
} from 'veloqrs';
import { shareFileBytes } from '@/shared/native/shareFile';
import { informShareFailed } from '@/shared/ui/shareFailure';

/** One press moves the time five minutes and the distance half a kilometre or mile. */
const TIME_SCALE = { perStored: 1 / 60, step: 5 } as const;
const DISTANCE_SCALE = {
  metric: { perStored: 1 / 1000, step: 0.5 },
  imperial: { perStored: 1 / 1609.344, step: 0.5 },
} as const;
const MAX_SECONDS = 24 * 3600;
const MAX_METRES = 1_000_000;
/** How far ahead a date may be picked, in days. */
const PICK_AHEAD_DAYS = 730;
const NONE = '–';

const ANY_DAY = 'any';
const FIT_LOST_KEYS = {
  ramp: 'weekPlan.fitLostRamp',
  no_threshold: 'weekPlan.fitLostNoThreshold',
  target: 'weekPlan.fitLostTarget',
  zone_range: 'weekPlan.fitLostZoneRange',
  words: 'weekPlan.fitLostWords',
} as const;
const NO_WORKOUT = 'none';
/** The families whose lines hold steps, which the engine reads by sport. */
const STEP_FAMILIES: readonly string[] = ['Ride', 'Run', 'Swim'];

function dayLabels(monday: string, undated: boolean): string[] {
  const parts = parseDay(monday);
  if (!parts) return [];
  const start = new Date(parts.year, parts.month - 1, parts.day);
  return Array.from({ length: 7 }, (_, i) => {
    const day = formatLocalDate(addLocalDays(start, i));
    return undated ? formatWeekdayName(day, 'short') : formatShortDateWithWeekday(day);
  });
}

function dayAt(monday: string, offset: number): string {
  const parts = parseDay(monday);
  if (!parts) return monday;
  return formatLocalDate(addLocalDays(new Date(parts.year, parts.month - 1, parts.day), offset));
}

function stepLabel(step: FfiWeekPlanStep, isMetric: boolean, restLabel: string): string {
  const measure =
    step.seconds != null
      ? formatDuration(step.seconds)
      : step.metres != null
        ? formatDistance(step.metres, isMetric)
        : '';
  return [step.rest ? restLabel : '', measure, step.text].filter((part) => part !== '').join(' · ');
}

/** Whether the Repeats row is on offer: a new line, or a stored session that is not in a series. */
function canRepeat(line: FfiWeekPlanLine | null, form: LineForm): boolean {
  if (line) return !line.seriesId && line.kind === FfiWeekPlanKind.Session;
  return lineHasContent(form);
}

/** What the engine would write for a repeat, or its refusal in words, which Done then stays off for. */
function previewRepeat(
  command: FfiWeekPlanCommand
): { preview: FfiWeekPlanRepeatPreview } | { refused: string } {
  try {
    return { preview: fitness.weekPlanRepeat(command) };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
}

export function PlanLineSheet() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const openSheet = useSheetOpener();
  const { data: athlete } = useAthlete();
  const { input, resolve } = useSheetRequest<'sheets/plan-line'>();
  const [opened] = useState<LineForm>(() =>
    input
      ? lineForm(input.week, input.line, input.day, input.usualSport, input.race)
      : lineForm('', null)
  );
  const [form, setForm] = useState<LineForm>(opened);
  const [moreOpen, setMoreOpen] = useState(() => hasMoreFields(opened));
  // Entries saved by Add another wait here and go out with the last one, as one undo.
  const [added, setAdded] = useState<FfiWeekPlanCommand[]>([]);
  // Steps built in the builder wait here and go out with the line, so Cancel drops them.
  const [built, setBuilt] = useState<BuilderItem[] | null>(null);
  const [reuseName, setReuseName] = useState('');
  const [scope, setScope] = useState<SeriesScope>('one');
  const [repeat, setRepeat] = useState<RepeatForm>(NO_REPEAT);
  // The athlete's local day, which the engine reads "later ones" from.
  const [today] = useState(() => formatLocalDate(new Date()));
  const reach = useMemo(() => seriesReachOrUnknown(input?.line ?? null, today), [input, today]);
  const shownWeek = input ? savedWeek(input.week, form) : '';
  const template = input?.template === true;
  const repeating =
    moreOpen && !template && input != null && canRepeat(input.line, form) && repeat.on;
  const repeatWhole = useMemo(
    () => (repeating && input ? repeatCommand(input.week, input.line, form, repeat) : null),
    [repeating, input, form, repeat]
  );
  const readRepeat = useEngineRead(['settings']);
  const repeatAnswer = useMemo(
    () => (repeatWhole ? readRepeat(() => previewRepeat(repeatWhole)) : null),
    [repeatWhole, readRepeat]
  );
  const days = useMemo(
    () => (input ? dayLabels(shownWeek, template) : []),
    [input, shownWeek, template]
  );
  const readSteps = useEngineRead(['settings']);
  const steps = useMemo(
    () => readSteps(() => fitness.readWeekPlanSteps(form.sport || DEFAULT_LINE_SPORT, form.text)),
    [form.sport, form.text, readSteps]
  );
  const library = useMemo(
    () => readSteps(() => fitness.getPlanLibrary()).filter((entry) => entry.shape === 'steps'),
    [readSteps]
  );
  const shareAnchor = useRef<ViewInstance>(null);
  const stored = input?.line ?? null;
  // The file is the stored line's, so an edit that is not saved yet has none to share.
  const readPlan = useEngineRead(['settings', 'calendar', 'activities']);
  const fitFile = useMemo(() => {
    if (!stored || steps.length === 0 || template) return null;
    if (form.text !== stored.text || form.sport !== stored.sport || form.savedWorkoutId != null) {
      return null;
    }
    try {
      return readPlan(() => fitness.weekPlanStepsFit(stored.id));
    } catch {
      return null;
    }
  }, [stored, steps.length, form.text, form.sport, form.savedWorkoutId, template, readPlan]);
  const lostGroups = useMemo(() => {
    const groups = new Map<string, number[]>();
    for (const lost of fitFile?.lost ?? []) {
      groups.set(lost.kind, [...(groups.get(lost.kind) ?? []), lost.step]);
    }
    return [...groups].map(([kind, at]) => ({
      kind,
      steps: [...new Set(at)].join(', '),
    }));
  }, [fitFile]);
  const shareFit = async () => {
    if (!fitFile) return;
    try {
      await shareFileBytes({
        bytes: fitFile.bytes,
        name: fitFile.filename,
        kind: 'fit',
        anchor: shareAnchor,
      });
    } catch (error) {
      informShareFailed(error, t);
    }
  };
  const dirty = added.length > 0 || built != null || formChanged(opened, form);
  // Workouts built in this sheet, so the ones not saved with the entry are dropped on leaving.
  const builtWorkouts = useRef<string[]>([]);

  const close = () => {
    if (!dirty) {
      goBack();
      return;
    }
    confirmAction({
      title: t('weekPlan.discardTitle'),
      message: t('weekPlan.discardMessage'),
      confirmLabel: t('weekPlan.discard'),
      cancelLabel: t('weekPlan.keepEditing'),
      destructive: true,
      onConfirm: () => {
        builtWorkouts.current.forEach((id) => strength.discardUnusedPlanWorkout(id));
        goBack();
      },
    });
  };

  useEffect(() => {
    if (!dirty) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => subscription.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `close` reads the same `dirty` this effect keys on.
  }, [dirty]);

  if (!input) return null;

  const { line, week, workouts } = input;
  const set = (patch: Partial<LineForm>) => setForm((prev) => ({ ...prev, ...patch }));
  const later = scope === 'later' && reachOffersLater(reach) ? today : null;
  // A new line takes steps only on a sport that has them and with no saved workout chosen.
  const holdsSteps = line
    ? STEP_FAMILIES.includes(getActivityCategory(line.sport))
    : STEP_FAMILIES.includes(getActivityCategory(form.sport)) && form.savedWorkoutId == null;
  // A new line keeps what was built as one AddSteps, in place of its plain Add.
  const builtNew = !line && built != null && holdsSteps && lineCanSave(form);
  const commands = builtNew
    ? [addStepsCommand(week, form, stepsBody(built))]
    : saveCommands(week, line, form, later);
  const canSave = lineCanSave(form) && (commands.length > 0 || repeatWhole != null);
  const stepsCommand = line && built ? [stepsCommandFor(line, stepsBody(built), later)] : [];
  const repeatPreview = repeatAnswer && 'preview' in repeatAnswer ? repeatAnswer.preview : null;
  const repeatCommands = repeatWhole && repeatPreview ? [repeatWhole] : [];
  const finishable =
    (canSave && (repeatWhole == null || repeatPreview != null)) ||
    (line != null && built != null && (form.startsAt === '' || startsAtValid(form.startsAt))) ||
    (added.length > 0 && !lineHasContent(form));
  const savedLibrary = library.filter(
    (entry) => getActivityCategory(entry.sport) === getActivityCategory(form.sport)
  );
  const sports =
    line && !PLAN_LINE_SPORTS.some((s) => s === line.sport)
      ? [line.sport, ...PLAN_LINE_SPORTS]
      : PLAN_LINE_SPORTS;
  const summed = stepsSeconds(steps);
  const stepsFollowed =
    steps.length > 0 && form.savedWorkoutId == null && followShown(line, form, steps);
  const sumShown = form.seconds == null && stepsFollowed ? summed : null;

  const save = () => {
    if (!finishable) return;
    resolve([...added, ...(canSave ? commands : []), ...stepsCommand, ...repeatCommands]);
  };
  const addAnother = () => {
    if (!canSave) return;
    setAdded((prev) => [...prev, ...commands]);
    setBuilt(null);
    setForm(nextEntryForm(week, form));
    setRepeat(NO_REPEAT);
  };
  const remove = () => {
    if (line) resolve([removeCommand(line, later)]);
  };
  const buildWorkout = async () => {
    const result = await openSheet('sheets/strength-build', {
      mode: 'plan',
      workoutId: form.workoutId,
      gender: athlete?.sex === 'F' ? 'female' : 'male',
    });
    if (result.kind !== 'selected' || result.value.workoutId == null) return;
    // A workout built here and replaced is dropped. The one the line holds stays until it is saved.
    const replaced = builtWorkouts.current.at(-1);
    if (replaced) strength.discardUnusedPlanWorkout(replaced);
    builtWorkouts.current = [result.value.workoutId];
    set({ workoutId: result.value.workoutId, savedWorkoutId: null, sport: STRENGTH_SPORT });
  };
  const buildSteps = async () => {
    const items = built ?? (line ? itemsFromReadSteps(steps.length > 0 ? steps : line.steps) : []);
    const answer = await openSheet('sheets/plan-steps', {
      sport: line?.sport ?? form.sport,
      items,
    });
    if (answer.kind === 'selected') setBuilt(answer.value.items);
  };
  const saveForReuse = () => {
    if (!line?.workoutId || reuseName.trim() === '') return;
    try {
      fitness.savePlanWorkoutForReuse(line.workoutId, reuseName.trim());
      setReuseName('');
      showNotice({ message: t('weekPlan.reuseSaved') });
    } catch (error) {
      // The engine words its refusal for the athlete, and the form stays as it is.
      showNotice({ message: error instanceof Error ? error.message : t('weekPlan.notSaved') });
    }
  };
  const pickDate = async () => {
    const answer = await openSheet('sheets/pick-date', {
      title: t('weekPlan.pickDate'),
      chosen: form.day ?? week,
      first: week,
      last: formatLocalDate(addLocalDays(new Date(`${week}T12:00:00`), PICK_AHEAD_DAYS)),
    });
    if (answer.kind === 'selected') set({ day: answer.value });
  };

  const actions = {
    onCancel: close,
    cancelTestID: 'plan-line-cancel',
    confirm: {
      label: t('common.done'),
      onPress: save,
      disabled: !finishable,
      testID: 'plan-line-save',
    },
  };

  return (
    <SheetScrollView testID="plan-line-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={t(line ? 'weekPlan.editLine' : 'weekPlan.addLine')} {...actions} />
      <View style={styles.body}>
        <Stack gap="md">
          <TextField
            testID="plan-line-text"
            label={t('weekPlan.lineText')}
            value={form.text}
            onChangeText={(text) => set({ text })}
            maxLength={WEEK_PLAN_TEXT_LIMIT}
            autoFocus={!line}
          />
          {steps.length > 0 && form.savedWorkoutId == null ? (
            <>
              <Stack gap="xs" testID="plan-line-steps">
                {steps.map((step, i) => (
                  <Txt key={i} role="caption" tone="secondary" testID={`plan-line-step-${i}`}>
                    {stepLabel(step, isMetric, t('weekPlan.stepRest'))}
                  </Txt>
                ))}
              </Stack>
              <SwitchRow
                testID="plan-line-follow"
                title={t('weekPlan.followSteps')}
                value={followShown(line, form, steps)}
                onValueChange={(follow) => set({ follow })}
              />
            </>
          ) : null}
          {holdsSteps ? (
            <Stack gap="xs">
              <Button
                testID="plan-line-build-steps"
                label={t('weekPlan.buildSteps')}
                variant="secondary"
                onPress={() => void buildSteps()}
              />
              {line?.workoutId && built == null && !template ? (
                <>
                  <TextField
                    testID="plan-line-reuse-name"
                    label={t('weekPlan.reuseName')}
                    value={reuseName}
                    onChangeText={setReuseName}
                    maxLength={WEEK_PLAN_TEXT_LIMIT}
                  />
                  <Button
                    testID="plan-line-reuse"
                    label={t('weekPlan.saveForReuse')}
                    variant="ghost"
                    disabled={reuseName.trim() === ''}
                    onPress={saveForReuse}
                  />
                </>
              ) : null}
            </Stack>
          ) : null}
          {fitFile ? (
            <Stack gap="xs" testID="plan-line-fit">
              {lostGroups.map((group) => (
                <Txt
                  key={group.kind}
                  role="caption"
                  tone="secondary"
                  testID={`plan-line-fit-lost-${group.kind}`}
                >
                  {t(
                    Object.hasOwn(FIT_LOST_KEYS, group.kind)
                      ? FIT_LOST_KEYS[group.kind as keyof typeof FIT_LOST_KEYS]
                      : 'weekPlan.fitLostTarget',
                    { steps: group.steps }
                  )}
                </Txt>
              ))}
              <Txt role="caption" tone="secondary" testID="plan-line-fit-help">
                {t('weekPlan.fitHelp')}
              </Txt>
              <View ref={shareAnchor} collapsable={false}>
                <Button
                  testID="plan-line-share-fit"
                  label={t('weekPlan.shareFit')}
                  variant="secondary"
                  onPress={() => void shareFit()}
                />
              </View>
            </Stack>
          ) : null}
          <View style={styles.heading}>
            <Txt role="captionBold" tone="secondary">
              {t('weekPlan.sport')}
            </Txt>
            <Txt role="captionBold" tone="secondary" testID="plan-line-sport-name">
              {sportName(form.sport || DEFAULT_LINE_SPORT, t)}
            </Txt>
          </View>
          <SportIconRow
            cells={sports.map((sport) => ({
              family: getActivityCategory(sport),
              sport,
              label: `activityTypes.${sport}`,
              testID: `plan-line-sport-${sport}`,
            }))}
            selected={new Set([form.sport || DEFAULT_LINE_SPORT])}
            onToggle={(sport) => set({ sport })}
          />
          {form.sport === STRENGTH_SPORT ? (
            <Button
              testID="plan-line-build-workout"
              label={t(form.workoutId != null ? 'weekPlan.editWorkout' : 'weekPlan.buildWorkout')}
              variant="secondary"
              onPress={() => void buildWorkout()}
            />
          ) : null}
          {savedLibrary.length > 0 ? (
            <>
              <Txt role="captionBold" tone="secondary">
                {t('weekPlan.useSaved')}
              </Txt>
              <ToggleButtonRow
                layout="hug"
                testID="plan-line-library"
                value={
                  savedLibrary.some((entry) => entry.id === form.savedWorkoutId)
                    ? (form.savedWorkoutId ?? NO_WORKOUT)
                    : NO_WORKOUT
                }
                onValueChange={(value) =>
                  set(
                    value === NO_WORKOUT
                      ? { savedWorkoutId: null, workoutId: null }
                      : { savedWorkoutId: value, workoutId: null }
                  )
                }
                options={[
                  { value: NO_WORKOUT, label: t('weekPlan.noWorkout') },
                  ...savedLibrary.map((entry) => ({ value: entry.id, label: entry.name })),
                ]}
              />
            </>
          ) : null}
          {workouts.length > 0 ? (
            <>
              <Txt role="captionBold" tone="secondary">
                {t('weekPlan.savedWorkout')}
              </Txt>
              <ToggleButtonRow
                layout="hug"
                testID="plan-line-workout"
                value={form.savedWorkoutId ?? NO_WORKOUT}
                onValueChange={(value) =>
                  set(
                    value === NO_WORKOUT
                      ? { savedWorkoutId: null, workoutId: null }
                      : { savedWorkoutId: value, workoutId: null, sport: STRENGTH_SPORT }
                  )
                }
                options={[
                  { value: NO_WORKOUT, label: t('weekPlan.noWorkout') },
                  ...workouts.map((w) => ({ value: w.id, label: w.name })),
                ]}
              />
            </>
          ) : null}
          <Txt role="captionBold" tone="secondary">
            {t('weekPlan.day')}
          </Txt>
          <ToggleButtonRow
            layout="hug"
            testID="plan-line-day"
            value={
              form.day == null
                ? ANY_DAY
                : String(days.findIndex((_, i) => dayAt(shownWeek, i) === form.day))
            }
            onValueChange={(value) =>
              set({ day: value === ANY_DAY ? null : dayAt(shownWeek, Number(value)) })
            }
            options={[
              ...days.map((label, i) => ({
                value: String(i),
                label,
                testID: `plan-line-day-${i}`,
              })),
              { value: ANY_DAY, label: t('weekPlan.anyDay'), testID: 'plan-line-day-any' },
            ]}
          />
          {template ? null : (
            <Button
              testID="plan-line-pick-date"
              label={t('weekPlan.pickDate')}
              variant="ghost"
              onPress={pickDate}
            />
          )}
          {raceNeedsDay(form) ? (
            <Txt role="caption" tone="secondary" testID="plan-line-race-needs-day">
              {t('weekPlan.raceNeedsDay')}
            </Txt>
          ) : null}
          <Button
            testID="plan-line-more"
            label={t(moreOpen ? 'weekPlan.less' : 'weekPlan.more')}
            variant="ghost"
            onPress={() => setMoreOpen((open) => !open)}
          />
          {moreOpen ? (
            <Stack gap="md" testID="plan-line-more-fields">
              {template ? null : (
                <SwitchRow
                  testID="plan-line-race"
                  title={t('weekPlan.race')}
                  value={form.race}
                  onValueChange={(race) => set({ race })}
                />
              )}
              {form.race && !template ? (
                <>
                  <Txt role="captionBold" tone="secondary">
                    {t('weekPlan.priority')}
                  </Txt>
                  <ToggleButtonRow
                    layout="hug"
                    testID="plan-line-priority"
                    value={FfiWeekPlanPriority[form.priority]}
                    onValueChange={(value) =>
                      set({
                        priority: FfiWeekPlanPriority[value as keyof typeof FfiWeekPlanPriority],
                      })
                    }
                    options={(['A', 'B', 'C'] as const).map((letter) => ({
                      value: letter,
                      label: letter,
                      testID: `plan-line-priority-${letter}`,
                    }))}
                  />
                  <Txt role="captionBold" tone="secondary">
                    {t('weekPlan.goal')}
                  </Txt>
                  <Stepper
                    testID="plan-line-goal"
                    accessibilityLabel={t('weekPlan.goal')}
                    decrementLabel={t('weekPlan.timeLess')}
                    incrementLabel={t('weekPlan.timeMore')}
                    value={form.goalSeconds ?? 0}
                    min={0}
                    max={MAX_SECONDS}
                    scale={TIME_SCALE}
                    format={(v) => (v > 0 ? formatDuration(v) : NONE)}
                    onChange={(v) => set({ goalSeconds: v > 0 ? v : null })}
                  />
                </>
              ) : null}
              <Txt role="captionBold" tone="secondary">
                {t('weekPlan.time')}
              </Txt>
              <Stepper
                testID="plan-line-time"
                accessibilityLabel={t('weekPlan.time')}
                decrementLabel={t('weekPlan.timeLess')}
                incrementLabel={t('weekPlan.timeMore')}
                value={form.seconds ?? sumShown ?? 0}
                min={0}
                max={MAX_SECONDS}
                scale={TIME_SCALE}
                format={(v) => (v > 0 ? formatDuration(v) : NONE)}
                onChange={(v) => set({ seconds: v > 0 ? v : null })}
              />
              {form.seconds != null && summed != null && stepsFollowed ? (
                <Txt role="caption" tone="secondary" testID="plan-line-time-typed">
                  {t('weekPlan.timeTyped', { sum: formatDuration(summed) })}
                </Txt>
              ) : null}
              {sumShown != null ? (
                <Txt role="caption" tone="secondary" testID="plan-line-time-sum">
                  {t('weekPlan.timeFromSteps')}
                </Txt>
              ) : null}
              <Txt role="captionBold" tone="secondary">
                {t('weekPlan.distance')}
              </Txt>
              <Stepper
                testID="plan-line-distance"
                accessibilityLabel={t('weekPlan.distance')}
                decrementLabel={t('weekPlan.distanceLess')}
                incrementLabel={t('weekPlan.distanceMore')}
                value={form.metres ?? 0}
                min={0}
                max={MAX_METRES}
                scale={isMetric ? DISTANCE_SCALE.metric : DISTANCE_SCALE.imperial}
                format={(v) => (v > 0 ? formatDistance(v, isMetric) : NONE)}
                onChange={(v) => set({ metres: v > 0 ? v : null })}
              />
              <TextField
                testID="plan-line-starts-at"
                label={t('weekPlan.startsAt')}
                value={form.startsAt}
                onChangeText={(startsAt) => set({ startsAt })}
                maxLength={5}
                placeholder="06:30"
                error={
                  form.startsAt !== '' && !startsAtValid(form.startsAt)
                    ? t('weekPlan.startsAtInvalid')
                    : null
                }
              />
              <TextField
                testID="plan-line-note"
                label={t('weekPlan.note')}
                value={form.note}
                onChangeText={(note) => set({ note })}
                multiline
              />
              {!template && canRepeat(line, form) ? (
                <Stack gap="sm" testID="plan-line-repeat">
                  <SwitchRow
                    testID="plan-line-repeat-on"
                    title={t('weekPlan.repeats')}
                    value={repeat.on}
                    onValueChange={(on) => setRepeat((prev) => ({ ...prev, on }))}
                  />
                  {repeat.on ? (
                    <Stack gap="sm">
                      <ToggleButtonRow
                        layout="hug"
                        testID="plan-line-repeat-every"
                        value={String(repeat.every)}
                        onValueChange={(value) =>
                          setRepeat((prev) => ({ ...prev, every: value === '2' ? 2 : 1 }))
                        }
                        options={[
                          {
                            value: '1',
                            label: t('weekPlan.repeatEveryWeek'),
                            testID: 'plan-line-repeat-1',
                          },
                          {
                            value: '2',
                            label: t('weekPlan.repeatEverySecond'),
                            testID: 'plan-line-repeat-2',
                          },
                        ]}
                      />
                      {form.day != null ? (
                        <Stack row gap="sm">
                          {days.map((label, i) => (
                            <ToggleButton
                              key={label}
                              testID={`plan-line-repeat-day-${i}`}
                              label={label}
                              selected={repeat.days.includes(i) || dayAt(shownWeek, i) === form.day}
                              onPress={() =>
                                setRepeat((prev) => ({
                                  ...prev,
                                  days: prev.days.includes(i)
                                    ? prev.days.filter((d) => d !== i)
                                    : [...prev.days, i],
                                }))
                              }
                            />
                          ))}
                        </Stack>
                      ) : null}
                      <Stepper
                        testID="plan-line-repeat-weeks"
                        accessibilityLabel={t('weekPlan.repeatWeeks')}
                        decrementLabel={t('weekPlan.repeatWeeksLess')}
                        incrementLabel={t('weekPlan.repeatWeeksMore')}
                        value={repeat.weeks}
                        min={1}
                        max={MAX_REPEAT_WEEKS}
                        scale={{ perStored: 1, step: 1 }}
                        format={(v) => t('weekPlan.repeatWeeksValue', { count: v })}
                        onChange={(weeks) => setRepeat((prev) => ({ ...prev, weeks }))}
                      />
                      {/* Held at two lines so a changing answer never moves the sheet. */}
                      <Txt
                        role="caption"
                        tone="secondary"
                        numberOfLines={2}
                        testID="plan-line-repeat-answer"
                      >
                        {repeatAnswer && 'refused' in repeatAnswer
                          ? repeatAnswer.refused
                          : repeatPreview
                            ? repeatPreview.lastDay
                              ? t('weekPlan.repeatCountDay', {
                                  count: repeatPreview.entries,
                                  day: formatShortDateWithWeekday(repeatPreview.lastDay),
                                })
                              : t('weekPlan.repeatCountWeek', {
                                  count: repeatPreview.entries,
                                  week: formatShortDateWithWeekday(repeatPreview.lastWeek ?? ''),
                                })
                            : ' '}
                      </Txt>
                    </Stack>
                  ) : null}
                </Stack>
              ) : null}
            </Stack>
          ) : null}
          {line?.seriesId && reachOffersLater(reach) && !template ? (
            <SeriesScopeRow
              testID="plan-line-scope"
              scope={scope}
              onChange={setScope}
              reach={reach}
            />
          ) : null}
          {line ? (
            <Button
              testID="plan-line-remove"
              label={t('weekPlan.remove')}
              variant="ghost"
              onPress={remove}
            />
          ) : (
            <>
              <Button
                testID="plan-line-add-another"
                label={t('weekPlan.addAnother')}
                variant="secondary"
                disabled={!canSave}
                onPress={addAnother}
              />
              <Txt role="caption" tone="secondary" testID="plan-line-help">
                {t(
                  template
                    ? 'planLibrary.addHelp'
                    : input.exchangeOn
                      ? 'weekPlan.addHelpSent'
                      : input.hasIntervals
                        ? 'weekPlan.addHelpIntervals'
                        : 'weekPlan.addHelp'
                )}
              </Txt>
            </>
          )}
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
});
