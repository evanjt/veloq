import type { ParseKeys } from 'i18next';

import type { BackgroundJobToken } from '@/shared/native/backgroundJobTokens.generated';

/**
 * The key of each background job's plain title, keyed on the engine's token list so a job added
 * there fails the type check until it has words. The phone's jobs page and the linked browser's
 * table read this one map.
 */
export const JOB_TITLE_KEYS: Record<BackgroundJobToken, ParseKeys> = {
  detection: 'backgroundJobs.jobTitle.detection',
  elevationBackfill: 'backgroundJobs.jobTitle.elevationBackfill',
  streamBackfill: 'backgroundJobs.jobTitle.streamBackfill',
  cutover: 'backgroundJobs.jobTitle.cutover',
  passRecount: 'backgroundJobs.jobTitle.passRecount',
  libraryCheck: 'backgroundJobs.jobTitle.libraryCheck',
  partRepair: 'backgroundJobs.jobTitle.partRepair',
  temperatureBackfill: 'backgroundJobs.jobTitle.temperatureBackfill',
  rederive: 'backgroundJobs.jobTitle.partRederive',
  restoreFromFiles: 'backgroundJobs.jobTitle.restoreFromFiles',
  sync: 'backgroundJobs.jobTitle.sync',
  originalFiles: 'backgroundJobs.jobTitle.originalFiles',
  garminPull: 'backgroundJobs.jobTitle.garminPull',
  collectionImport: 'backgroundJobs.jobTitle.collectionImport',
  backup: 'backgroundJobs.jobTitle.backup',
  trackDownload: 'backgroundJobs.jobTitle.trackDownload',
  activityRefetch: 'backgroundJobs.jobTitle.activityRefetch',
  recordingUpload: 'backgroundJobs.jobTitle.recordingUpload',
  heatmapTiles: 'backgroundJobs.jobTitle.heatmapTiles',
  newGround: 'backgroundJobs.jobTitle.newGround',
  offlineMap: 'backgroundJobs.jobTitle.offlineMap',
  routeGrouping: 'backgroundJobs.jobTitle.routeGrouping',
  gpxExport: 'backgroundJobs.jobTitle.gpxExport',
  activityFigures: 'backgroundJobs.jobTitle.activityFigures',
  libraryCopy: 'backgroundJobs.jobTitle.libraryCopy',
  planExchange: 'backgroundJobs.jobTitle.planExchange',
  garminSwap: 'backgroundJobs.jobTitle.garminSwap',
  healthRead: 'backgroundJobs.jobTitle.healthRead',
};

/** The key of a job's title, the generic one for a token this build has no words for. */
export function jobTitleKey(token: string): ParseKeys {
  return Object.hasOwn(JOB_TITLE_KEYS, token)
    ? JOB_TITLE_KEYS[token as BackgroundJobToken]
    : 'backgroundJobs.jobTitle.unknown';
}
