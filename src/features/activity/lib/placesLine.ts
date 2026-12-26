/**
 * The words of the "Where it is" line, read by the phone's row and by the Connect page. The engine
 * picks each place and its status. This file picks only the words, keyed by the names the link
 * carries, so a page that cannot import the phone's enums reads the same line.
 */
import type { ParseKeys, TFunction } from 'i18next';

/** A place a ride can be held at, by the name the link carries. */
export type PlaceName =
  'intervals' | 'garmin' | 'files' | 'phone' | 'healthConnect' | 'appleHealth';

/** The status the line shows in place of the list when one needs attention. */
export type StatusName =
  | 'notUploaded'
  | 'waiting'
  | 'waitingForWatch'
  | 'uploading'
  | 'sentNotConfirmed'
  | 'needsPermission'
  | 'uploadFailed'
  | 'uploaded'
  | 'listed'
  | 'gone'
  | 'otherAccount'
  | 'notConnected'
  | 'cameFromGarmin'
  | 'read';

/** The name each place is listed under. */
export const PLACE_NAME = {
  intervals: 'activity.places.intervals',
  garmin: 'activity.places.garmin',
  files: 'activity.places.files',
  phone: 'activity.places.thisPhone',
  healthConnect: 'activity.places.healthConnect',
  appleHealth: 'activity.places.appleHealth',
} as const satisfies Record<PlaceName, ParseKeys>;

/** A status's words where they name no day, or need none. */
export const STATUS_WORDS = {
  notUploaded: 'activity.places.status.notUploaded',
  waiting: 'activity.places.status.waiting',
  waitingForWatch: 'activity.places.status.waitingForWatch',
  uploading: 'activity.places.status.uploading',
  sentNotConfirmed: 'activity.places.status.sentNotConfirmed',
  needsPermission: 'activity.places.status.needsPermission',
  uploadFailed: 'activity.places.status.uploadFailed',
  uploaded: 'activity.places.status.uploadedUndated',
  listed: 'activity.places.status.listedUndated',
  gone: 'activity.places.status.goneUndated',
  otherAccount: 'activity.places.status.otherAccount',
  notConnected: 'activity.places.status.notConnected',
  cameFromGarmin: 'activity.places.status.notChecked',
  read: 'activity.places.status.readUndated',
} as const satisfies Record<StatusName, ParseKeys>;

/** What the line reads: the places that hold the ride beside this phone, and the status needing attention. */
interface PlacesReading {
  heldAt: readonly PlaceName[];
  attention: StatusName | null;
}

/** The row's one line: the one thing needing attention, or every place that holds it. */
export function placesLineOf(t: TFunction, reading: PlacesReading, garminShown: boolean): string {
  if (reading.attention != null) return t(STATUS_WORDS[reading.attention]);
  return [
    t('activity.places.thisPhone'),
    ...reading.heldAt
      .filter((place) => garminShown || place !== 'garmin')
      .map((place) => t(PLACE_NAME[place])),
  ].join(', ');
}
