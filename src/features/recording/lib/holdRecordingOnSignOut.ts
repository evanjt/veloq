import type { RoutePath } from '@/shared/app/navigation';
import { useRecordingStore } from '../stores/RecordingStore';
import type { RecordingBackup } from '../types';
import {
  buildRecordingBackup,
  loadRecordingBackup,
  saveRecordingBackup,
} from './storage/recordingBackup';
import {
  libraryHoldsRide,
  restoreRecordingBackup,
  resumeRecordingBackup,
} from './restoreRecordingBackup';
import { endStrengthSurfaces } from './strengthSurfaces';
import { sessionReturnRoute } from './sessionReturnRoute';

const heldInMemory = new Map<string, RecordingBackup>();

/** Stop and hold a ride for the athlete who recorded it. */
export async function holdRecordingOnSignOut(athleteId: string | null): Promise<void> {
  // A strength workout stays in the engine, but its lock screen must not show signed out.
  endStrengthSurfaces();
  const store = useRecordingStore.getState();
  if (!athleteId || store.athleteId !== athleteId || store.status === 'idle') return;
  if (store.mode === 'manual' || store.savedToLibrary) {
    store.reset();
    return;
  }
  if (store.status === 'recording' || store.status === 'paused') store.stopRecording();
  const held = useRecordingStore.getState();
  const backup = buildRecordingBackup(held);
  if (backup && (await saveRecordingBackup(backup))) {
    const current = useRecordingStore.getState();
    if (current.athleteId === held.athleteId && current.streams === held.streams) current.reset();
  }
}

/** Reopen a held ride only for its athlete, after authentication. */
export async function resumeHeldRecordingForAthlete(athleteId: string): Promise<RoutePath | null> {
  const state = useRecordingStore.getState();
  if (state.status !== 'idle' && state.savedToLibrary) {
    // The library holds it, so there is nothing to reopen for anyone.
    state.reset();
  } else if (state.status !== 'idle') {
    if (state.athleteId === athleteId) {
      return state.status === 'stopped' ? sessionReturnRoute(state) : null;
    }
    const backup = buildRecordingBackup(state);
    if (!backup) return null;
    const saved = await saveRecordingBackup(backup);
    if (!saved && backup.athleteId) {
      heldInMemory.set(backup.athleteId, backup);
    }
    const current = useRecordingStore.getState();
    if (current.athleteId !== state.athleteId || current.streams !== state.streams) return null;
    useRecordingStore.getState().reset();
  }
  const inMemory = heldInMemory.get(athleteId);
  if (inMemory) {
    heldInMemory.delete(athleteId);
    // Its save can finish after the hold took it, and the library then has it.
    if (!libraryHoldsRide(inMemory)) return restoreRecordingBackup(inMemory);
  }
  const backup = await loadRecordingBackup();
  if (!backup || backup.status !== 'stopped' || backup.athleteId !== athleteId) return null;
  return resumeRecordingBackup();
}

/**
 * When the ride held for an athlete started, or null when none is: one the
 * store still holds stopped, one kept in memory after its write failed, or
 * their stopped backup. A ride the library holds is saved, not held.
 */
export async function heldRideStart(athleteId: string): Promise<number | null> {
  const state = useRecordingStore.getState();
  const inStore =
    state.status === 'stopped' && state.athleteId === athleteId && !state.savedToLibrary
      ? buildRecordingBackup(state)
      : null;
  const held = inStore ?? heldInMemory.get(athleteId) ?? (await loadRecordingBackup(athleteId));
  if (!held || held.status !== 'stopped' || held.athleteId !== athleteId) return null;
  return libraryHoldsRide(held) ? null : held.startTime;
}
