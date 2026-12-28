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
 * What a wipe does to the rides, as the engine counts them from the holders,
 * each ride in one fate: back from intervals.icu, back from Garmin, back from
 * the phone's health store, recorded here and kept, or deleted for good.
 * `imported` counts the rides an imported file holds besides.
 */
export interface WipeRides {
  returning: number;
  fromGarmin: number;
  fromHealthStore: number;
  recorded: number;
  forGood: number;
  imported: number;
}

/**
 * Every kind of data the athlete would know by name, and its fate at the wipe:
 * synced again at the next sign-in, deleted for good, or left on the phone. The
 * confirm of Delete library is built from this, so consent is given
 * on the list the wipe actually carries out.
 *
 * Wellness and detected sections have a fate that depends on the library's
 * sources, read by `wipeFate`. The fate here is what they take with
 * intervals.icu connected, which is the only case the table is read alone for.
 * Activities are not a line of the table: how many return and how many are
 * deleted is counted by the engine from the ride holders, and `wipeListText`
 * writes those counts first under their headings.
 *
 * A kind the wipe starts or stops deleting changes here, and the device-write
 * inventory of the wipe's own suite names the line each place it takes falls
 * under.
 */
export const WIPE_INVENTORY = {
  wellness: 'returns',
  detectedSections: 'returns',
  importedActivities: 'deleted',
  localBackups: 'deleted',
  backupSetup: 'deleted',
  backupKey: 'deleted',
  names: 'deleted',
  sectionEdits: 'deleted',
  activityEdits: 'deleted',
  thresholds: 'deleted',
  heatmapHidden: 'deleted',
  savedViews: 'deleted',
  weekPlan: 'deleted',
  sensors: 'deleted',
  strengthSessions: 'deleted',
  strengthEquipment: 'deleted',
  garminKey: 'deleted',
  linkedDevices: 'deleted',
  exportPrivacy: 'deleted',
  notificationChoices: 'deleted',
  mapChoices: 'deleted',
  recordings: 'kept',
} as const satisfies Record<string, WipeFate>;

export type WipeLine = keyof typeof WIPE_INVENTORY;

/**
 * Each Record table the wipe empties, under the line of the confirm that names
 * what it holds, or the reason it has none. A Record table with no entry is
 * data the athlete loses without the confirm saying so.
 */
export const WIPE_TABLE_OWNERS = {
  activity_edits: 'activityEdits',
  activity_history: 'activityEdits',
  activity_labels: 'activityEdits',
  manual_entries: 'activityEdits',
  exercise_set_corrections: 'activityEdits',
  athlete_thresholds: 'thresholds',
  profile_values: 'thresholds',
  zone_settings: 'thresholds',
  heatmap_hidden_activities: 'heatmapHidden',
  job_skips: { none: 'what was left alone is asked for again once the activities return' },
  saved_views: 'savedViews',
  week_plan_lines: 'weekPlan',
  plan_workouts: 'weekPlan',
  plan_pairs: 'weekPlan',
  plan_places: 'weekPlan',
  plan_stand_ins: 'weekPlan',
  plan_links: 'weekPlan',
  plan_templates: 'weekPlan',
  plan_step_logs: 'weekPlan',
  strength_equipment_bars: 'strengthEquipment',
  strength_equipment_plates: 'strengthEquipment',
  strength_equipment_fixed: 'strengthEquipment',
  route_names: 'names',
  route_numbers: 'names',
  route_history: 'sectionEdits',
  section_numbers: 'names',
  section_forced_matches: 'sectionEdits',
  section_history: 'sectionEdits',
  section_geometry: 'sectionEdits',
  section_intents: 'sectionEdits',
  section_pins: 'sectionEdits',
  watch_section_choices: 'sectionEdits',
  strength_sessions: 'strengthSessions',
  strength_session_exercises: 'strengthSessions',
  strength_session_groups: 'strengthSessions',
  strength_session_heart_rate: 'strengthSessions',
  strength_session_rests: 'strengthSessions',
  strength_session_sets: 'strengthSessions',
  strength_watch_press: 'strengthSessions',
  insight_outcomes: {
    none: 'the log of which insights the list showed starts again as the list is shown',
  },
  library_sources: { none: 'the confirm names each source it disconnects' },
} as const satisfies Record<string, WipeLine | { none: string }>;

/** The lines a source can send back again. Each comes back while some source is connected. */
const SOURCED: ReadonlySet<WipeLine> = new Set<WipeLine>(['wellness', 'detectedSections']);

const FATES: readonly WipeFate[] = ['returns', 'deleted', 'kept'];

/**
 * One line's fate for a library holding `sources`. A sourced line returns while
 * intervals.icu or Garmin is connected, since the Garmin pull rebuilds the rides,
 * their sections and the wellness of a library with no intervals.icu source, and
 * is deleted for good when neither is. Without `sources` it is the table's fate.
 */
function wipeFate(line: WipeLine, sources?: WipeSources): WipeFate {
  if (!sources || !SOURCED.has(line)) return WIPE_INVENTORY[line];
  return sources.intervals || sources.garmin ? 'returns' : 'deleted';
}

/** The lines of one fate, in the order the confirm shows them. */
export function wipeLines(fate: WipeFate, sources?: WipeSources, rides?: WipeRides): WipeLine[] {
  return (Object.keys(WIPE_INVENTORY) as WipeLine[]).filter(
    (line) =>
      wipeFate(line, sources) === fate &&
      !(line === 'importedActivities' && rides !== undefined && rides.imported === 0)
  );
}

const HEADING: Record<WipeFate, (t: TFunction) => string> = {
  returns: (t) => t('alerts.wipeList.returns'),
  deleted: (t) => t('alerts.wipeList.deleted'),
  kept: (t) => t('alerts.wipeList.kept'),
};

const LINE: Record<WipeLine, (t: TFunction) => string> = {
  wellness: (t) => t('alerts.wipeList.wellness'),
  detectedSections: (t) => t('alerts.wipeList.detectedSections'),
  importedActivities: (t) => t('alerts.wipeList.importedActivities'),
  localBackups: (t) => t('alerts.wipeList.localBackups'),
  backupSetup: (t) => t('alerts.wipeList.backupSetup'),
  backupKey: (t) => t('alerts.wipeList.backupKey'),
  names: (t) => t('alerts.wipeList.names'),
  sectionEdits: (t) => t('alerts.wipeList.sectionEdits'),
  activityEdits: (t) => t('alerts.wipeList.activityEdits'),
  thresholds: (t) => t('alerts.wipeList.thresholds'),
  heatmapHidden: (t) => t('alerts.wipeList.heatmapHidden'),
  savedViews: (t) => t('alerts.wipeList.savedViews'),
  weekPlan: (t) => t('alerts.wipeList.weekPlan'),
  sensors: (t) => t('alerts.wipeList.sensors'),
  strengthSessions: (t) => t('alerts.wipeList.strengthSessions'),
  strengthEquipment: (t) => t('alerts.wipeList.strengthEquipment'),
  garminKey: (t) => t('alerts.wipeList.garminKey'),
  linkedDevices: (t) => t('alerts.wipeList.linkedDevices'),
  exportPrivacy: (t) => t('alerts.wipeList.exportPrivacy'),
  notificationChoices: (t) => t('alerts.wipeList.notificationChoices'),
  mapChoices: (t) => t('alerts.wipeList.mapChoices'),
  recordings: (t) => t('alerts.wipeList.recordings'),
};

/** One line of the confirm, as the athlete reads it. */
export function wipeLineText(line: WipeLine, t: TFunction): string {
  return LINE[line](t);
}

/**
 * The activity lines of one heading: how many come back from each source, how
 * many are kept because they were recorded here, or how many are deleted for good.
 */
function activitiesLine(fate: WipeFate, t: TFunction, rides?: WipeRides): string[] {
  if (!rides) return [];
  const lines: string[] = [];
  if (fate === 'returns') {
    if (rides.returning > 0) {
      lines.push(t('alerts.wipeList.activitiesReturn', { count: rides.returning }));
    }
    if (rides.fromGarmin > 0) {
      lines.push(t('alerts.wipeList.activitiesFromGarmin', { count: rides.fromGarmin }));
    }
    if (rides.fromHealthStore > 0) {
      lines.push(t('alerts.wipeList.activitiesFromHealthStore', { count: rides.fromHealthStore }));
    }
  } else if (fate === 'kept') {
    if (rides.recorded > 0) {
      lines.push(t('alerts.wipeList.activitiesRecorded', { count: rides.recorded }));
    }
  } else if (rides.forGood > 0) {
    lines.push(t('alerts.wipeList.activitiesDeleted', { count: rides.forGood }));
  }
  return lines.map((line) => `• ${line}`);
}

/** One fate as the confirm shows it: its heading, the counted activities, then each of its lines. */
export function wipeListText(
  fate: WipeFate,
  t: TFunction,
  sources?: WipeSources,
  rides?: WipeRides
): string {
  return [
    HEADING[fate](t),
    ...activitiesLine(fate, t, rides),
    ...wipeLines(fate, sources, rides).map((line) => `• ${wipeLineText(line, t)}`),
  ].join('\n');
}

/** An off-phone place a backup can sit in after the wipe, as the confirm names it. */
export type SavedPlace = 'webdav' | 'folder' | 'googleDrive' | 'icloud';

const SAVED_LINE: Record<SavedPlace, (t: TFunction) => string> = {
  webdav: (t) => t('alerts.wipeList.savedWebdav'),
  folder: (t) => t('alerts.wipeList.savedFolder'),
  googleDrive: (t) => t('alerts.wipeList.savedGoogleDrive'),
  icloud: (t) => t('alerts.wipeList.savedIcloud'),
};

/**
 * The block of the confirm naming the off-phone places that already hold a
 * backup. The wipe leaves those copies where they are, so the block sits under
 * a heading of its own, apart from the lists the wipe carries out.
 */
function savedElsewhereText(t: TFunction, saved: readonly SavedPlace[]): string {
  return [
    t('alerts.wipeList.keptElsewhere'),
    ...saved.map((place) => `• ${SAVED_LINE[place](t)}`),
  ].join('\n');
}

/**
 * The message of the Delete library confirm: what it does, then each
 * fate under its heading with every line of it, for the library's `sources`
 * and the engine's counts of `rides`. Without counts no activity line is shown.
 * `names` are the connected sources, named as the ones the wipe removes. `saved`
 * are the off-phone places holding a backup, read before the wipe forgets their
 * stamps; the block for them is shown only when there is one.
 */
export function wipeConfirmMessage(
  t: TFunction,
  sources?: WipeSources,
  rides?: WipeRides,
  names?: string,
  saved?: readonly SavedPlace[]
): string {
  return [
    t('alerts.disconnectAndClearMessage'),
    ...(names ? [t('alerts.disconnectAndClearSources', { names })] : []),
    ...FATES.map((fate) => wipeListText(fate, t, sources, rides)),
    ...(saved && saved.length > 0 ? [savedElsewhereText(t, saved)] : []),
  ].join('\n\n');
}
