//! The smallest ask each method accepts.
//!
//! The engine parses an ask with serde (`params` in `handlers.rs`), so serde's
//! rules say which fields of a method's ask it refuses to miss: those with no
//! `Option`, no `default` on the field and no `default` on the record. The
//! example here holds exactly those fields and no others. `methods_json` writes
//! it as the row's `example`, and the published schema marks as required the
//! fields the example names, so a client is told to send what the phone needs
//! and no more. A test pins each example against the record it is parsed into:
//! the example is accepted, and without any one of its fields it is refused as
//! missing that field.

use super::*;

/// The smallest ask `method` accepts, as JSON text, or `None` for a name that
/// is not a method.
pub(super) fn example(method: &str) -> Option<&'static str> {
    Some(match method {
        "link.hello" => r#"{"protocol":3,"page":"test page"}"#,
        "link.unlink" => "{}",
        "sync.changes" => "{}",
        "feed.page" => "{}",
        "feed.totals" => "{}",
        "feed.labelTotals" => "{}",
        "labels.list" => "{}",
        "feed.summary" => r#"{"nowWallSeconds":1737050000}"#,
        "feed.sparklines" => r#"{"days":30}"#,
        "feed.highlights" => r#"{"ids":["i1"]}"#,
        "feed.filterBounds" => "{}",
        "activity.summary" => r#"{"id":"i1"}"#,
        "activity.preview" => r#"{"id":"r1"}"#,
        "activity.detail" => r#"{"id":"i1"}"#,
        "activity.record" => r#"{"id":"i1"}"#,
        "activity.streams" => r#"{"id":"i1","types":["time","watts"]}"#,
        "activity.range" => r#"{"id":"i1","from":0,"to":10}"#,
        "activity.neighbours" => r#"{"id":"i1"}"#,
        "activity.intervals" => r#"{"id":"i1"}"#,
        "activity.sections" => r#"{"id":"i1"}"#,
        "activity.exerciseSets" => r#"{"id":"i1"}"#,
        "insights.data" => {
            r#"{"currentStart":0,"currentEnd":1737050000,"prevStart":0,"prevEnd":0,"chronicStart":0,"todayStart":1737000000,"includeSections":true,"rankedLimit":50,"historyLimit":20,"activeWindowDays":90,"efficiencyPerSport":5,"efficiencyMinHrChangeBpm":1,"efficiencyLimit":2,"efficiencyMinEfforts":1,"strengthMonth":{"startTs":1734630000,"endTs":1737050000},"strengthWeeks":[],"wellnessOldest":"2025-01-01","wellnessNewest":"2025-01-31","hrvWindowDays":7,"sectionChangeWindowDays":14,"staleThresholdDays":30,"staleMinGainPercent":3.0,"staleMaxOpportunities":3,"staleMinTraversals":1,"recentPrWindowDays":7,"recentPrMinOutings":3}"#
        }
        "insights.plannedEvents" => r#"{"oldestTs":0,"newestTs":86400}"#,
        "calendar.screen" => {
            r#"{"oldest":"2026-06-01","newest":"2026-06-30","nowWallSeconds":1780000000,"grain":"days"}"#
        }
        "insights.workoutSections" => r#"{"sportType":"Ride","limit":5}"#,
        "routes.screen" => "{}",
        "route.detail" => r#"{"id":"g1"}"#,
        "route.performance" => r#"{"id":"g1","timeRangeDays":365}"#,
        "route.series" => {
            r#"{"id":"g1","laps":[{"activityId":"r1","startIndex":0}],"series":["speed","heartRate"]}"#
        }
        "route.attempts" => r#"{"id":"g1"}"#,
        "route.standing" => r#"{"id":"g1","timeRangeDays":365}"#,
        "section.detail" => r#"{"id":"s1"}"#,
        "section.performance" => r#"{"id":"s1","timeRangeDays":365}"#,
        "section.series" => r#"{"id":"s1","laps":[],"series":["power","cadence"]}"#,
        "section.standing" => r#"{"id":"s1","timeRangeDays":365}"#,
        "section.history" => r#"{"id":"s1"}"#,
        "section.extensionTrack" => r#"{"id":"i1"}"#,
        "section.excluded" => r#"{"id":"s1"}"#,
        "sections.retired" => "{}",
        "sections.names" => "{}",
        "fitness.screen" => {
            r#"{"windows":{"heatmapFirstDay":"2025-01-01","heatmapLastDay":"2025-12-31","months":{"startTs":0,"endTs":86400},"nowWallSeconds":86400}}"#
        }
        "fitness.wellness" => r#"{"oldest":"2026-01-01","newest":"2026-01-31"}"#,
        "fitness.loads" => r#"{"startTs":0,"endTs":86400}"#,
        "fitness.periods" => {
            r#"{"current":{"startTs":86400,"endTs":172800},"previous":{"startTs":0,"endTs":86399}}"#
        }
        "fitness.totals" => r#"{"endTs":86400,"bucket":"week","sportFamilies":[]}"#,
        "fitness.activities" => r#"{"startTs":0,"endTs":86400}"#,
        "fitness.zones" => r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":86400}"#,
        "fitness.zoneSeries" => {
            r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":86400,"bucket":"week"}"#
        }
        "fitness.powerCurve" => r#"{"sport":"Ride","days":42}"#,
        "fitness.paceCurve" => r#"{"sport":"Run","days":42}"#,
        "fitness.hrCurve" => r#"{"sport":"Ride","days":42}"#,
        "fitness.curveSet" => r#"{"kind":"power","sport":"Ride","windows":[{"days":42}]}"#,
        "compare.series" => r#"{"ids":["i1","i2"],"axis":"time","types":["watts"]}"#,
        "compare.curves" => r#"{"ids":["i1","i2"],"kind":"power"}"#,
        "fitness.bestEfforts" => r#"{"days":42}"#,
        "strength.screen" => r#"{"nowWallSeconds":1737050000,"periodDays":30}"#,
        "strength.exercise" => r#"{"exerciseCategory":7}"#,
        "strength.exercises" => "{}",
        "strength.muscle" => r#"{"activityId":"s1","muscleSlug":"chest"}"#,
        "strength.picker" => r#"{"nowWallSeconds":1737050000}"#,
        "strength.lastTime" => r#"{"category":7,"nowWallSeconds":1737050000}"#,
        "strength.groups" => r#"{"nowWallSeconds":1737050000}"#,
        "strength.workouts" => "{}",
        "strength.workout" => r#"{"id":"saved-1"}"#,
        "strength.equipment" => "{}",
        "strength.readSession" => r#"{"text":"","fileName":"a.csv"}"#,
        "strength.live" => "{}",
        "recordings.list" => "{}",
        "recordings.get" => r#"{"id":"b1"}"#,
        "map.screen" => r#"{"startDate":0,"endDate":2000000000,"distanceBand":"all"}"#,
        "geo.routeLines" => "{}",
        "geo.tracks" => r#"{"startDate":0,"endDate":2000000000,"distanceBand":"all","limit":50}"#,
        "geo.track" => r#"{"id":"i1"}"#,
        "export.activityGpx" => r#"{"id":"i1"}"#,
        "export.activityFit" => r#"{"id":"i1"}"#,
        "export.activityOriginalFit" => r#"{"id":"i1"}"#,
        "export.strengthJson" => r#"{"id":"i1"}"#,
        "export.strengthCsv" => r#"{"id":"i1"}"#,
        "export.strengthWorkout" => r#"{"id":"saved-1","form":"json"}"#,
        "export.routeGpx" => r#"{"id":"g1"}"#,
        "export.routeFit" => r#"{"id":"g1"}"#,
        "export.sectionGpx" => r#"{"id":"s1"}"#,
        "export.sectionFit" => r#"{"id":"s1"}"#,
        "geo.activityOverlay" => r#"{"id":"i1"}"#,
        "geo.sections" => "{}",
        "geo.route" => r#"{"groupId":"g1"}"#,
        "geo.routeLatest" => r#"{"groupId":"g1"}"#,
        "geo.routeAttempts" => r#"{"groupId":"g1"}"#,
        "geo.section" => r#"{"sectionId":"s1"}"#,
        "geo.sectionVersion" => r#"{"sectionId":"s1","version":1}"#,
        "geo.sectionPasses" => r#"{"sectionId":"s1"}"#,
        "nearby.places" => r#"{"latitude":46.0,"longitude":7.0,"sport":"Ride"}"#,
        "heatmap.tile" => r#"{"z":3,"x":1,"y":2,"base":"dark"}"#,
        "heatmap.progress" => "{}",
        "heatmap.underPoint" => r#"{"latitude":46.2,"longitude":7.35,"zoom":14}"#,
        "settings.get" => r#"{"keys":["veloq-unit-preference"]}"#,
        "settings.profile" => "{}",
        "settings.preferences" => "{}",
        "settings.thresholds" => "{}",
        "settings.thresholdHistory" => "{}",
        "status.jobsList" => "{}",
        "status.cache" => "{}",
        "status.library" => "{}",
        "status.backup" => "{}",
        "status.linkedDevices" => "{}",
        "status.connections" => "{}",
        "status.coverage" => "{}",
        "status.sync" => "{}",
        "section.rename" => r#"{"id":"s_a","name":"Col"}"#,
        "section.removeName" => r#"{"intentId":"n1"}"#,
        "section.setLift" => r#"{"id":"s1","isLift":true}"#,
        "section.accept" => r#"{"id":"s1"}"#,
        "section.acceptMany" => r#"{"ids":["s2"]}"#,
        "section.acceptAll" => "{}",
        "section.unaccept" => r#"{"ids":["s1"]}"#,
        "section.enable" => r#"{"id":"s1"}"#,
        "section.disable" => r#"{"id":"s1"}"#,
        "section.setEnabledMany" => r#"{"ids":["s2"],"enabled":false}"#,
        "section.delete" => r#"{"id":"s1"}"#,
        "section.excludeActivity" => r#"{"id":"s1","activityId":"r1"}"#,
        "section.includeActivity" => r#"{"id":"s1","activityId":"r1"}"#,
        "section.excludeLap" => r#"{"id":"s1","activityId":"r1","startIndex":0}"#,
        "section.includeLap" => r#"{"id":"s1","activityId":"r1","startIndex":0}"#,
        "section.editBounds" => r#"{"id":"s1","edit":"expand"}"#,
        "section.boundsPreview" => r#"{"id":"s1","edit":"expand"}"#,
        "section.create" => r#"{"activityId":"r1","startIndex":5,"endIndex":20,"sport":"Ride"}"#,
        "section.mergePreview" => r#"{"primaryId":"s1","secondaryId":"s2"}"#,
        "section.merge" => r#"{"primaryId":"s1","secondaryId":"s2"}"#,
        "section.restore" => r#"{"id":"s1"}"#,
        "route.rename" => r#"{"id":"g1","name":"Valley loop"}"#,
        "route.excludeActivity" => r#"{"id":"g1","activityId":"r1"}"#,
        "route.includeActivity" => r#"{"id":"g1","activityId":"r1"}"#,
        "route.setReference" => r#"{"id":"g1","activityId":"r2"}"#,
        "route.resetReference" => r#"{"id":"g1"}"#,
        "heatmap.setHidden" => r#"{"activityId":"r1","hidden":true}"#,
        "heatmap.setHiddenMany" => r#"{"activityIds":["r1","r2"],"hidden":true}"#,
        "activity.setEdit" => r#"{"activityId":"r1","edit":{}}"#,
        "activity.setLabels" => r#"{"activityIds":["r1","r2"]}"#,
        "labels.rename" => r#"{"from":"gravel","to":"dirt"}"#,
        "labels.remove" => r#"{"label":"gravel"}"#,
        "activity.readyMany" => r#"{"activityIds":["r1","r2"]}"#,
        "activity.stopReadyMany" => "{}",
        "detection.settings" => "{}",
        "detection.setEnabled" => r#"{"enabled":false}"#,
        "detection.setStrictness" => r#"{"minMatchPct":60.0,"endpointThreshold":200.0}"#,
        "detection.setSectionConfig" => {
            r#"{"proximityThreshold":200.0,"minSectionLength":150.0,"maxSectionLength":200000.0,"minActivities":2,"divergenceThreshold":0.15}"#
        }
        "detection.previewAreas" => r#"{"limit":3}"#,
        "detection.previewCurrent" => r#"{"lat":46.2,"lng":7.35}"#,
        "detection.previewProgress" => "{}",
        "detection.previewTake" => "{}",
        "detection.groupingPreview" => {
            r#"{"strictness":{"minMatchPct":60.0,"endpointThreshold":200.0}}"#
        }
        "detection.previewStart" => {
            r#"{"lat":46.2,"lng":7.35,"config":{"proximityThreshold":200.0,"minSectionLength":150.0,"maxSectionLength":200000.0,"minActivities":2,"divergenceThreshold":0.15}}"#
        }
        "detection.previewCancel" => "{}",
        "settings.set" => r#"{"key":"veloq-theme-preference","value":"dark"}"#,
        "calendar.fetchWindow" => r#"{"oldest":"2026-06-01","newest":"2026-06-30"}"#,
        "calendar.weekAdd" => r#"{"draft":{"week":"2026-06-01","sport":"Run"}}"#,
        "calendar.weekEdit" => r#"{"id":"line-1","draft":{"week":"2026-06-01","sport":"Run"}}"#,
        "calendar.weekMove" => r#"{"id":"line-1","days":1}"#,
        "calendar.weekRemove" => r#"{"id":"line-1"}"#,
        "calendar.weekFillPreview" => r#"{"week":"2026-06-08","fromWeek":"2026-06-01"}"#,
        "calendar.weekFillAccept" => r#"{"week":"2026-06-08","drafts":[]}"#,
        "strength.saveWorkout" => r#"{"name":"Push"}"#,
        "strength.importSession" => r#"{"text":"","fileName":"a.csv"}"#,
        "strength.renameWorkout" => r#"{"id":"saved-1","name":"Pull"}"#,
        "strength.deleteWorkout" => r#"{"id":"saved-1"}"#,
        "strength.restoreWorkout" => r#"{"id":"saved-1","name":"Push","createdAt":1737050000.0}"#,
        "strength.setEquipment" => "{}",
        "strength.liveEdit" => r#"{"edit":{"kind":"begin"}}"#,
        "strength.correctSets" => r#"{"activityId":"watch-1","setOrders":[0],"category":28}"#,
        "strength.revertSets" => r#"{"activityId":"watch-1","setOrders":[0]}"#,
        "views.list" => "{}",
        "views.save" => r##"{"name":"Season","address":"#/fitness"}"##,
        "views.rename" => r#"{"id":"view-1","name":"Year"}"#,
        "views.reorder" => r#"{"ids":["view-1"]}"#,
        "views.remove" => r#"{"id":"view-1"}"#,
        "import.begin" => {
            r#"{"name":"rides.zip","size":1,"sha256":"abababababababababababababababababababababababababababababababab"}"#
        }
        "import.check" => r#"{"sha256s":[]}"#,
        "import.commit" => r#"{"importId":1}"#,
        "import.entries" => r#"{"importId":1,"filter":{"kind":"new"},"offset":0,"limit":10}"#,
        "import.summary" => r#"{"importId":1}"#,
        "import.result" => "{}",
        "import.resultPage" => r#"{"filter":"stored","offset":0,"limit":10}"#,
        "import.confirm" => r#"{"importId":1}"#,
        "import.cancel" => r#"{"importId":1}"#,
        "import.stop" => "{}",
        "export.begin" => r#"{"form":"decrypted"}"#,
        "export.estimate" => r#"{"form":"decrypted"}"#,
        "export.status" => r#"{"exportId":"e1"}"#,
        "export.read" => r#"{"exportId":"e1","offset":0,"length":1}"#,
        "export.done" => r#"{"exportId":"e1"}"#,
        "import.status" => r#"{"importId":1}"#,
        "garmin.connectKey" => r#"{"key":"example-key"}"#,
        "garmin.disconnect" => "{}",
        "garmin.state" => "{}",
        _ => return None,
    })
}

/// A record a method's ask holds in one of its fields, by the name the schema gives it, with the
/// smallest value the record accepts. A record that an answer also carries is listed too, and the
/// schema reads this table only for one that no answer carries, since an answer writes every
/// field of it.
macro_rules! asked_records {
    ($($name:literal => $record:ty => $example:expr),* $(,)?) => {
        /// The records nested in asks, by name, with their smallest value.
        pub(super) const ASKED_RECORDS: &[(&str, &str)] = &[$(($name, $example)),*];

        /// Parse `ask` as the nested record `name`, the way a handler would.
        #[cfg(test)]
        pub(super) fn parse_asked_record(name: &str, ask: Value) -> Result<(), String> {
            match name {
                $($name => serde_json::from_value::<$record>(ask)
                    .map(drop)
                    .map_err(|error| error.to_string()),)*
                _ => Err(format!("no nested record named {name}")),
            }
        }
    };
}

asked_records! {
    "FfiActivityEdit" => crate::persistence::activity_edits::ActivityEdit => "{}",
    "FfiActivityColumnPair" => FfiActivityColumnPair => r#"{"x":"distance","y":"movingTime"}"#,
    "FfiFeedFigureRange" => crate::FfiFeedFigureRange => r#"{"figure":"climb"}"#,
    "FfiFeedFilters" => crate::FfiFeedFilters => r#"{"figures":[],"sports":[],"devices":[],"flags":[]}"#,
    "FfiFeedFlagFilter" => crate::FfiFeedFlagFilter => r#"{"flag":"indoor","wanted":true}"#,
    "FfiFeedSort" => crate::FfiFeedSort => r#"{"key":"date","descending":true}"#,
    "FfiFitnessScreenWindows" => crate::FfiFitnessScreenWindows => r#"{"heatmapFirstDay":"2025-01-01","heatmapLastDay":"2025-12-31","months":{"startTs":0,"endTs":86400},"nowWallSeconds":86400}"#,
    "FfiImportFilter" => crate::ffi_types::FfiImportFilter => r#"{"kind":"new"}"#,
    "FfiLinkBar" => FfiLinkBar => r#"{"kind":"barbell","weight":20,"count":1}"#,
    "FfiLinkClient" => FfiLinkClient => r#"{"kind":"web"}"#,
    "FfiLinkCurveWindowAsk" => crate::remote::curve_set::FfiLinkCurveWindowAsk => r#"{"days":42}"#,
    "FfiLinkDraftExercise" => FfiLinkDraftExercise => r#"{"category":7}"#,
    "FfiLinkDraftGroup" => FfiLinkDraftGroup => r#"{"groupNo":1}"#,
    "FfiLinkDraftSet" => FfiLinkDraftSet => "{}",
    "FfiLinkFixedPiece" => FfiLinkFixedPiece => r#"{"kind":"dumbbell","weight":10,"count":2}"#,
    "FfiLinkPeriodWindow" => FfiLinkPeriodWindow => r#"{"startTs":0,"endTs":86400}"#,
    "FfiLinkPlate" => FfiLinkPlate => r#"{"weight":5,"count":2}"#,
    "FfiLinkSeriesLap" => FfiLinkSeriesLap => r#"{"activityId":"r1","startIndex":0}"#,
    "FfiLiveEdit" => crate::FfiLiveEdit => r#"{"kind":"begin"}"#,
    "FfiRouteFilters" => crate::FfiRouteFilters => "{}",
    "FfiSectionFilters" => crate::FfiSectionFilters => "{}",
    "FfiTimestampRange" => crate::FfiTimestampRange => r#"{"startTs":0,"endTs":86400}"#,
    "FfiWeekPlanDraft" => crate::persistence::week_plan::WeekPlanDraft => r#"{"week":"2026-06-01","sport":"Run"}"#,
}
