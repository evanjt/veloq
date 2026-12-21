import { recordingActions } from '@/features/recording/lib/recordingActions';
import type { RecordingLibraryEntry, RecordingUploadStatus } from '@/types';

const ENTRY: RecordingLibraryEntry = {
  id: 'rec-1',
  kind: 'fit',
  fitPath: 'file:///recordings/rec-1.fit',
  activityType: 'Ride',
  name: 'Morning Ride',
  startTime: 0,
  durationSeconds: 60,
  distanceMeters: 100,
  createdAt: 0,
  uploadStatus: 'pending',
  retryCount: 0,
};

// A Record over the union rather than a list, so adding a status fails to
// compile here instead of quietly going untested.
const ALL_STATUSES: Record<RecordingUploadStatus, true> = {
  localOnly: true,
  pending: true,
  uploading: true,
  uploaded: true,
  failed: true,
  permissionBlocked: true,
};

const KEEPS_ITS_FIT = Object.keys(ALL_STATUSES) as RecordingUploadStatus[];

describe('recordingActions', () => {
  it('offers the share action for every status that still has its FIT', () => {
    for (const uploadStatus of KEEPS_ITS_FIT) {
      expect(recordingActions({ ...ENTRY, uploadStatus }, null).canShare).toBe(true);
    }
  });

  it('does not offer a second upload while one is in flight', () => {
    expect(recordingActions(ENTRY, 'rec-1').canUpload).toBe(false);
    expect(recordingActions(ENTRY, null).canUpload).toBe(true);
  });

  it('offers no upload under a source that cannot upload, and still shares the FIT', () => {
    for (const uploadStatus of KEEPS_ITS_FIT) {
      const actions = recordingActions({ ...ENTRY, uploadStatus }, null, true, false);
      expect(actions.canUpload).toBe(false);
      expect(actions.canShare).toBe(true);
    }
  });
});
