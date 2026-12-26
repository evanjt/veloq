import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, FfiWeekPlanCommand, type FfiWeekPlanLine } from 'veloqrs';

import {
  MAX_REPEAT_COUNT,
  STEP_KINDS,
  STEP_WORDS_LIMIT,
  TARGET_METRICS,
  TARGET_DEFAULT,
  TARGET_MIN,
  TARGET_MAX,
  CADENCE_DEFAULT,
  CADENCE_MIN,
  CADENCE_MAX,
  barSteps,
  canSaveSteps,
  newRepeat,
  newStep,
  overBudget,
  stepsBody,
  totalSeconds,
  type BuilderItem,
  type BuilderStep,
  type StepKind,
  type TargetMetric,
} from '@/features/fitness';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useTheme } from '@/shared/app';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { formatDistance, formatDuration, formatPercent } from '@/shared/format';
import { engineErrorMessage } from '@/shared/native/engineError';
import { showNotice } from '@/shared/ui/Notice';
import {
  Button,
  Row,
  SheetActions,
  SheetHeader,
  Stack,
  Stepper,
  SwitchRow,
  TextField,
  ToggleButtonRow,
  Txt,
} from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing, zoneColorsDark, zoneColorsLight } from '@/theme';

/** One press moves a time half a minute and a distance a hundred metres or a tenth of a mile. */
const TIME_SCALE = { perStored: 1 / 60, step: 0.5 } as const;
const DISTANCE_SCALE = {
  metric: { perStored: 1 / 1000, step: 0.1 },
  imperial: { perStored: 1 / 1609.344, step: 0.1 },
} as const;
const MAX_SECONDS = 6 * 3600;
const MAX_METRES = 200_000;
const BAR_HEIGHT = spacing.md;

const PERCENT_SCALE = { perStored: 1, step: 1 } as const;
const METRIC_KEYS = {
  power: 'weekPlan.targetPower',
  heartRate: 'weekPlan.targetHeartRate',
  pace: 'weekPlan.targetPace',
} as const satisfies Record<TargetMetric, string>;

const KIND_KEYS = {
  warmUp: 'weekPlan.kindWarmUp',
  work: 'weekPlan.kindWork',
  recover: 'weekPlan.kindRecover',
  coolDown: 'weekPlan.kindCoolDown',
  open: 'weekPlan.kindOpen',
} as const satisfies Record<StepKind, string>;
/** The zone each kind of step is drawn in on the bar. */
const KIND_ZONE: Record<StepKind, 'zone1' | 'zone2' | 'zone3' | 'zone4'> = {
  warmUp: 'zone1',
  work: 'zone4',
  recover: 'zone2',
  coolDown: 'zone1',
  open: 'zone3',
};

type Where = { i: number; j: number | null };

function stepAt(items: readonly BuilderItem[], at: Where): BuilderStep | null {
  const item = items[at.i];
  if (!item) return null;
  if (item.type === 'step') return at.j == null ? item : null;
  return at.j == null ? null : (item.steps[at.j] ?? null);
}

function withStep(items: readonly BuilderItem[], at: Where, next: BuilderStep): BuilderItem[] {
  return items.map((item, i) => {
    if (i !== at.i) return item;
    if (item.type === 'step') return { type: 'step', ...next };
    return { ...item, steps: item.steps.map((s, j) => (j === at.j ? next : s)) };
  });
}

function withoutStep(items: readonly BuilderItem[], at: Where): BuilderItem[] {
  return items.flatMap((item, i) => {
    if (i !== at.i) return [item];
    if (item.type === 'step' || at.j == null) return [];
    const steps = item.steps.filter((_, j) => j !== at.j);
    return steps.length > 0 ? [{ ...item, steps }] : [];
  });
}

/** The builder: the step bar, one row a step, Add step and Repeat at the foot, a page a step. */
export function PlanStepsSheet() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/plan-steps'>();
  const [items, setItems] = useState<BuilderItem[]>(() => [...(input?.items ?? [])]);
  const [editing, setEditing] = useState<Where | null>(null);
  const [tooLong, setTooLong] = useState(false);
  /** The coming entries a saved change was offered to, and the ones ticked. */
  const [offer, setOffer] = useState<FfiWeekPlanLine[] | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const zones = isDark ? zoneColorsDark : zoneColorsLight;

  if (!input) return null;

  const lengthText = (step: BuilderStep) =>
    step.length.by === 'time'
      ? formatDuration(step.length.seconds)
      : step.length.by === 'distance'
        ? formatDistance(step.length.metres, isMetric)
        : t('weekPlan.lengthPress');
  const rowText = (step: BuilderStep) =>
    [t(KIND_KEYS[step.kind]), lengthText(step), step.words].filter((p) => p !== '').join(' · ');

  const update = (next: BuilderItem[]) => {
    setTooLong(false);
    setItems(next);
  };
  const done = () => {
    if (!canSaveSteps(items)) return;
    if (overBudget(items)) {
      // The form stays as it is, so the athlete can take a step out and press Done again.
      setTooLong(true);
      return;
    }
    const saved = input.saved;
    if (!saved) {
      resolve({ items });
      return;
    }
    try {
      const changed = fitness.changePlanLibraryWorkout(
        saved.id,
        { body: stepsBody(items) },
        saved.today
      );
      const ids = new Set(changed?.offered ?? []);
      const entries = ids.size > 0 ? fitness.getPlanEntriesFromSaved(saved.id, saved.today) : [];
      const coming = entries.filter((e) => ids.has(e.id));
      if (coming.length === 0) {
        resolve({ items });
        return;
      }
      setOffer(coming);
    } catch (error) {
      // The form stays as it is, so the athlete can fix it and press Done again.
      showNotice({ message: engineErrorMessage(error) || t('weekPlan.notSaved') });
    }
  };
  const finishOffer = (apply: boolean) => {
    const ids = (offer ?? []).map((e) => e.id).filter((id) => ticked.has(id));
    if (apply && ids.length > 0 && input.saved) {
      try {
        const made = fitness.changeWeekPlanAll([
          FfiWeekPlanCommand.Refresh.new({ ids, today: input.saved.today }),
        ] as Parameters<typeof fitness.changeWeekPlanAll>[0]);
        showNotice({
          message: t('strength.build.offerDone'),
          action: { label: t('common.undo'), onPress: () => fitness.undoWeekPlan(made) },
        });
      } catch {
        showNotice({ message: t('weekPlan.notSaved') });
      }
    }
    resolve({ items });
  };
  const toggle = (id: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-steps-cancel',
    confirm: {
      label: t('common.done'),
      onPress: done,
      disabled: !canSaveSteps(items),
      testID: 'plan-steps-save',
    },
  };

  if (offer) {
    const offerActions = {
      onCancel: () => finishOffer(false),
      cancelTestID: 'plan-steps-offer-skip',
      confirm: {
        label: t('strength.build.offerApply'),
        onPress: () => finishOffer(true),
        disabled: ticked.size === 0,
        testID: 'plan-steps-offer-apply',
      },
    };
    return (
      <SheetScrollView testID="plan-steps-offer" footer={<SheetActions {...offerActions} />}>
        <SheetHeader title={t('strength.build.offerTitle')} {...offerActions} />
        <View style={styles.body}>
          <Stack gap="sm">
            <Txt role="caption" tone="secondary">
              {t('strength.build.offerNote', { name: input.saved?.name ?? '' })}
            </Txt>
            {offer.map((entry) => (
              <SwitchRow
                key={entry.id}
                testID={`plan-steps-offer-${entry.id}`}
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

  const step = editing ? stepAt(items, editing) : null;
  if (editing && step) {
    const change = (patch: Partial<BuilderStep>) =>
      update(withStep(items, editing, { ...step, ...patch }));
    const { target, cadence } = step;
    return (
      <SheetScrollView testID="plan-step-page" footer={<SheetActions {...actions} />}>
        <SheetHeader title={t('weekPlan.buildSteps')} {...actions} />
        <View style={styles.body}>
          <Stack gap="md">
            <ToggleButtonRow
              layout="hug"
              testID="plan-step-kind"
              value={step.kind}
              onValueChange={(kind) => change({ kind: kind as StepKind })}
              options={STEP_KINDS.map((kind) => ({ value: kind, label: t(KIND_KEYS[kind]) }))}
            />
            <ToggleButtonRow
              layout="hug"
              testID="plan-step-length"
              value={step.length.by}
              onValueChange={(by) =>
                change({
                  length:
                    by === 'time'
                      ? { by: 'time', seconds: 300 }
                      : by === 'distance'
                        ? { by: 'distance', metres: 1000 }
                        : { by: 'press' },
                })
              }
              options={[
                { value: 'time', label: t('weekPlan.time') },
                { value: 'distance', label: t('weekPlan.distance') },
                { value: 'press', label: t('weekPlan.lengthPress') },
              ]}
            />
            {step.length.by === 'time' ? (
              <Stepper
                testID="plan-step-time"
                accessibilityLabel={t('weekPlan.time')}
                decrementLabel={t('weekPlan.timeLess')}
                incrementLabel={t('weekPlan.timeMore')}
                value={step.length.seconds}
                min={30}
                max={MAX_SECONDS}
                scale={TIME_SCALE}
                format={(v) => formatDuration(v)}
                onChange={(seconds) => change({ length: { by: 'time', seconds } })}
              />
            ) : null}
            {step.length.by === 'distance' ? (
              <Stepper
                testID="plan-step-distance"
                accessibilityLabel={t('weekPlan.distance')}
                decrementLabel={t('weekPlan.distanceLess')}
                incrementLabel={t('weekPlan.distanceMore')}
                value={step.length.metres}
                min={100}
                max={MAX_METRES}
                scale={isMetric ? DISTANCE_SCALE.metric : DISTANCE_SCALE.imperial}
                format={(v) => formatDistance(v, isMetric)}
                onChange={(metres) => change({ length: { by: 'distance', metres } })}
              />
            ) : null}
            <ToggleButtonRow
              layout="hug"
              testID="plan-step-target"
              value={target?.metric ?? 'none'}
              onValueChange={(metric) =>
                change(
                  metric === 'none'
                    ? { target: undefined, ramp: undefined }
                    : {
                        target: {
                          metric: metric as TargetMetric,
                          ...TARGET_DEFAULT[metric as TargetMetric],
                        },
                      }
                )
              }
              options={[
                { value: 'none', label: t('weekPlan.targetNone') },
                ...TARGET_METRICS.map((m) => ({ value: m, label: t(METRIC_KEYS[m]) })),
              ]}
            />
            {target ? (
              <>
                <Stepper
                  testID="plan-step-target-from"
                  accessibilityLabel={t('weekPlan.targetFrom')}
                  decrementLabel={t('weekPlan.targetLess')}
                  incrementLabel={t('weekPlan.targetMore')}
                  value={target.from}
                  min={TARGET_MIN}
                  max={step.ramp ? TARGET_MAX : target.to}
                  scale={PERCENT_SCALE}
                  format={(v) => formatPercent(v)}
                  onChange={(from) => change({ target: { ...target, from } })}
                />
                <Stepper
                  testID="plan-step-target-to"
                  accessibilityLabel={t('weekPlan.targetTo')}
                  decrementLabel={t('weekPlan.targetLess')}
                  incrementLabel={t('weekPlan.targetMore')}
                  value={target.to}
                  min={step.ramp ? TARGET_MIN : target.from}
                  max={TARGET_MAX}
                  scale={PERCENT_SCALE}
                  format={(v) => formatPercent(v)}
                  onChange={(to) => change({ target: { ...target, to } })}
                />
                <ToggleButtonRow
                  layout="hug"
                  testID="plan-step-ramp"
                  value={step.ramp ? 'ramp' : 'range'}
                  onValueChange={(v) => change({ ramp: v === 'ramp' ? true : undefined })}
                  options={[
                    { value: 'range', label: t('weekPlan.targetRange') },
                    { value: 'ramp', label: t('weekPlan.targetRamp') },
                  ]}
                />
              </>
            ) : null}
            <ToggleButtonRow
              layout="hug"
              testID="plan-step-cadence"
              value={cadence ? 'on' : 'off'}
              onValueChange={(v) =>
                change({ cadence: v === 'on' ? { ...CADENCE_DEFAULT } : undefined })
              }
              options={[
                { value: 'off', label: t('weekPlan.cadenceNone') },
                { value: 'on', label: t('weekPlan.cadence') },
              ]}
            />
            {cadence ? (
              <>
                <Stepper
                  testID="plan-step-cadence-from"
                  accessibilityLabel={t('weekPlan.targetFrom')}
                  decrementLabel={t('weekPlan.targetLess')}
                  incrementLabel={t('weekPlan.targetMore')}
                  value={cadence.from}
                  min={CADENCE_MIN}
                  max={cadence.to}
                  scale={PERCENT_SCALE}
                  format={(v) => t('weekPlan.cadenceValue', { value: v })}
                  onChange={(from) => change({ cadence: { ...cadence, from } })}
                />
                <Stepper
                  testID="plan-step-cadence-to"
                  accessibilityLabel={t('weekPlan.targetTo')}
                  decrementLabel={t('weekPlan.targetLess')}
                  incrementLabel={t('weekPlan.targetMore')}
                  value={cadence.to}
                  min={cadence.from}
                  max={CADENCE_MAX}
                  scale={PERCENT_SCALE}
                  format={(v) => t('weekPlan.cadenceValue', { value: v })}
                  onChange={(to) => change({ cadence: { ...cadence, to } })}
                />
              </>
            ) : null}
            <TextField
              testID="plan-step-words"
              label={t('weekPlan.stepWords')}
              value={step.words}
              onChangeText={(words) => change({ words })}
              maxLength={STEP_WORDS_LIMIT}
            />
            <Button
              testID="plan-step-back"
              label={t('weekPlan.backToSteps')}
              variant="secondary"
              onPress={() => setEditing(null)}
            />
            <Button
              testID="plan-step-remove"
              label={t('weekPlan.removeStep')}
              variant="ghost"
              onPress={() => {
                update(withoutStep(items, editing));
                setEditing(null);
              }}
            />
          </Stack>
        </View>
      </SheetScrollView>
    );
  }

  const bar = barSteps(items);
  const total = totalSeconds(items);
  const barWeight = (s: BuilderStep) => (s.length.by === 'time' ? s.length.seconds : 60);
  return (
    <SheetScrollView testID="plan-steps-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={t('weekPlan.buildSteps')} {...actions} />
      <View style={styles.body}>
        <Stack gap="md">
          {bar.length > 0 ? (
            <View style={styles.bar} testID="plan-steps-bar">
              {bar.map((s, i) => (
                <View
                  key={i}
                  style={{ flex: barWeight(s), backgroundColor: zones[KIND_ZONE[s.kind]] }}
                />
              ))}
            </View>
          ) : null}
          {total != null ? (
            <Txt role="caption" tone="secondary" testID="plan-steps-total">
              {formatDuration(total)}
            </Txt>
          ) : null}
          {items.map((item, i) =>
            item.type === 'step' ? (
              <Row
                key={i}
                testID={`plan-steps-row-${i}`}
                behaviour="navigate"
                inset="none"
                accessibilityLabel={rowText(item)}
                onPress={() => setEditing({ i, j: null })}
              >
                <Txt role="body" style={styles.fill}>
                  {rowText(item)}
                </Txt>
              </Row>
            ) : (
              <Stack key={i} gap="xs" testID={`plan-steps-repeat-${i}`}>
                <Stepper
                  testID={`plan-steps-repeat-count-${i}`}
                  accessibilityLabel={t('weekPlan.repeatCount', { count: item.count })}
                  decrementLabel={t('weekPlan.timeLess')}
                  incrementLabel={t('weekPlan.timeMore')}
                  value={item.count}
                  min={1}
                  max={MAX_REPEAT_COUNT}
                  scale={{ perStored: 1, step: 1 }}
                  format={(v) => t('weekPlan.repeatCount', { count: v })}
                  onChange={(count) =>
                    update(items.map((it, k) => (k === i ? { ...item, count } : it)))
                  }
                />
                {item.steps.map((s, j) => (
                  <View key={j} style={styles.inRepeat}>
                    <Row
                      testID={`plan-steps-row-${i}-${j}`}
                      behaviour="navigate"
                      inset="none"
                      accessibilityLabel={rowText(s)}
                      onPress={() => setEditing({ i, j })}
                    >
                      <Txt role="body" style={styles.fill}>
                        {rowText(s)}
                      </Txt>
                    </Row>
                  </View>
                ))}
              </Stack>
            )
          )}
          {tooLong ? (
            <Txt role="caption" tone="secondary" testID="plan-steps-too-long">
              {t('weekPlan.stepsOverBudget')}
            </Txt>
          ) : null}
          <Button
            testID="plan-steps-add"
            label={t('weekPlan.addStep')}
            variant="secondary"
            onPress={() => update([...items, { type: 'step', ...newStep() }])}
          />
          <Button
            testID="plan-steps-add-repeat"
            label={t('weekPlan.addRepeat')}
            variant="secondary"
            onPress={() => update([...items, newRepeat()])}
          />
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  bar: { flexDirection: 'row', height: BAR_HEIGHT, gap: spacing.xxs },
  inRepeat: { paddingLeft: spacing.md },
  fill: { flex: 1 },
});
