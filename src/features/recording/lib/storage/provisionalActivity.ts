/**
 * The engine row a recording gets at save time, under a key the device minted,
 * or the row another source already stored the ride under, which the engine
 * joins it to.
 *
 * The key never moves. An upload that lands writes the intervals.icu id beside
 * it, and the sync matches on that column rather than storing the ride twice.
 */

import type { TFunction } from 'i18next';
import { activities, engine } from 'veloqrs';

import { i18n } from '@/i18n';
import { debug } from '@/shared/debug/debug';
import { generatedActivityName } from '@/features/recording/hooks/useActivityNameGeneration';
import { connectedIntervalsAccount } from '@/features/recording/lib/recordingOwner';
import { epochMsToStartDateLocal, startDateLocalToEpochSeconds } from '@/shared/time/startDate';
import {
  attachEngineActivity,
  listRecordings,
} from '@/features/recording/lib/storage/recordingLibrary';
import type { RecordingLibraryEntry } from '../../types';
import type { Activity } from '@/types';

const log = debug.create('Recording');

/**
 * Whether the athlete chose the entry's name. An entry saved since the answer
 * was kept says so. An older one is read as typed unless its name is one of
 * the suggestions the review screens seed, since only a typed name may stand
 * in for the title of an activity another source stored.
 */
function nameWasTyped(entry: RecordingLibraryEntry): boolean {
  if (entry.nameTyped != null) return entry.nameTyped;
  const t = i18n.t.bind(i18n) as TFunction;
  const seeds = [
    generatedActivityName(t, entry.activityType, entry.startTime),
    String(t('strength.recorder.reviewName')),
  ];
  return !seeds.includes(entry.name);
}

/**
 * The recording as an intervals.icu body, which is what the feed reads. For a
 * ride with a FIT the engine replaces the elapsed time, moving time, distance,
 * ascent, average heart rate and top speed with the file's session totals; a
 * manual entry keeps its one duration for both times.
 */
export function buildProvisionalBody(
  entry: RecordingLibraryEntry,
  activityId: string
): Activity & { name_typed: boolean } {
  const seconds = entry.durationSeconds;
  return {
    id: activityId,
    name: entry.name,
    name_typed: nameWasTyped(entry),
    type: entry.activityType,
    start_date: new Date(Math.floor(entry.startTime / 1000) * 1000) // true-instant: the UTC start the record was taken at
      .toISOString()
      .replace('.000Z', 'Z'),
    start_date_local: epochMsToStartDateLocal(entry.startTime),
    moving_time: seconds,
    elapsed_time: seconds,
    distance: entry.distanceMeters,
    total_elevation_gain: entry.elevationGain ?? 0,
    average_speed: seconds > 0 ? entry.distanceMeters / seconds : 0,
    max_speed: 0,
    ...(entry.avgHeartrate != null ? { average_heartrate: entry.avgHeartrate } : {}),
    ...(entry.notes ? { description: entry.notes } : {}),
    ...(entry.rpe != null ? { icu_rpe: entry.rpe } : {}),
  };
}

/**
 * Write the recording into the engine and answer the key it was written under,
 * which is another source's row when that source already stored the ride.
 * Null when nothing was written: the FIT and the index are the durable copy,
 * so a failure here delays the ride rather than losing it, and
 * `replayProvisionalWrites` tries again at the next launch.
 *
 * The engine reads the track out of the ride's FIT itself. A manual entry has
 * no file and gets a row with no track.
 */
export async function writeProvisionalActivity(
  entry: RecordingLibraryEntry
): Promise<string | null> {
  if (!engine.ready) {
    log.warn(`Engine not open, ${entry.id} has no row until it syncs back down`);
    return null;
  }

  const activityId = entry.engineActivityId ?? activities.provisionalActivityId(entry.id);
  if (!activityId) return null;

  try {
    const body = buildProvisionalBody(entry, activityId);
    const fitPath = entry.kind === 'fit' && entry.fitPath ? entry.fitPath : undefined;
    const stored = await activities.saveProvisionalActivity(activityId, fitPath, {
      activityId,
      date: startDateLocalToEpochSeconds(body.start_date_local) ?? 0,
      raw: JSON.stringify(body),
    });
    if (!stored) return null;
    log.log(`Row ${stored} for recording ${entry.id}`);
    return stored;
  } catch (err) {
    log.warn(`Could not write a provisional row for ${entry.id}: ${String(err)}`);
    return null;
  }
}

/**
 * Write the engine row for every recording whose save never got one, and
 * answer how many were written. A recording counts as missing its row when it
 * has no key, or when its key names no row in the engine: a strength finish
 * records the key at insert, before the row is written.
 *
 * A save whose engine write failed, or that ran with the engine closed, left a
 * ride the feed, the week and section detection cannot see until it uploads
 * and syncs back. This runs once per engine open and writes the row from the
 * ride's own FIT, which the engine reads on its worker. A ride whose upload
 * already landed gets that id on the row too, or the next sync would store it
 * again. One that fails again waits for the next launch.
 *
 * An entry marked uploaded with no id is skipped: no id can ever reach its row,
 * and the sync brings the server's copy. So is a ride stamped with an athlete
 * other than the one signed in, since the open library is not theirs. An
 * unstamped one predates the stamp and is written, as it would be uploaded.
 */
export async function replayProvisionalWrites(): Promise<number> {
  if (!engine.ready) return 0;
  const account = connectedIntervalsAccount();
  const owed = (await listRecordings()).filter(
    (entry) =>
      (!entry.engineActivityId || !activities.hasActivity(entry.engineActivityId)) &&
      (!entry.athleteId || entry.athleteId === account) &&
      (entry.uploadStatus !== 'uploaded' ||
        (entry.uploads ?? []).some((upload) => !!upload.upstreamRef))
  );
  let written = 0;
  for (const entry of owed) {
    const engineActivityId = await writeProvisionalActivity(entry);
    if (!engineActivityId) continue;
    written += 1;
    if (entry.engineActivityId !== engineActivityId) {
      await attachEngineActivity(entry.id, engineActivityId);
    }
  }
  if (written > 0) log.log(`Wrote ${written} engine row(s) a save had missed`);
  return written;
}
