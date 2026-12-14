import type { TFunction } from 'i18next';

/** What `wipeLibrary` leaves of one kind of the athlete's data. */
export type WipeFate = 'returns' | 'deleted' | 'kept';

/**
 * The sources a library holds, as the engine lists them: intervals.icu connected
 * and enabled, and a Garmin account connected. A library with neither holds
 * nothing that a sync can send back.
 */
export interface WipeSources {
  intervals: boolean;
  garmin: boolean;
}

/**
 * Every kind of data the athlete would know by name, and its fate at the wipe:
 * synced again at the next sign-in, deleted for good, or left on the phone. The
 * confirm of Sign out and delete data is built from this, so consent is given
 * on the list the wipe actually carries out.
 *
 * Activities, wellness and detected sections have a fate that depends on the
 * library's sources, read by `wipeFate`. The fate here is what they take with
 * intervals.icu connected, which is the only case the table is read alone for.
 *
 * A kind the wipe starts or stops deleting changes here, and the device-write
 * inventory of the wipe's own suite names the line each place it takes falls
 * under.
 */
export const WIPE_INVENTORY = {
  activities: 'returns',
  wellness: 'returns',
  detectedSections: 'returns',
  importedActivities: 'deleted',
  localBackups: 'deleted',
  backupSetup: 'deleted',
  names: 'deleted',
  sectionEdits: 'deleted',
  sensors: 'deleted',
  strengthSessions: 'deleted',
  garminKey: 'deleted',
  linkedDevices: 'deleted',
  exportPrivacy: 'deleted',
  notificationChoices: 'deleted',
  mapChoices: 'deleted',
  recordings: 'kept',
} as const satisfies Record<string, WipeFate>;

export type WipeLine = keyof typeof WIPE_INVENTORY;

/** The lines a source can send back again. Each comes back while some source is connected. */
const SOURCED: ReadonlySet<WipeLine> = new Set<WipeLine>([
  'activities',
  'wellness',
  'detectedSections',
]);

const FATES: readonly WipeFate[] = ['returns', 'deleted', 'kept'];

/**
 * One line's fate for a library holding `sources`. A sourced line returns while
 * intervals.icu or Garmin is connected, since the Garmin pull rebuilds the rides,
 * their sections and the wellness of a library with no intervals.icu source, and
 * is deleted for good when neither is. Without `sources` it is the table's fate.
 */
export function wipeFate(line: WipeLine, sources?: WipeSources): WipeFate {
  if (!sources || !SOURCED.has(line)) return WIPE_INVENTORY[line];
  return sources.intervals || sources.garmin ? 'returns' : 'deleted';
}

/** The lines of one fate, in the order the confirm shows them. */
export function wipeLines(fate: WipeFate, sources?: WipeSources): WipeLine[] {
  return (Object.keys(WIPE_INVENTORY) as WipeLine[]).filter(
    (line) => wipeFate(line, sources) === fate
  );
}

const HEADING: Record<WipeFate, (t: TFunction) => string> = {
  returns: (t) => t('alerts.wipeList.returns'),
  deleted: (t) => t('alerts.wipeList.deleted'),
  kept: (t) => t('alerts.wipeList.kept'),
};

const LINE: Record<WipeLine, (t: TFunction) => string> = {
  activities: (t) => t('alerts.wipeList.activities'),
  wellness: (t) => t('alerts.wipeList.wellness'),
  detectedSections: (t) => t('alerts.wipeList.detectedSections'),
  importedActivities: (t) => t('alerts.wipeList.importedActivities'),
  localBackups: (t) => t('alerts.wipeList.localBackups'),
  backupSetup: (t) => t('alerts.wipeList.backupSetup'),
  names: (t) => t('alerts.wipeList.names'),
  sectionEdits: (t) => t('alerts.wipeList.sectionEdits'),
  sensors: (t) => t('alerts.wipeList.sensors'),
  strengthSessions: (t) => t('alerts.wipeList.strengthSessions'),
  garminKey: (t) => t('alerts.wipeList.garminKey'),
  linkedDevices: (t) => t('alerts.wipeList.linkedDevices'),
  exportPrivacy: (t) => t('alerts.wipeList.exportPrivacy'),
  notificationChoices: (t) => t('alerts.wipeList.notificationChoices'),
  mapChoices: (t) => t('alerts.wipeList.mapChoices'),
  recordings: (t) => t('alerts.wipeList.recordings'),
};

/**
 * The activities line in the words of the source that sends them back: the
 * account's own, the Garmin key's, or none, which is a library this phone alone holds.
 */
function activitiesText(t: TFunction, sources?: WipeSources): string {
  if (!sources || sources.intervals) return LINE.activities(t);
  if (sources.garmin) return t('alerts.wipeList.garminActivities');
  return t('alerts.wipeList.phoneActivities');
}

/** One line of the confirm, as the athlete reads it. */
export function wipeLineText(line: WipeLine, t: TFunction, sources?: WipeSources): string {
  if (line === 'activities') return activitiesText(t, sources);
  return LINE[line](t);
}

/** One fate as the confirm shows it: its heading, then each of its lines. */
export function wipeListText(fate: WipeFate, t: TFunction, sources?: WipeSources): string {
  return [
    HEADING[fate](t),
    ...wipeLines(fate, sources).map((line) => `• ${wipeLineText(line, t, sources)}`),
  ].join('\n');
}

/**
 * The message of the Sign out and delete data confirm: what it does, then each
 * fate under its heading with every line of it, for the library's `sources`.
 */
export function wipeConfirmMessage(t: TFunction, sources?: WipeSources): string {
  return [
    t('alerts.disconnectAndClearMessage'),
    ...FATES.map((fate) => wipeListText(fate, t, sources)),
  ].join('\n\n');
}
