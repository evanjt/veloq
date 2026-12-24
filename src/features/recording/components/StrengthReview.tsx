import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { FfiLiveStrengthSession } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { returnTo } from '@/shared/app/navigation';
import { useBackIntercept } from '@/shared/app/useBackIntercept';
import { engineErrorKey } from '@/shared/native/engineError';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { queryKeys } from '@/shared/query/queryKeys';
import { Button } from '@/shared/ui/Button';
import * as haptics from '@/shared/ui/haptics';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { ScreenScrollView } from '@/shared/ui/ScreenScrollView';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { TextField } from '@/shared/ui/TextField';
import { finishStrengthSession, savedNoticeKey } from '@/features/recording/lib/strengthFinish';
import { manualPrefill } from '@/features/recording/lib/strengthFinishAsk';
import { discardStrengthSession } from '@/features/recording/lib/strengthSurfaces';
import { colors, darkColors, spacing } from '@/theme';
import type { ActivityType } from '@/types';

import { ManualEntry } from './ManualEntry';
import { RpeSlider } from './RpeSlider';
import { StrengthReviewSummary } from './StrengthReviewSummary';
import { styles } from '../RecordingScreen.styles';

/**
 * The review of a stopped session: its summary, name and effort. Saving finishes the session through the
 * engine, which writes the FIT of the sets done and queues it for upload. A session with no set
 * done has no file to write, so it falls back to the manual form, prefilled with its length.
 *
 * Leaving the review without saving returns to the workout through `onBack`, with every set kept.
 */
export function StrengthReview({
  session,
  finishedAt,
  activityType,
  lineId,
  onBack,
}: {
  session: FfiLiveStrengthSession;
  /** When the workout was stopped, in epoch seconds. */
  finishedAt: number;
  activityType: ActivityType;
  lineId?: string | undefined;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const themeColors = isDark ? darkColors : colors;
  const [name, setName] = useState(() => t('strength.recorder.reviewName'));
  const [nameTyped, setNameTyped] = useState(false);
  const [rpe, setRpe] = useState<number | null>(null);
  const [saveAsWorkout, setSaveAsWorkout] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [noSets, setNoSets] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The engine keeps the line with the session, so a relaunch or a return from the pill keeps it
  // when the route no longer carries it.
  const sessionLineId = session.lineId ?? lineId;
  // Back holds the review until it saves, and returns to the workout instead of leaving. The
  // manual form that a session with no sets falls back to keeps its own discard guard. The save's
  // own return to the root is not a back, so it goes through.
  useBackIntercept(!saved && !noSets, () => onBack());

  const handleSave = useCallback(async () => {
    const ownerId = recordingOwnerId();
    if (!ownerId || saving) return;
    setSaving(true);
    setError(null);
    try {
      const outcome = await finishStrengthSession({
        name,
        nameTyped,
        rpe,
        ownerId,
        saveAsWorkout,
        lineId: sessionLineId,
      });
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
  }, [name, nameTyped, rpe, saveAsWorkout, saving, sessionLineId, queryClient, t]);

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
        rpe={rpe}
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
        <RpeSlider
          value={rpe ?? 5}
          onValueChange={setRpe}
          textSecondary={themeColors.textSecondary}
        />
        <TextField
          testID="strength-review-name"
          label={t('recording.activityName', 'Activity name')}
          style={styles.field}
          value={name}
          onChangeText={(value) => {
            setName(value);
            setNameTyped(true);
          }}
          error={error}
        />
        <SwitchRow
          testID="strength-review-save-as-workout"
          title={t('strength.recorder.saveAsWorkout')}
          description={t('strength.recorder.saveAsWorkoutHint')}
          value={saveAsWorkout}
          onValueChange={setSaveAsWorkout}
          disabled={saving}
          inset="none"
        />
        <View style={styles.buttonContainer}>
          <Button
            testID="strength-review-save"
            label={t('strength.recorder.saveWorkout')}
            onPress={() => void handleSave()}
            disabled={saving}
          />
          <Button
            testID="strength-review-back"
            label={t('strength.recorder.backToWorkout')}
            variant="secondary"
            onPress={onBack}
            disabled={saving}
          />
        </View>
      </ScreenScrollView>
    </View>
  );
}
