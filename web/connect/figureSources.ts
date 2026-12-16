// The page's words for where one of the athlete's figures came from. It imports
// types only, so any part of the page can read it without loading the
// formatters.

import type { ParseKeys } from 'i18next';

import type { FfiThresholdSource } from './schema';

/** The sources of the figures the page lists. */
export type ListedSource = Exclude<FfiThresholdSource, 'intervalsIcu' | 'default'>;

/** The page's words for where a figure came from. */
export const SOURCE_KEYS: Readonly<Record<ListedSource, ParseKeys>> = {
  athlete: 'connectPage.settings.thresholds.source.athlete',
  sportSettings: 'connectPage.settings.thresholds.source.sportSettings',
  profile: 'connectPage.settings.thresholds.source.profile',
  file: 'connectPage.settings.thresholds.source.file',
  garmin: 'connectPage.settings.thresholds.source.garmin',
  phone: 'connectPage.settings.thresholds.source.phone',
  healthConnect: 'connectPage.settings.thresholds.source.healthConnect',
  appleHealth: 'connectPage.settings.thresholds.source.appleHealth',
  wellness: 'connectPage.settings.thresholds.source.wellness',
  estimate: 'connectPage.settings.thresholds.source.estimate',
};
