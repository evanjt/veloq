import { useRecordingOwner } from '@/features/recording/lib/recordingOwner';
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { strength, type FfiFocusState } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { returnToLiveSession } from '@/shared/app/navigation';
import { useScreenPathname } from '@/shared/app/screenUnderSheet';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  recording,
  typography,
  themePalette,
  sizes,
} from '@/theme';
import { SportIcon } from '@/shared/activity/SportIcon';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useClock, useTimer } from '@/features/recording/hooks/useTimer';
import { restClock } from '@/features/recording/lib/strengthRest';
import { formatDuration } from '@/shared/format/format';
import { useEngineOpenCount } from '@/shared/native/useEngineReady';
import { FloatingPill } from '@/shared/ui/FloatingPill';
import { sessionReturnRoute } from '@/features/recording/lib/sessionReturnRoute';
import { onStrengthWatchOutcome } from '@/features/recording/lib/strengthWatch';
import type { RecordingStatus } from '../types';

/**
 * Global pill shown while a session is under way and the user has navigated
 * elsewhere in the app. Tapping returns to the live screen, or to review for a
 * stopped ride that is not saved yet. A ride in the store comes before a live
 * strength workout.
 * Rendered once in the root layout.
 */
export function RecordingReturnPill() {
  const status = useRecordingStore((s) => s.status);
  const owner = useRecordingStore((s) => s.athleteId);
  const mode = useRecordingStore((s) => s.mode);
  const savedToLibrary = useRecordingStore((s) => s.savedToLibrary);
  const authenticated = useAuthStore((s) => s.isAuthenticated);
  const athleteId = useRecordingOwner();
  // A sheet over the recording screen leaves the ride on display.
  const pathname = useScreenPathname();

  const onRecordingScreens =
    pathname.startsWith('/recording') || pathname === '/record' || pathname.startsWith('/record/');
  if (!authenticated || onRecordingScreens) return null;

  const rideUnderWay =
    !!owner && owner === athleteId && mode !== 'manual' && !savedToLibrary && status !== 'idle';
  return rideUnderWay ? (
    <RecordingReturnPillInner status={status} />
  ) : (
    <StrengthReturnPill pathname={pathname} />
  );
}

/**
 * The live strength workout's pill: its clock, or the rest running. The phone edits the workout
 * only on its own screens, so the engine's focus read is taken again on each move to another
 * screen, and again on each change the watch makes while the pill shows.
 */
function StrengthReturnPill({ pathname }: { pathname: string }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const opened = useEngineOpenCount();
  const [focus, setFocus] = useState<FfiFocusState | null>(null);
  useEffect(() => {
    const read = setTimeout(() => setFocus(strength.getLiveFocusState()), 0);
    return () => clearTimeout(read);
  }, [pathname, opened]);
  useEffect(() => onStrengthWatchOutcome(() => setFocus(strength.getLiveFocusState())), []);
  const nowMs = useClock(!!focus && focus.endedAt == null);
  if (!focus) return null;

  // A stopped workout stands at its end, and its rest no longer runs.
  const stopped = focus.endedAt != null;
  const since = (epochSecs: number) =>
    Math.max(0, Math.floor((focus.endedAt ?? nowMs / 1000) - epochSecs));
  const accent = recording[isDark ? 'dark' : 'light'];
  const route = sessionReturnRoute({ status: 'idle', activityType: null, strengthLive: true });

  return (
    <FloatingPill
      testID="recording-return-pill"
      onPress={() => route && returnToLiveSession(route)}
      accessibilityLabel={t('recording.returnToRecording', 'Return to recording')}
      lead={
        <>
          <View
            testID="recording-return-pill-dot"
            style={[styles.dot, { backgroundColor: accent }]}
          />
          <SportIcon type="WeightTraining" size={iconSize.sm} color={accent} />
          <Text
            testID="recording-return-pill-elapsed"
            style={[styles.elapsed, { color: palette.textPrimary }]}
          >
            {formatDuration(focus.startedAt == null ? 0 : since(focus.startedAt))}
          </Text>
        </>
      }
      title={
        stopped || focus.restStartedAt == null
          ? t('activityTypes.WeightTraining')
          : t('strength.recorder.resting', { time: restClock(since(focus.restStartedAt)) })
      }
      titleColor={accent}
    />
  );
}

function RecordingReturnPillInner({ status }: { status: RecordingStatus }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const activityType = useRecordingStore((s) => s.activityType);
  const { formattedElapsed } = useTimer();
  const paused = status === 'paused';
  const stopped = status === 'stopped';
  const route = sessionReturnRoute({ status, activityType });

  // A live ride reads the record role, a paused one the warning mark, and a stopped one the
  // action colour, since what is left is the tap through to review.
  const accent = paused
    ? palette.warningText
    : stopped
      ? themePalette(isDark).actionPrimary
      : recording[isDark ? 'dark' : 'light'];

  return (
    <FloatingPill
      testID="recording-return-pill"
      onPress={() => route && returnToLiveSession(route)}
      accessibilityLabel={t('recording.returnToRecording', 'Return to recording')}
      lead={
        <>
          <View
            testID="recording-return-pill-dot"
            style={[styles.dot, { backgroundColor: accent }]}
          />
          {activityType ? (
            <SportIcon type={activityType} size={iconSize.sm} color={accent} />
          ) : null}
          <Text
            testID="recording-return-pill-elapsed"
            style={[styles.elapsed, { color: palette.textPrimary }]}
          >
            {formattedElapsed}
          </Text>
        </>
      }
      title={
        stopped
          ? t('recording.reviewActivity', 'Review activity')
          : paused
            ? t('recording.status.paused', 'Paused')
            : t('recording.status.recording', 'Recording')
      }
      titleColor={accent}
    />
  );
}

const styles = StyleSheet.create({
  // The record dot, a step larger than a chart's legend dot so it reads as the live mark.
  dot: {
    width: sizes.dotLg,
    height: sizes.dotLg,
    borderRadius: layout.borderRadiusFull,
  },
  elapsed: {
    ...typography.pillValue,
  },
});
