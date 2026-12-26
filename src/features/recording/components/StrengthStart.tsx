import { useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { ExtendedBodyPart } from 'react-native-body-highlighter';
import type { ParseKeys, TFunction } from 'i18next';
import {
  strength,
  type StrengthStart as StrengthStartKind,
  type FfiPlanStep,
  type FfiStrengthStartGroup,
  type FfiStrengthStartData,
  type FfiStrengthUntickedLift,
} from 'veloqrs';

import { useAthlete, useTheme } from '@/shared/app';
import { pickStrengthImport } from '@/shared/app/openStrengthImport';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { StrengthCardBodies } from '@/features/strength';
import { BODY_BOX } from '@/features/strength/light';
import { formatClockAt } from '@/shared/format/format';
import { engineErrorTag } from '@/shared/native/engineError';
import { shareFile, shareFileBytes } from '@/shared/native/shareFile';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { MenuPopup } from '@/shared/ui/ContextMenu';
import { inform } from '@/shared/ui/dialog';
import { Icon } from '@/shared/ui/Icon';
import { IconButton } from '@/shared/ui/IconButton';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { Row } from '@/shared/ui/Row';
import { RowGroup } from '@/shared/ui/RowGroup';
import { SectionTitle } from '@/shared/ui/SectionTitle';
import { informShareFailed } from '@/shared/ui/shareFailure';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import { useLargeText } from '@/shared/ui/useLargeText';
import { useBottomClearance } from '@/shared/ui/tabBarClearance';
import type { ManualPrefill } from './ManualEntryForm';
import { colors, darkColors, iconSize, sizes, spacing, typography } from '@/theme';

/** The front and back figures share one square thumbnail, so a row is 72 dp with its padding. */
const THUMBNAIL = sizes.iconTileLg;
const BODY_SCALE = THUMBNAIL / BODY_BOX.height;

interface StrengthStartProps {
  start: (from: StrengthStartKind) => unknown;
  refused: boolean;
  /** Opens the form that logs a past session without recording it. */
  onLogPast?: () => void;
  /** Opens that form for a lift that ended with no set ticked, prefilled with its length. */
  onLogUnticked?: (prefill: ManualPrefill) => void;
  /** Today's planned workout for this recording, when it has lines to start from. */
  plan?: { name: string; lines: FfiPlanStep[]; start: (lines: FfiPlanStep[]) => unknown } | null;
  /** The engine's read of the library to draw first, in place of reading it on mount. */
  data?: FfiStrengthStartData;
}

/** The equipment slugs the engine sends. Any other slug is named as `other`. */
const EQUIPMENT_SLUGS = new Set([
  'barbell',
  'dumbbell',
  'kettlebell',
  'cable',
  'machine',
  'band',
  'bodyweight',
  'other',
]);

/**
 * A group's equipment named in words, in the engine's order: the first name as the locale writes
 * it, the rest lower-cased, except in German where nouns keep their capital.
 */
function equipmentNames(equipment: readonly string[], t: TFunction, language: string): string {
  const lowerCase = !language.startsWith('de');
  return equipment
    .map((slug) => (EQUIPMENT_SLUGS.has(slug) ? slug : 'other'))
    .map((slug, index) => {
      const name = t(`strength.picker.equipment.${slug}` as ParseKeys);
      return index === 0 || !lowerCase ? name : name.toLocaleLowerCase(language);
    })
    .join(', ');
}

/** The equipment names lead the caption, before the days and the count, when there are any. */
function groupCaption(names: string, rest: string): string {
  return names ? `${names} · ${rest}` : rest;
}

function GroupCard({
  group,
  index,
  gender,
  onPress,
}: {
  group: FfiStrengthStartGroup;
  index: number;
  gender: 'male' | 'female';
  onPress: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const names = group.exerciseNames.join(', ');
  const muscles = useMemo(
    () =>
      group.muscles.map((muscle): ExtendedBodyPart => ({
        slug: muscle.slug as NonNullable<ExtendedBodyPart['slug']>,
        intensity: muscle.intensity,
      })),
    [group.muscles]
  );
  const caption = groupCaption(
    equipmentNames(group.equipment, t, i18n.language),
    t('strength.recorder.groupCaption', {
      when: t('strength.recorder.groupAgo', { count: group.lastDoneDays }),
      done: t('strength.recorder.groupDone', { count: group.times }),
    })
  );
  return (
    <Row
      testID={`strength-start-group-${index}`}
      behaviour="act"
      accessibilityLabel={t('strength.recorder.startFrom', { name: names })}
      onPress={onPress}
    >
      <StrengthCardBodies muscles={muscles} gender={gender} scale={BODY_SCALE} />
      <View style={styles.cardText}>
        <Text numberOfLines={2} style={[styles.names, { color: palette.textPrimary }]}>
          {names}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{caption}</Text>
      </View>
    </Row>
  );
}

/** The saved workout row's menu, sharing the file the engine writes for it. */
function WorkoutShare({
  workout,
  index,
  onEdit,
}: {
  workout: FfiStrengthStartData['workouts'][number];
  index: number;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const anchor = useRef<ViewInstance>(null);
  const title = t('strength.recorder.shareWorkout', { name: workout.name });

  const share = async (kind: 'fit' | 'json') => {
    try {
      if (kind === 'fit') {
        const file = strength.strengthWorkoutFit(workout.id);
        if (file) await shareFileBytes({ bytes: file.bytes, name: file.filename, kind, anchor });
      } else {
        const file = strength.strengthWorkoutJson(workout.id);
        if (file) await shareFile({ content: file.content, name: file.filename, kind, anchor });
      }
    } catch (error) {
      if (engineErrorTag(error)) {
        inform({
          title: t('export.shareFailedTitle'),
          message: t('strength.recorder.shareRefused'),
        });
      } else {
        informShareFailed(error, t);
      }
    }
  };

  return (
    <View ref={anchor} collapsable={false}>
      <MenuPopup
        title={title}
        visible={open}
        closeOnSelect
        onDismiss={() => setOpen(false)}
        entries={[
          {
            key: 'edit',
            label: t('strength.build.edit'),
            testID: 'strength-start-workout-edit',
            onPress: onEdit,
          },
          {
            key: 'fit',
            label: t('strength.recorder.shareWorkoutFit'),
            testID: 'strength-start-workout-share-fit',
            onPress: () => void share('fit'),
          },
          {
            key: 'json',
            label: t('strength.recorder.shareWorkoutJson'),
            testID: 'strength-start-workout-share-json',
            onPress: () => void share('json'),
          },
        ]}
      >
        <IconButton
          testID={`strength-start-workout-share-${index}`}
          accessibilityLabel={title}
          compact
          variant="ghost"
          onPress={() => setOpen(true)}
        >
          <Icon
            name="dots-vertical"
            size={iconSize.md}
            color={isDark ? darkColors.textSecondary : colors.textSecondary}
          />
        </IconButton>
      </MenuPopup>
    </View>
  );
}

function readStart() {
  return strength.getStrengthStartData(localWallClockToEpochSeconds(new Date()));
}

/**
 * Where a strength session begins: the sessions the athlete has done the same way before, the
 * saved workouts and an empty start. What each offers is the engine's read of the library; a tap
 * starts the session from that source and the engine prepares it.
 */
export function StrengthStart({
  start,
  refused,
  plan,
  onLogPast,
  onLogUnticked,
  data: initial,
}: StrengthStartProps) {
  const { t, i18n } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const bottomClearance = useBottomClearance();
  const { data: athlete } = useAthlete();
  const gender = athlete?.sex === 'F' ? 'female' : 'male';
  const [data, setData] = useState(() => initial ?? readStart());
  const openSheet = useSheetOpener();
  const largeText = useLargeText();

  const importFile = async () => {
    try {
      const result = await pickStrengthImport(openSheet);
      if (result?.kind === 'selected') setData(readStart());
    } catch {
      showNotice({ message: t('strengthImport.failed'), duration: NOTICE_LONG_MS });
    }
  };

  // The engine removes the row, so the screen never holds a lift it has let go of.
  const clearUnticked = (lift: FfiStrengthUntickedLift, log: boolean) => {
    strength.discardUntickedStrengthLift(lift.id);
    setData(readStart());
    if (log) {
      onLogUnticked?.({
        name: t('strength.recorder.reviewName'),
        durationMinutes: String(Math.max(1, Math.round((lift.endedAt - lift.startedAt) / 60))),
        notes: '',
      });
    }
  };

  // The built workout is a saved one: it touches no live session, so the list is read again.
  const build = async () => {
    const result = await openSheet('sheets/strength-build', { mode: 'saved', gender });
    if (result.kind === 'selected') setData(readStart());
  };

  // An edit may refresh coming plan entries, which the builder offers before it closes.
  const edit = async (id: string) => {
    const result = await openSheet('sheets/strength-build', {
      mode: 'saved',
      savedId: id,
      gender,
    });
    if (result.kind === 'selected') setData(readStart());
  };

  const restore = (id: string) => {
    strength.recoverStrengthWorkout(id);
    setData(readStart());
  };

  return (
    <ScrollView
      testID="strength-start"
      style={{ backgroundColor: palette.surfacePage }}
      contentContainerStyle={[styles.content, { paddingBottom: bottomClearance + spacing.md }]}
    >
      {plan ? (
        <Button
          testID="strength-start-plan"
          label={t('strength.recorder.startFrom', { name: plan.name })}
          onPress={() => plan.start(plan.lines)}
        />
      ) : null}
      <Button
        testID="strength-start-blank"
        label={t('strength.recorder.startEmpty')}
        onPress={() => start({ kind: 'Blank' })}
      />
      <Button
        testID="strength-start-build"
        variant="secondary"
        label={t('strength.build.title')}
        onPress={() => void build()}
      />
      {data.unticked.length > 0 ? (
        <Card variant="flat" padding="none">
          <RowGroup>
            {data.unticked.map((lift, index) => (
              <Row key={lift.id} testID={`strength-start-unticked-${index}`}>
                <View style={styles.cardText}>
                  <Text style={[styles.names, { color: palette.textPrimary }]}>
                    {t('strength.recorder.untickedLift', {
                      // true-instant: a recorded lift start
                      time: formatClockAt(new Date(lift.startedAt * 1000), i18n.language), // true-instant: lift start
                    })}
                  </Text>
                  <View style={styles.untickedActions}>
                    {onLogUnticked ? (
                      <Button
                        testID={`strength-start-unticked-log-${index}`}
                        size="sm"
                        variant="secondary"
                        label={t('strength.recorder.untickedLog')}
                        onPress={() => clearUnticked(lift, true)}
                      />
                    ) : null}
                    <Button
                      testID={`strength-start-unticked-discard-${index}`}
                      size="sm"
                      variant="ghost"
                      label={t('strength.recorder.untickedDiscard')}
                      onPress={() => clearUnticked(lift, false)}
                    />
                  </View>
                </View>
              </Row>
            ))}
          </RowGroup>
        </Card>
      ) : null}
      {refused ? (
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {t('strength.recorder.refused')}
        </Text>
      ) : null}

      <View style={styles.previousHeader}>
        <SectionTitle
          level="group"
          inset={false}
          style={largeText ? styles.previousTitleFull : styles.previousTitle}
        >
          {t('strength.recorder.previousSessions')}
        </SectionTitle>
        {onLogPast ? (
          <Button
            testID="strength-start-log-past"
            variant="ghost"
            size="sm"
            label={t('strength.recorder.logPast')}
            onPress={onLogPast}
          />
        ) : null}
        <Button
          testID="strength-start-import"
          variant="ghost"
          size="sm"
          label={t('strength.recorder.import')}
          onPress={() => void importFile()}
        />
      </View>
      {data.groups.length === 0 ? (
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {t('strength.recorder.noHistory')}
        </Text>
      ) : (
        <Card variant="flat" padding="none">
          <RowGroup>
            {data.groups.map((group, index) => (
              <GroupCard
                key={group.signature}
                group={group}
                index={index}
                gender={gender}
                onPress={() => start({ kind: 'Activity', id: group.latestActivityId })}
              />
            ))}
          </RowGroup>
        </Card>
      )}

      {data.workouts.length > 0 ? (
        <>
          <SectionTitle level="group" inset={false} style={styles.heading}>
            {t('strength.recorder.savedWorkouts')}
          </SectionTitle>
          <Card variant="flat" padding="none">
            <RowGroup>
              {data.workouts.map((workout, index) => (
                <Row
                  key={workout.id}
                  testID={`strength-start-workout-${index}`}
                  behaviour="act"
                  accessibilityLabel={t('strength.recorder.startFrom', { name: workout.name })}
                  onPress={() => start({ kind: 'Workout', id: workout.id })}
                  accessory={
                    <WorkoutShare
                      workout={workout}
                      index={index}
                      onEdit={() => void edit(workout.id)}
                    />
                  }
                >
                  <View style={styles.cardText}>
                    <Text style={[styles.names, { color: palette.textPrimary }]}>
                      {workout.name}
                    </Text>
                    <Text style={[styles.caption, { color: palette.textSecondary }]}>
                      {t('strength.recorder.workoutSummary', {
                        exercises: workout.exerciseCount,
                        sets: workout.setCount,
                      })}
                    </Text>
                  </View>
                </Row>
              ))}
            </RowGroup>
          </Card>
        </>
      ) : null}

      {data.removed.length > 0 ? (
        <>
          <SectionTitle level="group" inset={false} style={styles.heading}>
            {t('strength.recorder.removedWorkouts')}
          </SectionTitle>
          <Card variant="flat" padding="none">
            <RowGroup>
              {data.removed.map((workout, index) => (
                <Row
                  key={workout.id}
                  accessory={
                    <Button
                      testID={`strength-start-removed-restore-${index}`}
                      size="sm"
                      variant="secondary"
                      label={t('strength.recorder.restoreWorkout')}
                      onPress={() => restore(workout.id)}
                    />
                  }
                >
                  <View style={styles.cardText}>
                    <Text style={[styles.names, { color: palette.textPrimary }]}>
                      {workout.name}
                    </Text>
                    <Text style={[styles.caption, { color: palette.textSecondary }]}>
                      {t('strength.recorder.workoutSummary', {
                        exercises: workout.exerciseCount,
                        sets: workout.setCount,
                      })}
                    </Text>
                  </View>
                </Row>
              ))}
            </RowGroup>
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, gap: spacing.sm },
  heading: { marginTop: spacing.sm },
  previousHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  previousTitle: { flex: 1, marginTop: 0, marginBottom: 0 },
  // Past the dense text size the heading takes the row, so its words stay whole and the links wrap below.
  previousTitleFull: { flexBasis: '100%', marginTop: 0, marginBottom: 0 },
  cardText: { flex: 1, gap: spacing.xs },
  untickedActions: { flexDirection: 'row', gap: spacing.sm },
  names: { ...typography.bodyCompactBold },
  caption: { ...typography.caption },
});
