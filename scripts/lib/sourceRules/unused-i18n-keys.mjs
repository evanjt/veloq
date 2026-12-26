import { TESTS } from './shared.mjs';

const REFERENCE_LOCALE = 'src/i18n/locales/en-GB.json';

// Every `t(`prefix.${...}`)` in the app whose appended segment the sweep cannot
// see. A prefix is only listed when the runtime can append a value that is not
// a closed set: an activity type, a sport, a ledger kind. Where the set is
// closed, the exact keys go in DYNAMIC_KEYS instead, so a stale one still
// fails. Widening a prefix to cover a whole subtree is what let 72 orphans sit
// under `settings.` unseen.
const DYNAMIC_PREFIXES = [
  'activityTypes.',
  'formZones.',
  'insights.hrvTrend.',
  'insights.sectionChanged.',
  'recording.autoName.',
  'recording.fields.',
  'recording.gpsModes.',
  'recording.library.status.',
  'recording.rpeLabels.',
  // The catalogue's label keys, listed from the root bundle by exerciseLabels.ts.
  'exerciseLabels.',
  'sectionHistory.kind_',
  'sensors.kinds.',
  'sensors.status.',
];

// Closed sets, built at runtime from a value the sweep cannot see but whose
// members are enumerable from the source.
const DYNAMIC_KEYS = [
  // The probe key of the connect page locale chunk test, read through a mock bundle.
  'common.or',
  // The date picker's day, month and year steppers, named from the part they step.
  'pickDate.day',
  'pickDate.month',
  'pickDate.year',
  // A job run's change and thing words, named from each group's kind and what it touched.
  'backgroundJobs.run.groups.added',
  'backgroundJobs.run.groups.changed',
  'backgroundJobs.run.groups.failed',
  'backgroundJobs.run.groups.removed',
  'backgroundJobs.run.groups.skipped',
  'backgroundJobs.run.things.activity',
  'backgroundJobs.run.things.file',
  'backgroundJobs.run.things.import',
  'backgroundJobs.run.things.index',
  'backgroundJobs.run.things.month',
  'backgroundJobs.run.things.recording',
  'backgroundJobs.run.things.route',
  'backgroundJobs.run.things.section',
  // Each calendar event's category, named from the event's category.
  'connectPage.calendar.category.fitnessSetting',
  'connectPage.calendar.category.holiday',
  'connectPage.calendar.category.ill',
  'connectPage.calendar.category.injured',
  'connectPage.calendar.category.plan',
  // The title and description keys of each notification kind, which the engine
  // names in `notificationTypes()` and NotificationSection.tsx passes to `t`.
  'notifications.settings.sectionPr',
  'notifications.settings.sectionPrDescription',
  'notifications.settings.fitnessMilestone',
  'notifications.settings.fitnessMilestoneDescription',
  'notifications.settings.slowerThanUsual',
  'notifications.settings.slowerThanUsualDescription',
  'notifications.settings.fasterThanUsual',
  'notifications.settings.fasterThanUsualDescription',
  'notifications.settings.newSection',
  'notifications.settings.newSectionDescription',
  'notifications.settings.strengthSession',
  'notifications.settings.strengthSessionDescription',
  // `strengthImport.${value}` and `strengthImport.refused.${reason}` in StrengthImportSheet.tsx,
  // over the two choices and the engine's refusals.
  'strengthImport.workout',
  'strengthImport.workoutHint',
  'strengthImport.finished',
  'strengthImport.finishedHint',
  'strengthImport.refused.unreadable',
  'strengthImport.refused.unknownFormat',
  'strengthImport.refused.newerVersion',
  'strengthImport.refused.unknownExercise',
  'strengthImport.refused.noSets',
  'strengthImport.refused.multiWeekProgram',
  'strengthImport.refused.planNotDone',
  'strengthImport.refused.badRepeat',
  'strengthImport.refused.notStrength',
  'strengthImport.refused.activityFile',
  'strengthImport.refused.missingLength',
  'strengthImport.refused.missingStart',
  'strengthImport.refused.futureStart',
  // `strength.picker.equipment.${slug}` in ExercisePicker.tsx, over the equipment kinds.
  'strength.picker.equipment.barbell',
  'strength.picker.equipment.dumbbell',
  'strength.picker.equipment.kettlebell',
  'strength.picker.equipment.cable',
  'strength.picker.equipment.machine',
  'strength.picker.equipment.band',
  'strength.picker.equipment.bodyweight',
  'strength.picker.equipment.other',
  // `strength.picker.regions.${region}` in ExercisePicker.tsx, over the body regions.
  'strength.picker.regions.arms',
  'strength.picker.regions.shoulders',
  'strength.picker.regions.chest',
  'strength.picker.regions.back',
  'strength.picker.regions.core',
  'strength.picker.regions.legs',
  // `sensors.silent.${kind}` in SessionSensorList.tsx, over the sensor kinds.
  'sensors.silent.heartRate',
  'sensors.silent.power',
  'sensors.silent.cadence',
  'sensors.silent.runningCadence',
  // `sectionHistory.headline_${direction}_${part}` in sectionChangeCopy.ts, longer or shorter at start, end or both.
  'sectionHistory.headline_longer_start',
  'sectionHistory.headline_longer_end',
  'sectionHistory.headline_longer_both',
  'sectionHistory.headline_shorter_start',
  'sectionHistory.headline_shorter_end',
  'sectionHistory.headline_shorter_both',
  // `sectionHistory.headline_${role}` in sectionChangeCopy.ts, over HAND_OVER_ROLES.
  'sectionHistory.headline_replaced',
  'sectionHistory.headline_took_over',
  'sectionHistory.headline_merged_into',
  'sectionHistory.headline_absorbed',
  // `sectionHistory.relation_${relation}` in sectionChangeCopy.ts, over RELATION_LINES.
  'sectionHistory.relation_record_gained',
  'sectionHistory.relation_record_lost',
  'sectionHistory.relation_reference',
  // `routeHistory.retired_${retirement.kind}` in RouteHistoryCard.tsx and RouteDetailCard.tsx.
  'routeHistory.retired_merged',
  'routeHistory.retired_dissolved',
  // `insights.line.sectionChanged.${kind}` in generators/sectionChanged.ts, over KINDS.
  'insights.line.sectionChanged.recut',
  'insights.line.sectionChanged.split',
  'insights.line.sectionChanged.restored',
  'insights.line.sectionChanged.reverted',
  // `sectionHistory.reason_${reason.kind}_${part}` in sectionChangeCopy.ts, over REASON_KINDS.
  'sectionHistory.reason_usage_change_start',
  'sectionHistory.reason_usage_change_end',
  'sectionHistory.reason_usage_change_both',
  'sectionHistory.reason_fork_start',
  'sectionHistory.reason_fork_end',
  'sectionHistory.reason_fork_both',
  'sectionHistory.reason_traffic_cliff_start',
  'sectionHistory.reason_traffic_cliff_end',
  'sectionHistory.reason_traffic_cliff_both',
  'sectionHistory.reason_terminus_start',
  'sectionHistory.reason_terminus_end',
  'sectionHistory.reason_terminus_both',
  'sectionHistory.reason_low_support_start',
  'sectionHistory.reason_low_support_end',
  'sectionHistory.reason_low_support_both',
  'sectionHistory.reason_trim_start',
  'sectionHistory.reason_trim_end',
  'sectionHistory.reason_trim_both',
  'sectionHistory.reason_seam_clip_start',
  'sectionHistory.reason_seam_clip_end',
  'sectionHistory.reason_seam_clip_both',
  'sectionHistory.reason_pass_end_start',
  'sectionHistory.reason_pass_end_end',
  'sectionHistory.reason_pass_end_both',
  // `navigation.${item.key}` in BottomTabBar.tsx, over MENU_ITEMS.
  'navigation.feed',
  'navigation.fitness',
  'navigation.map',
  'navigation.insights',
  'navigation.health',
  'navigation.settingsTab',
  // `settings.${themePreference}` in settings.tsx.
  'settings.light',
  'settings.dark',
  'settings.system',
  // `settings.${mapPreferences.defaultStyle}` and `settings.terrain3D${mode}`,
  // both in settings.tsx.
  'settings.satellite',
  'settings.terrain3DOff',
  'settings.terrain3DAlways',
  // `connectPage.recordings.next.${status}` in web/connect/pages/Recording.tsx, over the upload statuses.
  'connectPage.recordings.next.localOnly',
  'connectPage.recordings.next.pending',
  'connectPage.recordings.next.uploading',
  'connectPage.recordings.next.uploaded',
  'connectPage.recordings.next.failed',
  'connectPage.recordings.next.permissionBlocked',
  // `connectPage.sections.range_${entry.id}` in SectionDetailPage.tsx, over RANGES.
  'connectPage.sections.range_90d',
  'connectPage.sections.range_1y',
  'connectPage.sections.range_all',
  // `maps.keyBy.${colour.stream}` in web/connect/map/ActivityMap.tsx, over TrackColour's streams.
  'maps.keyBy.power',
  'maps.keyBy.heartrate',
  'maps.keyBy.speed',
  'maps.keyBy.grade',
  // `connectPage.sections.${row.direction}` in SectionDetailPage.tsx, over Direction.
  'connectPage.sections.forward',
  'connectPage.sections.reverse',
  // `connectPage.insights.category.${group.category}` in InsightsPane.tsx, over InsightCategory.
  'connectPage.insights.category.section_pr',
  'connectPage.insights.category.section_trend',
  'connectPage.insights.category.route',
  'connectPage.insights.category.stale_pr',
  'connectPage.insights.category.fitness_milestone',
  'connectPage.insights.category.period_comparison',
  'connectPage.insights.category.strength_progression',
  'connectPage.insights.category.strength_balance',
  'connectPage.insights.category.hrv_trend',
  'connectPage.insights.category.efficiency_trend',
  'connectPage.insights.category.section_changed',
  // `connectPage.calendar.category.${event.category}` in Calendar.tsx, over FfiPlannedCategory.
  'connectPage.calendar.category.workout',
  'connectPage.calendar.category.race',
  'connectPage.calendar.category.note',
  'connectPage.calendar.category.target',
  'connectPage.calendar.category.season',
  'connectPage.calendar.category.other',
  // `label()` in DetailPanels.tsx prefixes these literals.
  'connectPage.panels.years',
  'connectPage.panels.year',
  'connectPage.panels.passes',
  'connectPage.panels.activities',
  'connectPage.panels.bestTime',
  'connectPage.panels.record',
  'connectPage.panels.splits',
  'connectPage.panels.splitRange',
  'connectPage.panels.median',
  'connectPage.panels.spread',
  'connectPage.panels.movesWith',
  'connectPage.panels.variable',
  'connectPage.panels.correlation',
  'connectPage.panels.pairs',
  'connectPage.panels.efficiency',
  'connectPage.panels.hrChange',
  'connectPage.panels.efforts',
  'connectPage.panels.experimental',
  // `connectPage.volume.bucket.${value}` in web/connect/pages/Volume.tsx, over BUCKETS in web/connect/volume.ts.
  'connectPage.volume.bucket.week',
  'connectPage.volume.bucket.month',
  'connectPage.volume.bucket.year',
  // `connectPage.volume.view.${value}` in web/connect/pages/Volume.tsx, over VIEWS in web/connect/volume.ts.
  'connectPage.volume.view.bars',
  'connectPage.volume.view.cumulative',
  // `connectPage.libraryStatus.columns.${name}` in web/connect/settingsParts.tsx, over its column list.
  'connectPage.libraryStatus.columns.job',
  'connectPage.libraryStatus.columns.finished',
  'connectPage.libraryStatus.columns.outcome',
  'connectPage.libraryStatus.columns.handled',
  'connectPage.libraryStatus.columns.added',
  'connectPage.libraryStatus.columns.changed',
  'connectPage.libraryStatus.columns.retired',
  'connectPage.libraryStatus.columns.failed',
  // `connectPage.families.${family}` in web/connect/pages/RoutesPage.tsx, over ROUTE_FAMILIES in web/connect/routesList.ts.
  'connectPage.families.swim',
  // `activityDetail.zones.${kind}` in src/features/activity/components/ActivityChartsSection.tsx.
  'activityDetail.zones.previewHeartRate',
  'activityDetail.zones.previewPower',
  // `recording.fieldGroups.${group.key}` in src/app/sheets/field-picker.tsx, over DATA_FIELD_GROUPS in src/features/recording/lib/dataFields.ts.
  'recording.fieldGroups.speedAndPace',
  'recording.fieldGroups.body',
  'recording.fieldGroups.power',
  'recording.fieldGroups.distanceAndClimbing',
  'recording.fieldGroups.timeAndLaps',
  // `garminWatch.stage.${STAGE_KEYS[status.stage]}` in GarminWatchPage.tsx, over FfiWatchStage.
  'garminWatch.stage.garminConnectMissing',
  'garminWatch.stage.garminConnectNotAnswering',
  'garminWatch.stage.starting',
  'garminWatch.stage.noWatch',
  'garminWatch.stage.fieldNotInstalled',
  'garminWatch.stage.fieldNotOpen',
  'garminWatch.stage.openNoLift',
  'garminWatch.stage.planOnItsWay',
  'garminWatch.stage.planOnWatch',
  'garminWatch.stage.watchGone',
  'garminWatch.stage.fieldNeedsUpdate',
  // `garminWatch.settings.${key}` in WatchSettingsCard.tsx, over its three keys.
  'garminWatch.settings.show_sections',
  'garminWatch.settings.buzz_finish',
  'garminWatch.settings.buzz_rest',
  // `garminWatch.action.${actionKey}` in GarminWatchPage.tsx, over actionLabelKey's three labels.
  'garminWatch.action.sendPlanAgain',
  'garminWatch.action.tryAgain',
  'garminWatch.action.nearby',
  // `garminWatch.field.${key}` in GarminWatchPage.tsx, over its two data fields.
  'garminWatch.field.lift',
  'garminWatch.field.sets',
  // `garminWatch.steps.${step}` in GarminWatchPage.tsx, over the four steps of adding the screens.
  'garminWatch.steps.one',
  'garminWatch.steps.two',
  'garminWatch.steps.three',
  'garminWatch.steps.four',
  // `garminWatch.test.${result.kind}` in GarminWatchPage.tsx, over the test results without an answer.
  'garminWatch.test.silent',
  'garminWatch.test.failed',
  'garminWatch.test.noWatch',
  'garminWatch.test.unavailable',
  // `garminWatch.history.states.${e.state}` and `garminWatch.history.results.${e.result}` in GarminWatchPage.tsx.
  'garminWatch.history.states.unavailable',
  'garminWatch.history.states.stopped',
  'garminWatch.history.states.starting',
  'garminWatch.history.states.noWatch',
  'garminWatch.history.states.connected',
  'garminWatch.history.results.sent',
  'garminWatch.history.results.failed',
  'garminWatch.history.results.noWatch',
  'garminWatch.history.results.unavailable',
  // `strength.watch.sheet.stage.${WATCH_STAGE_KEY[...]}` in StrengthWatchSheet.tsx and StrengthLiveHeader.tsx, over FfiWatchStage.
  'strength.watch.sheet.stage.garminConnectMissing',
  'strength.watch.sheet.stage.garminConnectNotAnswering',
  'strength.watch.sheet.stage.starting',
  'strength.watch.sheet.stage.noWatch',
  'strength.watch.sheet.stage.fieldNotInstalled',
  'strength.watch.sheet.stage.fieldNotOpen',
  'strength.watch.sheet.stage.openNoLift',
  'strength.watch.sheet.stage.planOnItsWay',
  'strength.watch.sheet.stage.planOnWatch',
  'strength.watch.sheet.stage.watchGone',
  'strength.watch.sheet.stage.fieldNeedsUpdate',
  // `strength.watch.sheet.plan.${planKey(...)}` in StrengthWatchSheet.tsx, over the four plan states.
  'strength.watch.sheet.plan.onWatch',
  'strength.watch.sheet.plan.onItsWay',
  'strength.watch.sheet.plan.notSent',
  'strength.watch.sheet.plan.noLift',
  // `strength.watch.sheet.action.${actionKey}` in StrengthWatchSheet.tsx, over ACTION_KEY.
  'strength.watch.sheet.action.sendPlanAgain',
  'strength.watch.sheet.action.tryAgain',
  'strength.watch.sheet.action.allowNearby',
  'strength.watch.sheet.action.howToAddScreens',
  // `appLock.settings.ask.${choice.id}` in AppLockSection.tsx, over its four choices.
  'appLock.settings.ask.every',
  'appLock.settings.ask.1m',
  'appLock.settings.ask.5m',
  'appLock.settings.ask.15m',
  // `activity.provenance.part.${held.part}` in ActivityProvenance.tsx, over the parts a held value names.
  'activity.provenance.part.track',
  'activity.provenance.part.series',
  'activity.provenance.part.laps',
  'activity.provenance.part.figures',
  'activity.provenance.part.zones',
  'activity.provenance.part.strength',
  'activity.provenance.part.body',
  // `whatsNew.v050.changes${name}Label` and `...Caption` in whatsNew/ChangesSlide.tsx, over ROWS_050's eleven names.
  'whatsNew.v050.changesBackupLabel',
  'whatsNew.v050.changesBackupCaption',
  'whatsNew.v050.changesFilesLabel',
  'whatsNew.v050.changesFilesCaption',
  'whatsNew.v050.changesElevationLabel',
  'whatsNew.v050.changesElevationCaption',
  'whatsNew.v050.changesClimbLabel',
  'whatsNew.v050.changesClimbCaption',
  'whatsNew.v050.changesPassesLabel',
  'whatsNew.v050.changesPassesCaption',
  'whatsNew.v050.changesNotificationsLabel',
  'whatsNew.v050.changesNotificationsCaption',
  'whatsNew.v050.changesCalendarLabel',
  'whatsNew.v050.changesCalendarCaption',
  'whatsNew.v050.changesFiguresLabel',
  'whatsNew.v050.changesFiguresCaption',
  'whatsNew.v050.changesEfficiencyLabel',
  'whatsNew.v050.changesEfficiencyCaption',
  'whatsNew.v050.changesGoneLabel',
  'whatsNew.v050.changesGoneCaption',
  'whatsNew.v050.changesAccountLabel',
  'whatsNew.v050.changesAccountCaption',
  // `activityDetail.edit.changes.fields.${change.field}` in activityEdit.ts, over the editable fields.
  'activityDetail.edit.changes.fields.name',
  'activityDetail.edit.changes.fields.sport',
  'activityDetail.edit.changes.fields.description',
  'activityDetail.edit.changes.fields.rpe',
  // `backgroundJobs.log.filter.${listed}` in LibraryLog.tsx, over FILTERS.
  'backgroundJobs.log.filter.all',
  'backgroundJobs.log.filter.sections',
  'backgroundJobs.log.filter.routes',
  'backgroundJobs.log.filter.activities',
  'backgroundJobs.log.filter.downloads',
  'backgroundJobs.log.filter.backups',
  'backgroundJobs.log.filter.problems',
  // `garminWatch.sport.${key}`, `garminWatch.sportSteps.${key}.${step}` and `garminWatch.stage.${...}` in GarminWatchPage.tsx.
  'garminWatch.sport.strength',
  'garminWatch.sport.run',
  'garminWatch.sportSteps.strength.one',
  'garminWatch.sportSteps.strength.two',
  'garminWatch.sportSteps.strength.three',
  'garminWatch.sportSteps.strength.four',
  'garminWatch.sportSteps.run.one',
  'garminWatch.sportSteps.run.two',
  'garminWatch.sportSteps.run.three',
  'garminWatch.sportSteps.run.four',
  'garminWatch.stage.connected',
  // `garminWatch.watchPlan.state.${STATE_KEYS[row.state]}` in WatchPlanCard.tsx.
  'garminWatch.watchPlan.state.confirmed',
  'garminWatch.watchPlan.state.newerWaits',
  'garminWatch.watchPlan.state.sentNotConfirmed',
  'garminWatch.watchPlan.state.notSent',
  // The watch import page's line and action words, named from the page's state.
  'watchImport.line.preparing',
  'watchImport.line.preparingSlow',
  'watchImport.line.needsTap',
  'watchImport.line.busy',
  'watchImport.line.ready',
  'watchImport.line.reading',
  'watchImport.line.finished',
  'watchImport.line.stalled',
  'watchImport.line.unsupported',
  'watchImport.line.off',
  'watchImport.action.connect',
  'watchImport.action.read',
  'watchImport.action.cancel',
  'watchImport.action.turnOn',
  // Held for the readers the watch, strength and threshold screens are adding.
  'connectPage.activity.sectionChanges',
  'garminWatch.testTitle',
  'metrics.cs',
  'strength.recorder.backToWorkout',
];

// Read from libraryStatus.ts, so a new step, job, outcome or hold is added once.
const LIBRARY_STATUS_SOURCE = 'web/connect/libraryStatus.ts';
const LIBRARY_STATUS_SETS = { step: 'STEPS', job: 'JOBS', outcome: 'OUTCOMES', hold: 'HOLDS' };

function libraryStatusKeys(sources) {
  const text = sources.get(LIBRARY_STATUS_SOURCE) ?? '';
  return Object.entries(LIBRARY_STATUS_SETS).flatMap(([group, name]) => {
    const body = new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]`).exec(text)?.[1] ?? '';
    return [...body.matchAll(/'([^']+)'/g)].map(
      ([, id]) => `connectPage.libraryStatus.${group}.${id}`
    );
  });
}

// A cardinal form, or an ordinal one (`_ordinal_one`) that `ordinal: true` selects.
const PLURAL_SUFFIX = /(?:_ordinal)?_(zero|one|two|few|many|other)$/;

function leafKeys(obj, prefix = '') {
  const keys = [];
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value))
      keys.push(...leafKeys(value, full));
    else keys.push(full);
  }
  return keys;
}

// Every key in the reference locale is reached, by its full dotted path in
// the source or by a template prefix built at runtime from a last segment the
// sweep cannot see. The connect page reads the same bundles from
// `web/connect/`, so its source counts too. A new orphan fails here, in all
// locales at once.
export default {
  catches: 'a locale key with no reader, left in all locales after the feature that used it went',
  pathspec: ['src', 'web/connect'],
  check(sources) {
    const reference = sources.get(REFERENCE_LOCALE);
    if (reference === undefined) return [`${REFERENCE_LOCALE}  is not tracked`];
    const tokens = new Set();
    for (const [file, text] of sources) {
      // The prebuild plugins read keys by full path too, for the text the
      // native targets compile in.
      const reader = /\.tsx?$/.test(file) || /^src\/plugins\/[^/]+\.js$/.test(file);
      if (!reader || TESTS.test(file)) continue;
      if (file.startsWith('src/i18n/locales/') || file === 'src/i18n/types.ts') continue;
      for (const token of text.match(/[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+/g) ?? []) tokens.add(token);
    }
    const closed = [...DYNAMIC_KEYS, ...libraryStatusKeys(sources)];
    const reached = (key) =>
      tokens.has(key) ||
      closed.includes(key) ||
      DYNAMIC_PREFIXES.some((prefix) => key.startsWith(prefix));
    return leafKeys(JSON.parse(reference)).filter((key) => {
      if (reached(key)) return false;
      const base = key.replace(PLURAL_SUFFIX, '').replace(/_ordinal$/, '');
      return base === key || !reached(base);
    });
  },
  fix: 'delete the key from every locale, or list its prefix or exact keys in scripts/lib/sourceRules/unused-i18n-keys.mjs when the runtime builds it',
};
