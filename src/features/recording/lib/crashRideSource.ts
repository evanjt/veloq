import type { CrashRideSource } from '@/shared/ui/GlobalErrorBoundary';
import { useRecordingLiveStore } from '../stores/RecordingLiveStore';
import { useRecordingStore } from '../stores/RecordingStore';
import { endRecordingSession } from './endRecordingSession';

/** What the app's crash screen reads of a ride still recording behind it, and how it stops it. */
export const crashRideSource: CrashRideSource = {
  useStatus: () => useRecordingStore((state) => state.status),
  useBackupFailing: () => useRecordingLiveStore((state) => state.backupFailures > 0),
  stop: endRecordingSession,
};
