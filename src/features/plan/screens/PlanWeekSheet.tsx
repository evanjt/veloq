import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiPlanOwner, FfiPlanTargetMeasure, type FfiPlanWeekTarget } from 'veloqrs';

import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { ABSENT } from '@/shared/format/absent';
import { formatDistance, formatDuration } from '@/shared/format/format';
import {
  Button,
  SheetActions,
  SheetHeader,
  Stack,
  Stepper,
  TextField,
  ToggleButtonRow,
  Txt,
} from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing } from '@/theme';

import { weekCommands, type TargetRow } from '../lib/weekTargets';

const TIME_SCALE = { perStored: 1 / 60, step: 15 } as const;
const DISTANCE_SCALE = {
  metric: { perStored: 1 / 1000, step: 5 },
  imperial: { perStored: 1 / 1609.344, step: 5 },
} as const;
const LOAD_SCALE = { perStored: 1, step: 10 } as const;
const MAX_SECONDS = 100 * 3600;
const MAX_METRES = 5_000_000;
const MAX_LOAD = 5000;
const NOTE_LIMIT = 200;

/** The week's note and targets in one sheet: the athlete's own to change, the source's to read. */
export function PlanWeekSheet() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/plan-week'>();
  const [note, setNote] = useState(input?.note ?? '');
  const [rows, setRows] = useState<TargetRow[]>(() =>
    (input?.targets ?? [])
      .filter((target) => target.owner === FfiPlanOwner.Athlete)
      .map((target) => ({
        key: target.key,
        sport: target.sport,
        measure: target.measure,
        target: target.target,
      }))
  );
  const [measure, setMeasure] = useState<FfiPlanTargetMeasure>(FfiPlanTargetMeasure.Time);
  if (!input) return null;

  const received = input.targets.filter((target) => target.owner !== FfiPlanOwner.Athlete);
  const heldTargets = input.targets;
  const commands = weekCommands(
    input.week,
    { note: input.note, noteId: input.noteId, targets: heldTargets },
    { note, targets: rows }
  );
  const planned = (key: string | null): FfiPlanWeekTarget | undefined =>
    key == null ? undefined : input.targets.find((target) => target.key === key);

  const read = (m: FfiPlanTargetMeasure, value: number) =>
    m === FfiPlanTargetMeasure.Time
      ? formatDuration(value)
      : m === FfiPlanTargetMeasure.Distance
        ? formatDistance(value, isMetric)
        : String(Math.round(value));
  const measureName = (m: FfiPlanTargetMeasure) =>
    t(
      m === FfiPlanTargetMeasure.Time
        ? 'plan.measureTime'
        : m === FfiPlanTargetMeasure.Distance
          ? 'plan.measureDistance'
          : 'plan.measureLoad'
    );
  const sportLabel = (sport: string) =>
    sport === '' ? t('plan.allSports') : t(`activityTypes.${sport}`, sport);
  const scaleOf = (m: FfiPlanTargetMeasure) =>
    m === FfiPlanTargetMeasure.Time
      ? TIME_SCALE
      : m === FfiPlanTargetMeasure.Distance
        ? isMetric
          ? DISTANCE_SCALE.metric
          : DISTANCE_SCALE.imperial
        : LOAD_SCALE;
  const maxOf = (m: FfiPlanTargetMeasure) =>
    m === FfiPlanTargetMeasure.Time
      ? MAX_SECONDS
      : m === FfiPlanTargetMeasure.Distance
        ? MAX_METRES
        : MAX_LOAD;
  const change = (index: number, target: number) =>
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, target } : row)));

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-week-cancel',
    confirm: {
      label: t('common.done'),
      onPress: () => resolve(commands),
      disabled: commands.length === 0,
      testID: 'plan-week-save',
    },
  };

  return (
    <SheetScrollView testID="plan-week-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={t('plan.weekSheet')} {...actions} />
      <View style={styles.body}>
        <Stack gap="md">
          <TextField
            testID="plan-week-note"
            label={t('plan.weekNote')}
            value={note}
            onChangeText={setNote}
            maxLength={NOTE_LIMIT}
          />
          {input.receivedNotes.map((entry) => (
            <Stack key={entry.key} gap="xs" testID={`plan-week-received-note-${entry.key}`}>
              <Txt role="captionBold" tone="secondary">
                {t('plan.fromSource')}
              </Txt>
              <Txt role="body">{entry.name}</Txt>
            </Stack>
          ))}
          <Txt role="captionBold" tone="secondary">
            {t('plan.targetsHeading')}
          </Txt>
          {rows.map((row, index) => {
            const own = planned(row.key);
            return (
              <Stack key={row.key ?? `new-${index}`} gap="xs" testID={`plan-week-target-${index}`}>
                <Txt role="bodyBold">{`${sportLabel(row.sport)} · ${measureName(row.measure)}`}</Txt>
                <Stepper
                  testID={`plan-week-target-${index}-stepper`}
                  accessibilityLabel={measureName(row.measure)}
                  decrementLabel={t('plan.targetLess')}
                  incrementLabel={t('plan.targetMore')}
                  value={row.target}
                  min={0}
                  max={maxOf(row.measure)}
                  scale={scaleOf(row.measure)}
                  format={(v) => read(row.measure, v)}
                  onChange={(v) => v > 0 && change(index, v)}
                />
                {own ? (
                  <Txt role="caption" tone="secondary" testID={`plan-week-target-${index}-figures`}>
                    {t('weekPlan.plannedAndDone', {
                      planned: own.planned != null ? read(row.measure, own.planned) : ABSENT,
                      done: own.done != null ? read(row.measure, own.done) : ABSENT,
                    })}
                  </Txt>
                ) : null}
                <Button
                  testID={`plan-week-target-${index}-remove`}
                  label={t('plan.removeTarget')}
                  variant="ghost"
                  onPress={() => setRows((prev) => prev.filter((_, i) => i !== index))}
                />
              </Stack>
            );
          })}
          {received.map((target, index) => (
            <Stack
              key={`${target.key}-${index}`}
              gap="xs"
              testID={`plan-week-received-target-${index}`}
            >
              <Txt role="bodyBold">{`${t('plan.fromSource')} · ${sportLabel(target.sport)} · ${measureName(target.measure)}`}</Txt>
              <Txt role="body">{String(target.target)}</Txt>
            </Stack>
          ))}
          <ToggleButtonRow
            layout="hug"
            testID="plan-week-measure"
            value={String(measure)}
            onValueChange={(value) => setMeasure(Number(value) as FfiPlanTargetMeasure)}
            options={[
              FfiPlanTargetMeasure.Time,
              FfiPlanTargetMeasure.Distance,
              FfiPlanTargetMeasure.Load,
            ].map((m) => ({ value: String(m), label: measureName(m) }))}
          />
          <Button
            testID="plan-week-add-target"
            label={t('plan.addTarget')}
            variant="secondary"
            onPress={() =>
              setRows((prev) => [
                ...prev,
                {
                  key: null,
                  sport: '',
                  measure,
                  target: scaleOf(measure).step / scaleOf(measure).perStored,
                },
              ])
            }
          />
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});
