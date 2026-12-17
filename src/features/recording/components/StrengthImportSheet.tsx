/**
 * What a picked strength file holds, and what it becomes: a saved workout to start from, or
 * training already done that goes where a recording goes. Neither is chosen beforehand. A plan
 * holds nothing done, so it only becomes a saved workout.
 */

import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  strength,
  type FfiStrengthUnmatchedName,
  type StrengthDocument,
  type StrengthRefusal,
} from 'veloqrs';

import { useAthlete, useTheme } from '@/shared/app';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { useSheetOpener, useSheetRequest } from '@/shared/app/sheetRequest';
import { formatDateTime } from '@/shared/format/format';
import { engineErrorKey } from '@/shared/native/engineError';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { queryKeys } from '@/shared/query/queryKeys';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { SheetActions, SheetHeader } from '@/shared/ui/SheetHeader';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { TextField } from '@/shared/ui/TextField';
import {
  importFinishedSession,
  parseLengthSecs,
  parseStartInput,
} from '@/features/recording/lib/strengthImport';
import { keptReason, type KeptReason } from '@/features/recording/lib/strengthFinish';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

type Choice = 'workout' | 'finished';

/** The exercise the athlete chose for one of the file's unmatched names. */
type Picked = { category: number; exerciseName: number; label: string };

/** Why the last Import stored nothing. */
type Problem = { message: string; activityId?: string };

function refusalText(t: TFunction, refusal: StrengthRefusal): string {
  switch (refusal.reason) {
    case 'missingColumn':
      return refusal.row === undefined
        ? t('strengthImport.refused.missingColumn', { column: refusal.column })
        : t('strengthImport.refused.missingColumnRow', {
            column: refusal.column,
            row: refusal.row,
          });
    case 'outOfRange':
      return refusal.row === undefined
        ? t('strengthImport.refused.outOfRange', { column: refusal.column })
        : t('strengthImport.refused.outOfRangeRow', { column: refusal.column, row: refusal.row });
    case 'unknownExercise':
    case 'badRepeat':
      return t(`strengthImport.refused.${refusal.reason}`, { row: refusal.row });
    case 'unmatchedExercise':
      return t('strengthImport.refused.unmatchedExercise', { name: refusal.name });
    case 'tooManySteps':
      return t('strengthImport.refused.tooManySteps', { limit: refusal.limit });
    default:
      return t(`strengthImport.refused.${refusal.reason}`);
  }
}

/** One unmatched name: the engine's best hits, the picker for anything else. */
function UnmatchedName({
  index,
  unmatched,
  picked,
  onPick,
  onOther,
}: {
  index: number;
  unmatched: FfiStrengthUnmatchedName;
  picked: Picked | undefined;
  onPick: (choice: Picked) => void;
  onOther: () => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const hits = unmatched.hits.map((hit) => ({
    category: hit.category,
    exerciseName: hit.name,
    label: hit.label,
  }));
  const same = (a: Picked, b: Picked | undefined) =>
    a.category === b?.category && a.exerciseName === b.exerciseName;
  // A choice from the picker is not among the hits, so it gets a row of its own.
  const options = picked && !hits.some((hit) => same(hit, picked)) ? [...hits, picked] : hits;
  return (
    <View style={styles.unmatched}>
      <Text style={[styles.name, { color: palette.textPrimary }]}>{unmatched.name}</Text>
      <RowGroup>
        {options.map((option, at) => (
          <Row
            key={`${option.category}-${option.exerciseName}`}
            testID={`strength-import-hit-${index}-${at}`}
            behaviour="select"
            selected={same(option, picked)}
            accessibilityLabel={`${unmatched.name}, ${option.label}`}
            onPress={() => onPick(option)}
          >
            <Text style={[styles.name, styles.option, { color: palette.textPrimary }]}>
              {option.label}
            </Text>
          </Row>
        ))}
        <Row
          testID={`strength-import-other-${index}`}
          behaviour="act"
          accessibilityLabel={`${unmatched.name}, ${t('strengthImport.otherExercise')}`}
          onPress={onOther}
        >
          <Text style={[styles.name, styles.option, { color: palette.textPrimary }]}>
            {t('strengthImport.otherExercise')}
          </Text>
        </Row>
      </RowGroup>
    </View>
  );
}

export function StrengthImportSheet() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const queryClient = useQueryClient();
  const openSheet = useSheetOpener();
  const { data: athlete } = useAthlete();
  const { input, resolve } = useSheetRequest<'sheets/strength-import'>();
  const [read] = useState<StrengthDocument | null>(() =>
    input ? strength.readStrengthDocument(input.data, input.fileName) : null
  );
  const [selected, setChoice] = useState<Choice | null>(null);
  const [kept, setKept] = useState<KeptReason | null>(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [minutes, setMinutes] = useState('');
  const [picks, setPicks] = useState<ReadonlyMap<string, Picked>>(new Map());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  if (!input || !read) return null;

  const preview = read.kind === 'read' ? read.preview : null;
  const choice = preview?.isPlan ? 'workout' : selected;
  const needsStart = choice === 'finished' && preview?.start === undefined;
  const needsLength = choice === 'finished' && preview?.needsLength === true;
  const start = needsStart ? parseStartInput(date, time) : undefined;
  const lengthSecs = needsLength ? parseLengthSecs(minutes) : undefined;
  const unmatched = preview?.unmatched ?? [];
  const choices = unmatched.flatMap(({ name }) => {
    const picked = picks.get(name);
    return picked ? [{ name, category: picked.category, exerciseName: picked.exerciseName }] : [];
  });
  const ready =
    choice !== null &&
    !busy &&
    choices.length === unmatched.length &&
    (!needsStart || start !== undefined) &&
    (!needsLength || lengthSecs !== undefined);

  const choose = (next: Choice) => {
    setChoice(next);
    setProblem(null);
    if (next === 'finished') setKept(keptReason());
  };

  const pick = (name: string, picked: Picked) => {
    setPicks((held) => new Map(held).set(name, picked));
    setProblem(null);
  };

  const pickOther = async (name: string) => {
    const result = await openSheet('sheets/exercise-picker', {
      gender: athlete?.sex === 'F' ? 'female' : 'male',
      after: null,
    });
    if (result.kind !== 'selected') return;
    const { category, name: exerciseName, displayName } = result.value;
    pick(name, { category, exerciseName, label: displayName });
  };

  const importWorkout = () => {
    const answer = strength.importStrengthWorkout(
      input.data,
      input.fileName,
      Date.now() / 1000,
      choices
    );
    if (answer.kind === 'refused') {
      setProblem({ message: refusalText(t, answer.refusal) });
      return;
    }
    showNotice({ message: t('strengthImport.workoutSaved') });
    resolve(true);
  };

  const importFinished = async () => {
    const outcome = await importFinishedSession({ ...input, start, lengthSecs, choices });
    switch (outcome.kind) {
      case 'imported':
        if (outcome.notice === null) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.activities.infinite.all });
          requestSyncRefresh();
        } else {
          showNotice({ message: t(outcome.notice), duration: NOTICE_LONG_MS });
        }
        resolve(true);
        return;
      case 'alreadyHeld':
        setProblem({
          message: t('strengthImport.alreadyHeld'),
          activityId: outcome.activityId,
        });
        return;
      case 'refused':
        setProblem({ message: refusalText(t, outcome.refusal) });
        return;
      case 'missingLength':
      case 'noSets':
      case 'missingStart':
      case 'futureStart':
        setProblem({ message: t(`strengthImport.refused.${outcome.kind}`) });
    }
  };

  const confirm = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    try {
      if (choice === 'workout') importWorkout();
      else await importFinished();
    } catch (error) {
      setProblem({ message: t(engineErrorKey(error, 'strengthImport.failed')) });
    }
    setBusy(false);
  };

  const activityId = problem?.activityId;
  const openHeld = (id: string) => {
    goBack();
    navigateTo(`/activity/${id}`);
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'strength-import-cancel',
    confirm: preview
      ? {
          label: t('strengthImport.confirm'),
          onPress: () => void confirm(),
          disabled: !ready,
          testID: 'strength-import-confirm',
        }
      : undefined,
  };

  const secondary = [styles.caption, { color: palette.textSecondary }];
  const option = (value: Choice) => (
    <Row
      testID={`strength-import-${value}`}
      behaviour="select"
      selected={choice === value}
      accessibilityLabel={`${t(`strengthImport.${value}`)}, ${t(`strengthImport.${value}Hint`)}`}
      onPress={() => choose(value)}
    >
      <View style={styles.option}>
        <Text style={[styles.name, { color: palette.textPrimary }]}>
          {t(`strengthImport.${value}`)}
        </Text>
        <Text style={secondary}>{t(`strengthImport.${value}Hint`)}</Text>
      </View>
    </Row>
  );

  return (
    <SheetScrollView
      testID="strength-import-sheet"
      contentContainerStyle={styles.body}
      keyboardShouldPersistTaps="handled"
      footer={<SheetActions {...actions} />}
    >
      <SheetHeader title={t('strengthImport.title')} subtitle={input.fileName} {...actions} />
      {read.kind === 'refused' ? (
        <Text testID="strength-import-refused" style={[styles.name, { color: palette.errorText }]}>
          {refusalText(t, read.refusal)}
        </Text>
      ) : (
        <>
          <Text style={secondary}>
            {t('strength.recorder.workoutSummary', {
              exercises: read.preview.exerciseCount,
              sets: read.preview.setCount,
            })}
          </Text>
          {read.preview.start !== undefined ? (
            <Text style={secondary}>
              {t('strengthImport.starts', {
                date: formatDateTime(read.preview.start * 1000),
              })}
            </Text>
          ) : null}
          <View>
            {read.preview.exerciseNames.map((name, index) => (
              <Text key={`${index}-${name}`} style={[styles.name, { color: palette.textPrimary }]}>
                {name}
              </Text>
            ))}
          </View>
          {read.preview.leftOutSetCount > 0 ? (
            <Text testID="strength-import-left-out" style={secondary}>
              {t('strengthImport.leftOut', { count: read.preview.leftOutSetCount })}
            </Text>
          ) : null}
          {unmatched.length > 0 ? (
            <View testID="strength-import-unmatched" style={styles.unmatchedList}>
              <Text style={secondary}>{t('strengthImport.chooseExercises')}</Text>
              {unmatched.map((entry, index) => (
                <UnmatchedName
                  key={entry.name}
                  index={index}
                  unmatched={entry}
                  picked={picks.get(entry.name)}
                  onPick={(picked) => pick(entry.name, picked)}
                  onOther={() => void pickOther(entry.name)}
                />
              ))}
            </View>
          ) : null}
          {read.preview.isPlan ? (
            <Text style={secondary}>{t('strengthImport.planSaved')}</Text>
          ) : (
            <Card variant="tinted" padding="none">
              <RowGroup>
                {option('workout')}
                {option('finished')}
              </RowGroup>
            </Card>
          )}
          {choice === 'finished' ? (
            <Text testID="strength-import-destination" style={secondary}>
              {t(kept === null ? 'strengthImport.willUpload' : 'strengthImport.willKeep')}
            </Text>
          ) : null}
          {needsStart ? (
            <>
              <TextField
                testID="strength-import-date"
                label={t('strengthImport.startDate')}
                value={date}
                onChangeText={setDate}
                placeholder="2026-01-31"
                keyboardType="numbers-and-punctuation"
              />
              <TextField
                testID="strength-import-time"
                label={t('strengthImport.startTime')}
                value={time}
                onChangeText={setTime}
                placeholder="18:30"
                keyboardType="numbers-and-punctuation"
              />
            </>
          ) : null}
          {needsLength ? (
            <TextField
              testID="strength-import-length"
              label={t('strengthImport.length')}
              value={minutes}
              onChangeText={setMinutes}
              placeholder="60"
              keyboardType="decimal-pad"
            />
          ) : null}
        </>
      )}
      {problem ? (
        <Text testID="strength-import-problem" style={[styles.name, { color: palette.errorText }]}>
          {problem.message}
        </Text>
      ) : null}
      {activityId !== undefined ? (
        <Button
          testID="strength-import-open"
          variant="secondary"
          label={t('strengthImport.openActivity')}
          onPress={() => openHeld(activityId)}
        />
      ) : null}
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md, gap: spacing.sm },
  option: { flex: 1, gap: spacing.xs },
  unmatchedList: { gap: spacing.sm },
  unmatched: { gap: spacing.xs },
  name: { ...typography.bodyCompact },
  caption: { ...typography.caption },
});
