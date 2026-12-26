import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { strength, type FfiLiveStrengthSession } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { returnTo } from '@/shared/app/navigation';
import { useBackIntercept } from '@/shared/app/useBackIntercept';
import { engineErrorKey } from '@/shared/native/engineError';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { queryKeys } from '@/shared/query/queryKeys';
import { formatClockAt } from '@/shared/format/format';
import { Button } from '@/shared/ui/Button';
import * as haptics from '@/shared/ui/haptics';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { ScreenScrollView } from '@/shared/ui/ScreenScrollView';
import { TextField } from '@/shared/ui/TextField';
import { finishStrengthSession, savedNoticeKey } from '@/features/recording/lib/strengthFinish';
import { manualPrefill } from '@/features/recording/lib/strengthFinishAsk';
import { liftPlanAnswer, readLiftPlanAnswer } from '@/features/recording/lib/liftPlanAnswer';
import type { PlanAnswer } from '@/features/recording/lib/planAnswer';
import { discardStrengthSession } from '@/features/recording/lib/strengthSurfaces';
import { colors, darkColors, spacing, typography } from '@/theme';
import type { ActivityType } from '@/types';

import { ManualEntry } from './ManualEntry';
import { PlanEntryRow } from './PlanEntryRow';
import { StrengthReviewSummary } from './StrengthReviewSummary';
import { styles } from '../RecordingScreen.styles';

/**
 * The review of a stopped session: its summary, name and plan entry. Saving finishes the session
 * through the engine, which writes the FIT of the sets done, assigns it to the entry it answers
 * and queues it for upload. A session with no set done has no file to write, so it falls back to
 * the manual form, prefilled with its length.
 *
 * Leaving the review without saving returns to the workout through `onBack`, with every set kept.
 */
export function StrengthReview({
  session,
  finishedAt,
  activityType,
  lineId,
  onBack,
  onStartAnother,
}: {
  session: FfiLiveStrengthSession;
  /** When the workout was stopped, in epoch seconds. */
  finishedAt: number;
  activityType: ActivityType;
  lineId?: string | undefined;
  onBack: () => void;
  /** Goes to the start screen, where a start saves this lift through the engine. */
  onStartAnother: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const themeColors = isDark ? darkColors : colors;
  const [name, setName] = useState(() => t('strength.recorder.reviewName'));
  const [nameTyped, setNameTyped] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [noSets, setNoSets] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backRefused, setBackRefused] = useState(false);
  // The lift this review opened on. Back resumes the live lift, so it is refused once another runs.
  const reviewedId = useRef(session.id).current;
  const reviewedFrom = formatClockAt(
    new Date((session.startedAt ?? finishedAt) * 1000), // true-instant: a recorded lift start
    i18n.language
  );
  const goBack = useCallback(() => {
    if (session.id !== reviewedId) {
      setBackRefused(true);
      return;
    }
    onBack();
  }, [session.id, reviewedId, onBack]);
  // The engine keeps the choice on the session, so a relaunch or a lift that saves itself keeps it.
  const [planChoice, setPlanChoice] = useState<PlanAnswer | undefined>(() =>
    readLiftPlanAnswer(session.planAnswer)
  );
  // The engine keeps the line with the session, so a relaunch or a return from the pill keeps it
  // when the route no longer carries it.
  const sessionLineId = session.lineId ?? lineId;
  // Back holds the review until it saves, and returns to the workout instead of leaving. The
  // manual form that a session with no sets falls back to keeps its own discard guard. The save's
  // own return to the root is not a back, so it goes through.
  useBackIntercept(!saved && !noSets, goBack);
  // While the review is open the engine leaves the lift to the athlete, or to a new start.
  useEffect(() => {
    strength.setLiftReviewOpen(session.id);
    return () => strength.setLiftReviewOpen(null);
  }, [session.id]);

  const handleSave = useCallback(async () => {
    if (!recordingOwnerId() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const outcome = await finishStrengthSession({ name, nameTyped, sessionId: session.id });
      // The lift under review is saved already and another one runs, which the recorder shows.
      if (outcome.kind === 'settled') {
        setSaving(false);
        return;
      }
      if (outcome.kind === 'noSets') {
        discardStrengthSession();
        setNoSets(true);
        setSaving(false);
        return;
      }
      setSaved(true);
      haptics.success();
      const noticeKey = savedNoticeKey(outcome);
      if (noticeKey === null) {
        queryClient.invalidateQueries({ queryKey: queryKeys.activities.infinite.all });
        requestSyncRefresh();
      } else {
        showNotice({ message: t(noticeKey), duration: NOTICE_LONG_MS });
      }
      returnTo('/');
    } catch (err) {
      setError(t(engineErrorKey(err, 'recording.saveError')));
      setSaving(false);
    }
  }, [name, nameTyped, saving, session.id, queryClient, t]);

  const prefill = useMemo(
    () => manualPrefill(session, finishedAt, name),
    [session, finishedAt, name]
  );

  if (noSets) {
    return (
      <ManualEntry
        activityType={activityType}
        pairedEventId={session.pairedEventId ?? undefined}
        lineId={sessionLineId}
        prefill={prefill}
        unsaved
      />
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: themeColors.surfacePage }]}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[styles.manualForm, { paddingBottom: spacing.md }]}
      >
        <StrengthReviewSummary session={session} finishedAt={finishedAt} />
        <TextField
          testID="strength-review-name"
          label={t('recording.activityName', 'Activity name')}
          style={styles.field}
          value={name}
          onChangeText={(value) => {
            setName(value);
            setNameTyped(true);
            // A lift saved by a start or by its own time takes the name typed so far.
            strength.keepLiftDraftName(session.id, value);
          }}
          error={error}
        />
        {/* The entry this lift answers. It never holds Save. */}
        <PlanEntryRow
          pairedEventId={session.pairedEventId ?? null}
          lineId={sessionLineId}
          chosen={planChoice}
          onChoose={(answer) => {
            setPlanChoice(answer);
            strength.keepLiftPlanAnswer(session.id, liftPlanAnswer(answer));
          }}
          disabled={saving}
          style={styles.field}
        />
        <View style={styles.buttonContainer}>
          <Button
            testID="strength-review-save"
            label={t('strength.recorder.saveWorkout')}
            onPress={() => void handleSave()}
            disabled={saving}
          />
          <Button
            testID="strength-review-start-another"
            label={t('strength.recorder.startAnother')}
            variant="secondary"
            onPress={onStartAnother}
            disabled={saving}
          />
          <Button
            testID="strength-review-back"
            label={t('strength.recorder.backToWorkoutFrom', { time: reviewedFrom })}
            variant="secondary"
            onPress={goBack}
            disabled={saving}
          />
          {backRefused ? (
            <Text
              testID="strength-review-back-refused"
              style={[typography.caption, { color: themeColors.textSecondary }]}
            >
              {t('strength.recorder.backRefused')}
            </Text>
          ) : null}
        </View>
      </ScreenScrollView>
    </View>
  );
}
