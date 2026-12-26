/**
 * The watch's row in "Where it is". The engine says which watch the activity's file was read from
 * and when, and answers a listing against the library. This file picks only what the row says and
 * offers, so a watch that is unplugged, stalled or switched off claims nothing about now.
 */
import type { FfiActivityPlaces, FfiWatchFile } from 'veloqrs';
import { FfiWatchStanding } from 'veloqrs';

import type { UsbWatchState } from '@/shared/native/usbWatch';

/** The file the connected watch lists for this activity, by folder and name. */
export interface WatchHeldFile {
  folder: string;
  name: string;
  /** The library already holds this file's bytes, so a download adds nothing. */
  alreadyRead: boolean;
}

/** The listed file the engine says is this activity's, when the watch lists one. */
export function listedFileOf(
  activityId: string,
  answers: readonly FfiWatchFile[]
): WatchHeldFile | null {
  const own = answers.find(
    (answer) =>
      answer.activityId === activityId &&
      (answer.standing === FfiWatchStanding.Held ||
        answer.standing === FfiWatchStanding.ProbablyHeld)
  );
  return own
    ? {
        folder: own.file.folder,
        name: own.file.name,
        alreadyRead: own.standing === FfiWatchStanding.Held,
      }
    : null;
}

interface WatchRow {
  /** Which words the row says. `onNow` is said only while the watch is connected and lists the file. */
  say: 'onNow' | 'readOn';
  /** The file a download would copy, set only while the watch is ready and the activity lacks its original. */
  download: WatchHeldFile | null;
}

/** The row, or null when the watch has no part in this activity. */
export function watchRowOf(
  read: { watch?: FfiActivityPlaces['watch'] | undefined; originalKept: boolean },
  state: UsbWatchState,
  active: boolean,
  listed: WatchHeldFile | null
): WatchRow | null {
  const connected = active && (state === 'ready' || state === 'finished' || state === 'reading');
  const onNow = connected && listed != null;
  if (!onNow && read.watch == null) return null;
  const download =
    state === 'ready' && active && !read.originalKept && !listed?.alreadyRead ? listed : null;
  return { say: onNow ? 'onNow' : 'readOn', download };
}
