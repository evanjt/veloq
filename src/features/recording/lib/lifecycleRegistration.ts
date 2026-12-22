import { lifecycle } from '@/shared/app/lifecycleSteps';
import { useAuthStore } from '@/shared/app/AuthStore';

import { holdRecordingOnSignOut } from './holdRecordingOnSignOut';
import { recordingOwnerId } from './recordingOwner';
import { settleOwnerlessAdoptions } from './storage/recordingBackup';
import { holdRecordingsOfOtherAthletes } from './storage/recordingLibrary';
import { useUploadPermissionStore } from '../stores/UploadPermissionStore';

/** The recording feature's part of sign-out, sign-in and the library wipe. */
export function registerRecordingLifecycle(): void {
  const { session, wipe } = lifecycle;
  // Runs before the session is cleared, so the owner is still the signed-in library's.
  session.holdOutgoing.register('recording-outgoing-queue', () =>
    holdRecordingOnSignOut(recordingOwnerId())
  );
  session.holdIncoming.register('recording-incoming-queue', (athleteId) =>
    holdRecordingsOfOtherAthletes(athleteId)
  );
  session.resetUploadPermission.register('recording-upload-permission', () =>
    useUploadPermissionStore.getState().reset()
  );
  // Before the wipe names nothing, so the library the athlete signs in to next
  // cannot be read as the one an older build's ownerless data was left beside.
  wipe.beforeEngine.register('recording-ownerless-adoptions', () => settleOwnerlessAdoptions());
  wipe.afterwards.register(
    'recording-upload-permission',
    () => {
      useUploadPermissionStore.getState().reset();
      // The launch's Clear & Sync wipes for an athlete already signed in, and
      // no sign-in follows to answer the scope, so the store is loaded with no
      // answer and the screens ask for it rather than wait for ever.
      if (useAuthStore.getState().authMethod) useUploadPermissionStore.setState({ isLoaded: true });
    },
    70
  );
}
