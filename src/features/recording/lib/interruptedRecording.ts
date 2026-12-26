import { i18n } from '@/i18n';
import { navigateTo } from '@/shared/app/navigation';
import { useAuthStore } from '@/shared/app/AuthStore';
import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import { formatDateTime, formatDuration } from '@/shared/format/format';
import { movingMsAt, useRecordingStore } from '../stores/RecordingStore';
import type { RecordingBackup } from '../types';
import { endLocationService } from './backgroundLocation';
import { clearInterruptedRecordingNotice } from './recordingNotification';
import { resumeRecordingBackup, settleSavedBackup } from './restoreRecordingBackup';
import { clearRecordingBackup, loadRecordingBackup } from './storage/recordingBackup';

/**
 * Whether the battery line is drawn on this visit. A visit that raised a system
 * dialog stays quiet so the line does not stack on the permission flow, and the
 * next visit draws it. An interrupted ride always draws it, because the athlete
 * most needs the exemption then. Exempt or dismissed, it never does.
 */
export function batteryLineShows(visit: {
  exempt: boolean;
  dismissed: boolean;
  interrupted: boolean;
  dialogRaised: boolean;
}): boolean {
  if (visit.exempt || visit.dismissed) return false;
  return visit.interrupted || !visit.dialogRaised;
}

/**
 * Moving time the backup holds, up to its last save. A live ride's backup has
 * any open pause folded into `pausedDuration` already, so only a stopped ride
 * needs its own end.
 */
export function backupMovingMs(backup: RecordingBackup): number {
  const stopped = backup.status === 'stopped';
  return movingMsAt(
    {
      status: stopped ? 'stopped' : 'recording',
      startTime: backup.startTime,
      stopTime: stopped ? (backup.stopTime ?? backup.savedAt) : null,
      pausedDuration: backup.pausedDuration,
      _pauseStart: null,
    },
    backup.savedAt
  );
}

/**
 * The resume prompt's message. Discard deletes the ride, so the prompt says
 * which ride and how much of it before the athlete chooses.
 */
export function interruptedRecordingMessage(backup: RecordingBackup): string {
  return i18n.t('recording.resumePreviousMessage', {
    startTime: formatDateTime(new Date(backup.startTime).toISOString()),
    duration: formatDuration(backupMovingMs(backup) / 1000),
  });
}

function canOpenBackup(backup: RecordingBackup): boolean {
  const auth = useAuthStore.getState();
  return (
    auth.isAuthenticated &&
    !!backup.athleteId &&
    backup.athleteId === recordingOwnerId() &&
    useRecordingStore.getState().status === 'idle'
  );
}

/**
 * The interrupted ride the Record screen offers back as a card above its map. The
 * card is the athlete's to answer or close: Later leaves the backup and its
 * notice, and the next visit offers the ride again.
 */
export interface InterruptedOffer {
  /** Names the ride and how much of it Discard would delete. */
  message: string;
  discard: () => void;
  resume: () => Promise<void>;
  /** Closes the card and keeps the backup and its notice for the next visit. */
  later: () => void;
}

let offer: InterruptedOffer | null = null;
const listeners = new Set<() => void>();

function publishOffer(next: InterruptedOffer | null): void {
  if (offer === next) return;
  offer = next;
  listeners.forEach((listener) => listener());
}

export function getInterruptedOffer(): InterruptedOffer | null {
  return offer;
}

export function subscribeInterruptedOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Takes the card down without touching the backup, as leaving the screen does. */
export function withdrawInterruptedOffer(): void {
  publishOffer(null);
}

/**
 * Offer back the ride an app kill interrupted, as a card on the Record screen
 * and never a dialog: nobody asked for it, and the backup is safe unanswered. A
 * session in memory owns the backup file, so there is nothing to offer while
 * one runs. The backup is loaded before the card so the card can name it, and
 * an unreadable file can be neither named nor resumed, so it offers nothing and
 * stays on disk. A backup of a ride the library already holds is deleted
 * instead of offered.
 */
export async function promptInterruptedRecording(): Promise<void> {
  withdrawInterruptedOffer();
  if (useRecordingStore.getState().status !== 'idle') return;
  if (!useAuthStore.getState().isAuthenticated) return;
  const backup = await loadRecordingBackup();
  if (!backup || !canOpenBackup(backup)) return;
  if (await settleSavedBackup(backup)) {
    clearInterruptedRecordingNotice();
    return;
  }
  if (!canOpenBackup(backup)) return;

  const visit = useRecordingStore.getState();
  visit.setInterruptedHeld(true);
  const offered: InterruptedOffer = {
    message: interruptedRecordingMessage(backup),
    discard: () => {
      if (offer === offered) withdrawInterruptedOffer();
      if (!canOpenBackup(backup)) return;
      void clearRecordingBackup(backup.athleteId, backup);
      void endLocationService();
      clearInterruptedRecordingNotice();
      visit.setInterruptedHeld(false);
    },
    resume: async () => {
      if (offer === offered) withdrawInterruptedOffer();
      if (!canOpenBackup(backup)) return;
      const route = await resumeRecordingBackup();
      if (!route) return;
      visit.setInterruptedHeld(false);
      navigateTo(route);
    },
    later: () => {
      if (offer === offered) withdrawInterruptedOffer();
    },
  };
  publishOffer(offered);
}
