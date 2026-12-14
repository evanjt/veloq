import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import { useState, useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { saveReviewedRecording } from '@/features/recording/lib/saveReviewedRecording';
import { writeRecordingFit } from '@/features/recording/lib/recordingFit';
import { queryKeys } from '@/shared/query/queryKeys';
import { debug } from '@/shared/debug/debug';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { isDeviceLowOnSpace } from '@/shared/storage/freeSpace';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { returnTo, navigateTo } from '@/shared/app/navigation';
import { clearRecordingBackup } from '@/features/recording/lib/storage/recordingBackup';
import {
  attachEngineActivity,
  holdsRecordingStartingIn,
  saveRecording,
} from '@/features/recording/lib/storage/recordingLibrary';
import { writeProvisionalActivity } from '@/features/recording/lib/storage/provisionalActivity';
import { uploadRecordingNow } from '@/features/recording/lib/upload/intervalsUploads';
import { informShareFailed } from '@/shared/ui/shareFailure';
import { chooseAction } from '@/shared/ui/dialog';
import { shareRecordingFit } from '@/features/recording/lib/shareRecordingFit';
import type { ShareAnchor } from '@/features/settings/light';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { isOAuthConfigured } from '@/features/auth';
import { usePermissionUpgrade } from '@/features/recording/hooks/usePermissionUpgrade';
import { useSwitchToApiKey } from '@/features/recording/hooks/useSwitchToApiKey';
import * as haptics from '@/shared/ui/haptics';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import type { RecordingLibraryEntry, RecordingStreams, RecordingLap } from '../types';
import type { ActivityType } from '@/types';

const log = debug.create('Upload');

interface UseReviewSaveArgs {
  isManual: boolean;
  type: ActivityType;
  name: string;
  summary: {
    duration: number;
    distance: number;
    avgHeartrate: number | null;
    elevationGain: number;
  };
  notes: string;
  /** The effort from 1 to 10, or null when the athlete never moved the slider. */
  rpe?: number | null;
  startTime: number | null;
  /** Paused seconds inside the window being saved, not the whole session. */
  pausedSecondsInWindow: number;
  laps: RecordingLap[];
  pairedEventId: number | null;
  getTrimmedStreams: () => RecordingStreams;
  /** Store index of the first sample `getTrimmedStreams` returns. */
  trimStartIndex: number;
  canTrim: boolean;
}

interface UseReviewSave {
  handleSave: () => Promise<void>;
  isUploading: boolean;
  errorMessage: string | null;
  setErrorMessage: (message: string | null) => void;
  /** The server's own words behind a refusal, shown beneath the message as its provenance. */
  errorDetail: string | null;
  /** The save is settled and the review is on its way home, so nothing on it should redirect. */
  leaving: boolean;
  showPermissionFix: boolean;
  setShowPermissionFix: (show: boolean) => void;
  isOAuthLoading: boolean;
  handleUpgradeToOAuth: () => Promise<void>;
  /** True when the sign-in service could not be reached, so the API key route is offered. */
  offersApiKey: boolean;
  /** Signs out keeping the library and opens the API key form on the login screen. */
  switchToApiKey: () => Promise<void>;
  /**
   * True when the last failure left the recording safely in the library but
   * not uploaded - re-running `handleSave` retries the upload without
   * creating a duplicate entry.
   */
  canRetry: boolean;
  /**
   * The library entry intervals.icu refused. Sending the same bytes again
   * cannot change the answer, so the ride is offered to open or share instead.
   */
  keptRecording: RecordingLibraryEntry | null;
  /** Opens the share sheet on the refused ride's FIT file. */
  shareKeptRecording: (anchor?: ShareAnchor) => Promise<void>;
  /**
   * True when the last save did not land and the device is short of space, so
   * the error offers a way to free some beside Retry.
   */
  lowStorage: boolean;
}

/**
 * Orchestrates saving a recorded or manual activity - local-save-first.
 *
 * Manual: creates the activity upstream directly.
 * GPS: generates a FIT file, persists it to the recordings library FIRST
 * (the durable copy - a crash or failed upload can no longer lose data),
 * then uploads from there when auto-upload is on.
 *
 * Upload outcomes only change the library entry's status:
 *   - permissionBlocked → OAuth upgrade offered; entry waits in the library
 *   - rejected          → kept in the library, offered to open or share; no retry
 *   - missing           → the FIT is gone, so nothing can retry it
 *   - network/retriable → "saved, will upload later"; background processor retries
 */
export function useReviewSave({
  isManual,
  type,
  name,
  summary,
  notes,
  rpe = null,
  startTime,
  pausedSecondsInWindow,
  laps,
  pairedEventId,
  getTrimmedStreams,
  trimStartIndex,
  canTrim,
}: UseReviewSaveArgs): UseReviewSave {
  const { t } = useTranslation();
  const [isUploading, setIsUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [showPermissionFix, setShowPermissionFix] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [keptRecording, setKeptRecording] = useState<RecordingLibraryEntry | null>(null);
  const [lowStorage, setLowStorage] = useState(false);
  const { upgradePermissions, isUpgrading: isOAuthLoading, offersApiKey } = usePermissionUpgrade();
  const queryClient = useQueryClient();
  const { switchToApiKey, error: switchError } = useSwitchToApiKey();
  // The library entry created on the first save attempt; retries reuse it so a
  // failed upload never produces a duplicate recording.
  const savedEntryRef = useRef<RecordingLibraryEntry | null>(null);
  const mountedRef = useRef(true);

  // A ride the library holds is settled once its review is left, whatever its
  // upload did: the library retries it from there, and a stopped store would
  // keep routing back to a review with nothing left to save.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const session = useRecordingStore.getState();
      if (session.status === 'stopped' && session.savedToLibrary) session.reset();
    };
  }, []);

  // The review leaves at once, so a statement of where the ride went is handed to the app
  // notice, which outlives the screen, is announced, and offers the way to My Recordings.
  const finishAndGoHome = useCallback(
    (message: string | null, stillCurrent: () => boolean) => {
      if (!stillCurrent()) return;
      setLeaving(true);
      if (message) {
        setIsUploading(false);
        showNotice({
          message,
          action: { label: t('recording.library.title'), onPress: () => navigateTo('/recordings') },
          duration: NOTICE_LONG_MS,
        });
      }
      useRecordingStore.getState().reset();
      returnTo('/');
    },
    [t]
  );

  const handleSave = useCallback(
    () =>
      saveReviewedRecording(
        {
          isManual,
          type,
          name,
          summary,
          notes,
          rpe,
          startTime,
          pausedSecondsInWindow,
          laps,
          pairedEventId,
          getTrimmedStreams,
          trimStartIndex,
          canTrim,
        },
        {
          t,
          readSession: () => useRecordingStore.getState(),
          isAuthenticated: () => useAuthStore.getState().isAuthenticated,
          ownerId: recordingOwnerId,
          isMounted: () => mountedRef.current,
          savedEntry: savedEntryRef,
          uploadPolicy: () => {
            const autoUpload = useRecordingPreferences.getState().autoUploadEnabled;
            // The athlete took this ride past the missing-scope warning, so the upload
            // it would be queued for cannot succeed. It stays on the device, whatever
            // auto-upload says, and the flag belongs to this ride alone: the store's
            // reset when the ride is settled clears it.
            const withoutScope = useUploadPermissionStore.getState().recordingWithoutScope;
            // A source with nowhere to send a ride keeps it on the device, whatever
            // auto-upload says.
            const { authMethod, isDemoMode, athleteId } = useAuthStore.getState();
            const source = sourceFor({ authMethod, isDemoMode, athleteId });
            const staysOnDevice = source?.can.uploads === false;
            return {
              uploadable: autoUpload && !withoutScope && !staysOnDevice,
              staysOnDevice,
              withoutScope,
              sourceId: source?.id ?? null,
            };
          },
          autoUploadAsked: () => useRecordingPreferences.getState().autoUploadAsked,
          // Required: back and a scrim tap do nothing, so the answer is always recorded.
          askAutoUpload: () =>
            new Promise<boolean>((resolve) => {
              chooseAction({
                title: t(
                  'recording.autoUploadQuestionTitle',
                  'Upload recordings to intervals.icu?'
                ),
                message: t(
                  'recording.autoUploadQuestionMessage',
                  'On: each ride uploads to intervals.icu as you save it. Off: rides stay on this phone until you upload them, and they are backed up only while Automatic backup is on in Backup & restore. You can change this later in Settings.'
                ),
                actions: [
                  {
                    label: t('recording.autoUploadQuestionKeep', 'Keep on this device'),
                    onPress: () => resolve(false),
                  },
                  {
                    label: t('recording.autoUploadQuestionUpload', 'Upload'),
                    onPress: () => resolve(true),
                  },
                ],
                required: true,
              });
            }),
          setAutoUpload: (enabled) => useRecordingPreferences.getState().setAutoUpload(enabled),
          markSavedToLibrary: (owner, start) =>
            useRecordingStore.getState().markSavedToLibrary(owner, start),
          resetSession: () => useRecordingStore.getState().reset(),
          clearBackup: (owner, start) =>
            clearRecordingBackup(owner, { athleteId: owner, startTime: start }),
          libraryHolds: holdsRecordingStartingIn,
          writeFit: writeRecordingFit,
          saveRecording,
          writeProvisionalActivity,
          attachEngineActivity,
          uploadNow: uploadRecordingNow,
          isDeviceLowOnSpace,
          isOAuthConfigured,
          haptic: haptics.success,
          invalidateActivities: () => {
            queryClient.invalidateQueries({ queryKey: queryKeys.activities.infinite.all });
          },
          requestSyncRefresh,
          finish: finishAndGoHome,
          begin: () => {
            setIsUploading(true);
            setErrorMessage(null);
            setErrorDetail(null);
            setKeptRecording(null);
            setCanRetry(false);
            setLowStorage(false);
          },
          setUploading: setIsUploading,
          setError: setErrorMessage,
          setErrorDetail,
          setKept: setKeptRecording,
          setCanRetry,
          setLowStorage,
          setShowPermissionFix,
        }
      ),
    [
      isManual,
      type,
      name,
      summary,
      notes,
      rpe,
      startTime,
      pausedSecondsInWindow,
      laps,
      pairedEventId,
      t,
      getTrimmedStreams,
      trimStartIndex,
      canTrim,
      queryClient,
      finishAndGoHome,
    ]
  );

  // A grant that failed says why in place of the permission explanation, and
  // the fix stays on screen so the athlete can try again. A cancelled grant
  // reports no error and leaves the explanation as it was.
  const handleUpgradeToOAuth = useCallback(async () => {
    const { granted, error } = await upgradePermissions();
    if (error) setErrorMessage(error);
    if (granted) {
      log.log('Upgraded to OAuth, retrying upload...');
      setShowPermissionFix(false);
      handleSave();
    }
  }, [upgradePermissions, handleSave]);

  const shareKeptRecording = useCallback(
    async (anchor?: ShareAnchor) => {
      if (!keptRecording) return;
      try {
        await shareRecordingFit(keptRecording, anchor);
      } catch (error) {
        informShareFailed(error, t);
      }
    },
    [keptRecording, t]
  );

  return {
    handleSave,
    isUploading,
    errorMessage: errorMessage ?? switchError,
    setErrorMessage,
    errorDetail,
    leaving,
    showPermissionFix,
    setShowPermissionFix,
    isOAuthLoading,
    handleUpgradeToOAuth,
    offersApiKey,
    switchToApiKey,
    canRetry,
    keptRecording,
    shareKeptRecording,
    lowStorage,
  };
}
