import React, { useState, useCallback, useEffect } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  View,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { Text } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { replaceTo, navigateTo } from '@/shared/app/navigation';
import { useBackIntercept } from '@/shared/app/useBackIntercept';
import { useDiscardGuard } from '@/shared/app/useDiscardGuard';
import { mapHostHeaderBottom, overMapHeaderOptions } from '@/shared/app/screenHeaders';
import { colors, darkColors, spacing, typography } from '@/theme';
import {
  Button,
  ButtonRow,
  InlineNotice,
  KeyboardClearance,
  ScreenScrollView,
  TextField,
  useBottomClearance,
  useKeyboardUp,
  type ButtonProps,
} from '@/shared/ui';
import { selectLabel } from '@/shared/ui/SelectButton';
import { sportMarkColour } from '@/shared/activity/sportCategories';

import {
  useRecordingStore,
  useUploadPermissionStore,
  useReviewSave,
  useActivitySummary,
  discardReviewedRecording,
  resumeStoppedRecording,
  useActivityNameGeneration,
  useReviewDraft,
  useRecordingLiveStore,
  generatedActivityName,
  ReviewMapHero,
  ActivityStatsCard,
  SaveErrorBanner,
  recordingBackAction,
  movingSecondsAtIndex,
  reviewMapHeight,
  useRecordingOwner,
} from '@/features/recording';
import { useAuthStore } from '@/shared/app/AuthStore';
import { PlanEntryRow } from '../components/PlanEntryRow';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import type { ActivityType } from '@/types';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { confirmAction } from '@/shared/ui/dialog';

function ignoreBack(): void {}

/** The map-hero header without its own back chip, so the platform's back is the only one. */
function withoutHeaderLeft<T extends { headerLeft?: unknown }>(options: T): Omit<T, 'headerLeft'> {
  const { headerLeft: _chip, ...rest } = options;
  return rest;
}

function ReviewScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    manual?: string;
    name?: string;
    durationSeconds?: string;
    distance?: string;
    avgHr?: string;
    notes?: string;
  }>();

  const isManual = params.manual === 'true';
  useEffect(() => {
    if (!isManual) return undefined;
    return () => {
      if (useRecordingStore.getState().mode === 'manual') useRecordingStore.getState().reset();
    };
  }, [isManual]);
  const activityType = useRecordingStore((s) => s.activityType);
  const recordingStatus = useRecordingStore((s) => s.status);
  const recordingMode = useRecordingStore((s) => s.mode);
  const recordingAthleteId = useRecordingStore((s) => s.athleteId);
  const signedInAthleteId = useRecordingOwner();
  const authenticated = useAuthStore((s) => s.isAuthenticated);
  const ownedReview =
    authenticated &&
    !!recordingAthleteId &&
    recordingAthleteId === signedInAthleteId &&
    (isManual
      ? recordingStatus === 'recording' && recordingMode === 'manual'
      : recordingStatus === 'stopped' && !!recordingMode && recordingMode !== 'manual');
  const streams = useRecordingStore((s) => s.streams);
  const laps = useRecordingStore((s) => s.laps);
  const startTime = useRecordingStore((s) => s.startTime);
  const stopTime = useRecordingStore((s) => s.stopTime);
  const pausedDuration = useRecordingStore((s) => s.pausedDuration);
  const pauseIntervals = useRecordingStore((s) => s.pauseIntervals);
  const pairedEventId = useRecordingStore((s) => s.pairedEventId);
  const lineId = useRecordingStore((s) => s.lineId);
  const planAnswer = useRecordingStore((s) => s.review?.planAnswer);
  const savedToLibrary = useRecordingStore((s) => s.savedToLibrary);
  // The stop handler's write failed and none has landed since, so an app kill
  // here loses the ride. Saving is the only way to keep it.
  const backupFailing = useRecordingLiveStore((s) => s.backupFailures > 0);
  const unbackedRide =
    !isManual && recordingStatus === 'stopped' && !savedToLibrary && backupFailing;

  // Time owns the review index space: every sample has a time, only fixes have a position.
  const pointCount = streams.time?.length ?? 0;
  const lastPoint = Math.max(0, pointCount - 1);
  const { initial: draft, edit: editDraft } = useReviewDraft(pointCount);
  const [notes, setNotes] = useState(draft.notes ?? params.notes ?? '');
  const [selectedType, setSelectedType] = useState<ActivityType>(
    draft.reviewedType ?? activityType ?? 'Ride'
  );
  const { name, setName } = useActivityNameGeneration({
    initialName: draft.name ?? params.name,
    startTime,
    type: selectedType,
  });

  const [trimStart, setTrimStart] = useState(draft.trimStart ?? 0);
  const [trimEnd, setTrimEnd] = useState(draft.trimEnd ?? lastPoint);
  // What the map draws. It follows the released handle, not the finger.
  const [mapTrim, setMapTrim] = useState<[number, number]>([
    draft.trimStart ?? 0,
    draft.trimEnd ?? lastPoint,
  ]);

  // A name in the draft is one the athlete typed, since the draft takes nothing else. A route's
  // name is the caller's own and is kept the same way.
  const [nameTyped, setNameTyped] = useState(draft.name !== undefined || !!params.name);
  const handleNameChange = useCallback(
    (value: string) => {
      setName(value);
      setNameTyped(true);
      editDraft({ name: value });
    },
    [setName, editDraft]
  );

  const handleNotesChange = useCallback(
    (value: string) => {
      setNotes(value);
      editDraft({ notes: value });
    },
    [editDraft]
  );

  // What leaving would keep: the review as it opened, then as a save put it in
  // the library. A GPS ride's edits wait in the store until it is saved, so
  // only a manual entry or a saved ride loses what is on screen.
  const onScreen = { name, notes, type: selectedType, trimStart, trimEnd };
  const [kept, setKept] = useState(onScreen);
  const [keptSaved, setKeptSaved] = useState(savedToLibrary);
  if (savedToLibrary !== keptSaved) {
    setKeptSaved(savedToLibrary);
    if (savedToLibrary) setKept(onScreen);
  }
  const edited =
    (isManual || savedToLibrary) &&
    (name !== kept.name ||
      notes !== kept.notes ||
      selectedType !== kept.type ||
      trimStart !== kept.trimStart ||
      trimEnd !== kept.trimEnd);

  const type = selectedType;
  const canTrim = !isManual && pointCount > 2;
  const hasGps = !isManual && (streams.latlng?.length ?? 0) >= 2;

  const handleTrimChange = useCallback((startIdx: number, endIdx: number) => {
    setTrimStart(startIdx);
    setTrimEnd(endIdx);
  }, []);

  const handleTrimCommit = useCallback(
    (startIdx: number, endIdx: number) => {
      setMapTrim([startIdx, endIdx]);
      editDraft({ trimStart: startIdx, trimEnd: endIdx });
    },
    [editDraft]
  );

  // Summary, trim delta, and trimmed-stream accessor extracted to useActivitySummary
  const { summary, getTrimmedStreams, trimStartIndex, pausedSecondsInWindow } = useActivitySummary({
    streams,
    startTime,
    stopTime,
    pausedDuration,
    pauseIntervals,
    trimStart,
    trimEnd,
    canTrim,
    isManual,
    params,
  });

  const movingSecondsAt = useCallback(
    (index: number) => movingSecondsAtIndex(streams.time ?? [], pauseIntervals, index),
    [streams.time, pauseIntervals]
  );

  const ridingWithoutScope = useUploadPermissionStore((s) => s.recordingWithoutScope);

  // Save/upload orchestration extracted to useReviewSave
  const {
    handleSave,
    isUploading,
    errorMessage,
    errorDetail,
    leaving,
    showPermissionFix,
    isOAuthLoading,
    handleUpgradeToOAuth,
    offersApiKey,
    switchToApiKey,
    keySheet,
    canRetry,
    keptRecording,
    shareKeptRecording,
    lowStorage,
  } = useReviewSave({
    isManual,
    type,
    name,
    nameTyped,
    summary,
    notes,
    startTime,
    pausedSecondsInWindow,
    laps,
    pairedEventId,
    lineId,
    planAnswer,
    getTrimmedStreams,
    trimStartIndex,
    canTrim,
  });
  // A discard empties the store on its way home, as a save does, and neither is a
  // review that lost its ride to be sent to the record screen.
  const [discarded, setDiscarded] = useState(false);
  const goingHome = leaving || discarded;
  useEffect(() => {
    const foreignSession = !!recordingAthleteId && recordingAthleteId !== signedInAthleteId;
    if (!ownedReview && (foreignSession || (!isUploading && !goingHome))) replaceTo('/record');
  }, [ownedReview, recordingAthleteId, signedInAthleteId, isUploading, goingHome]);

  // The alert is the guard against a stray tap, as the unlock swipe is for Stop.
  const handleDiscard = useCallback(() => {
    confirmAction({
      title: t('recording.discardConfirmTitle', 'Discard this recording?'),
      message: t('recording.discardConfirmMessage', 'Not saved. Discarding it cannot be undone.'),
      confirmLabel: t('recording.discard', 'Discard'),
      cancelLabel: t('common.cancel', 'Cancel'),
      destructive: true,
      onConfirm: () => {
        if (discardReviewedRecording(startTime)) setDiscarded(true);
      },
    });
  }, [t, startTime]);

  const openSheet = useSheetOpener();
  const openTypePicker = useCallback(async () => {
    const result = await openSheet('sheets/activity-type', {
      selectedType: type,
      mode: 'review',
    });
    if (result.kind !== 'selected') return;
    setSelectedType(result.value);
    editDraft({ reviewedType: result.value });
  }, [openSheet, type, editDraft]);

  const handleResume = useCallback(() => {
    resumeStoppedRecording().catch(() => {});
  }, []);

  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const bg = isDark ? darkColors.surfacePage : colors.surfacePage;
  const activityColor = sportMarkColour(type, isDark);
  const sportName = t(`activityTypes.${type}`, type);
  const isProcessing = isUploading;
  // The header back hides while a save is in flight, and Android's back control is held with it.
  useBackIntercept(
    recordingBackAction({
      status: recordingStatus,
      isLocked: false,
      isProcessing,
    }) === 'consume',
    ignoreBack
  );
  // Save and Discard return to the root, which the guard lets through as the app's own navigation.
  useDiscardGuard(ownedReview && edited && !isProcessing && !leaving);
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const keyboardUp = useKeyboardUp();
  const mapHeight = reviewMapHeight({ windowHeight, hasGps, keyboardUp });
  const bottomClearance = useBottomClearance();

  if (!ownedReview) return null;

  const actions: ButtonProps[] = [
    {
      testID: 'review-save-button',
      label: t('common.save', 'Save'),
      onPress: handleSave,
      disabled: isProcessing,
      loading: isUploading,
    },
    ...(isManual
      ? []
      : [
          {
            testID: 'review-resume-button',
            label: t('recording.controls.resume'),
            variant: 'secondary' as const,
            onPress: handleResume,
            disabled: isProcessing,
          },
        ]),
    {
      testID: 'review-discard-button',
      label: t('recording.discard', 'Discard'),
      variant: 'destructiveText',
      opensConfirm: true,
      onPress: handleDiscard,
      disabled: isProcessing,
    },
  ];

  return (
    <KeyboardAvoidingView
      testID="review-screen"
      style={[styles.container, { backgroundColor: bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* A GPS recording opens on a map hero that runs under the status bar, so
          its header is the transparent one the detail heroes take, with the
          platform's back over the map and no chip of its own beside it. Either way the header back is
          the one back, and it goes with the swipe while an upload is in flight. */}
      <Stack.Screen
        options={{
          ...(hasGps && {
            ...withoutHeaderLeft(overMapHeaderOptions({ isDark })),
            ...(isProcessing && { headerLeft: () => null }),
            headerLargeTitle: false,
          }),
          headerShown: true,
          headerBackVisible: !isProcessing,
          gestureEnabled: !isProcessing,
        }}
      />
      {/* Map hero (top portion) */}
      {hasGps ? (
        <ReviewMapHero
          coordinates={streams.latlng}
          mapHeight={mapHeight}
          topInset={insets.top}
          headerBottom={mapHostHeaderBottom(Platform.OS, {
            height: windowHeight,
            width: windowWidth,
            topInset: insets.top,
            bottomInset: insets.bottom,
          })}
          canTrim={canTrim}
          trimInDraft={draft.trimStart !== undefined}
          trimStart={trimStart}
          trimEnd={trimEnd}
          mapTrimStart={mapTrim[0]}
          mapTrimEnd={mapTrim[1]}
          movingSecondsAt={movingSecondsAt}
          totalPoints={pointCount}
          onTrimChange={handleTrimChange}
          onTrimCommit={handleTrimCommit}
        />
      ) : null}

      <KeyboardClearance>
        {/* The form scrolls; the actions below it stay in view. */}
        <ScreenScrollView contentContainerStyle={styles.scrollContent}>
          {/* Activity Name */}
          <TextField
            testID="review-activity-name"
            label={t('recording.activityName')}
            value={name}
            onChangeText={handleNameChange}
            placeholder={generatedActivityName(t, type, startTime)}
            editable={!isProcessing}
          />

          {/* Compact stat row */}
          <ActivityStatsCard summary={summary} activityType={type} />

          {/* Activity Type (tappable) */}
          <Button
            testID="review-activity-type"
            variant="secondary"
            size="sm"
            opensMenu
            icon={{ sport: type, ink: activityColor }}
            label={sportName}
            accessibilityLabel={selectLabel(t('recording.changeType'), sportName)}
            disabled={isProcessing}
            onPress={openTypePicker}
            style={styles.typeButton}
          />

          {/* The entry this recording answers. It never holds Save. */}
          <PlanEntryRow
            pairedEventId={pairedEventId}
            lineId={lineId}
            chosen={planAnswer}
            onChoose={(answer) => editDraft({ planAnswer: answer })}
            disabled={isProcessing}
            style={styles.typeButton}
          />

          {/* Notes */}
          <TextField
            testID="review-notes"
            label={t('recording.notes')}
            style={styles.notesField}
            value={notes}
            onChangeText={handleNotesChange}
            placeholder={t('recording.notesPlaceholder', 'How did it feel?')}
            multiline
            numberOfLines={3}
            editable={!isProcessing}
          />

          {/* The scope the athlete recorded past: say where the ride is going. */}
          {ridingWithoutScope ? (
            <Text
              testID="review-stays-on-device"
              style={[styles.localOnly, { color: textSecondary }]}
            >
              {t('recording.savedLocallyNoScope')}
            </Text>
          ) : null}

          {unbackedRide ? (
            <InlineNotice
              testID="review-no-backup"
              tone="warning"
              icon="content-save-alert-outline"
              title={t('recording.reviewNoBackup')}
              style={styles.noBackupBanner}
            />
          ) : null}

          {/* Error banner */}
          <SaveErrorBanner
            errorMessage={errorMessage}
            detail={errorDetail}
            showPermissionFix={showPermissionFix}
            isOAuthLoading={isOAuthLoading}
            onUpgradePermissions={handleUpgradeToOAuth}
            onUseApiKey={offersApiKey ? switchToApiKey : undefined}
            onRetry={canRetry ? handleSave : undefined}
            isRetrying={isUploading}
            onOpenRecording={
              keptRecording ? () => replaceTo(`/recordings/${keptRecording.id}`) : undefined
            }
            onShareFit={keptRecording?.kind === 'fit' ? shareKeptRecording : undefined}
            onFreeSpace={lowStorage ? () => navigateTo('/cache-settings') : undefined}
          />
        </ScreenScrollView>

        <View
          testID="review-actions"
          style={[styles.actionFooter, { paddingBottom: bottomClearance }]}
        >
          <ButtonRow testID="review-action-buttons" actions={actions} />
        </View>
      </KeyboardClearance>
      {keySheet}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  // Bottom content
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  localOnly: {
    ...typography.caption,
    textAlign: 'center',
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  // Activity type: sized to its label, not stretched across the column
  typeButton: {
    alignSelf: 'flex-start',
    marginTop: spacing.md,
  },
  // Notes
  notesField: {
    marginTop: spacing.md,
  },
  // Banners
  noBackupBanner: {
    marginTop: spacing.sm,
  },
  // Actions, pinned under the scroll view
  actionFooter: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
});

export const ReviewScreen = withScreenBoundary(ReviewScreenContent, 'RecordingReview');
