//! Scenario: a screen read starts carrying a whole catalogue, a polyline per
//! row or a list that grows with the library, or starts allocating per
//! activity while returning the same answer. The statement and step gates
//! pass, because neither sees what the read hands across the FFI or builds
//! on the way, and the JavaScript thread pays for every byte it lifts.
//!
//! Expected behaviour: each read is lowered exactly as UniFFI hands it over,
//! field by field, against a library of 60 activities and one of 180. A read
//! about one item lowers the same bytes from both. A read that lists the
//! library lowers the same bytes per row it returns, within a margin, in every
//! top-level field. Allocations follow the same rule on the calling thread.
//! SQLite's virtual machine steps follow the same rule, so a scan inside SQLite
//! fails where an allocation count would not see it. The library holds retired
//! sections, sections without a name and tracks with device elevation and a
//! clock, so a read that works those out for every row shows.
//!
//! A second case stores one activity and regroups, detects, applies and ranks,
//! against both libraries: the peak live memory of one new activity, on every
//! thread, does not grow with the library, nor do the rows it writes on the
//! caller's connection, and its steps there grow no faster than the library
//! does. The ranking reads on a connection of its own, never on that one.
//!
//! Ratios gate, so a new field moves the absolute numbers without failing;
//! the absolute bytes are printed as a table only.
//!
//! Run: `cargo test --test screen_read_bytes -p veloqrs -- --nocapture`

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::atomic::{AtomicIsize, AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard};

use tracematch::GpsPoint;
use veloqrs::ffi::{FfiRoutesStatusData, get_routes_status_data};
use veloqrs::fit::FitExerciseSet;
use veloqrs::persistence::PersistentEngineStats;
use veloqrs::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_job_run,
};
use veloqrs::persistence::sections::locked_rank_passes;
use veloqrs::persistence::source_kind::SourceKind;
use veloqrs::persistence::wellness::WellnessRow;
use veloqrs::sections::CreateSectionParams;
use veloqrs::{
    ActivityMetrics, FfiAccountScreenData, FfiActivityBodiesQuery, FfiActivityDetailData,
    FfiBackupScreenData, FfiBestEffortsData, FfiCacheScreenData, FfiCalendarGrain,
    FfiCalendarScreen, FfiCalendarScreenAsk, FfiExerciseDetailData, FfiExercisePickerData,
    FfiFeedCardsPage, FfiFeedFilterBounds, FfiFitnessScreenData, FfiFitnessScreenWindows,
    FfiInsightsData, FfiInsightsParams, FfiJobDetail, FfiJobRunDetail, FfiJobsListData,
    FfiMapScreenData, FfiRecordScreenData, FfiRetiredMapData, FfiRouteDetailData,
    FfiRoutesScreenData, FfiRoutesScreenQuery, FfiSectionDetailData, FfiSectionPerformanceData,
    FfiSportFamily, FfiStartupData, FfiThresholdsScreenData, FfiTimestampRange,
    FfiWidgetSnapshotData, PersistentEngine, UniFfiTag,
};

// ------------------------------------------------------------ allocator

// Counted per thread, so the tests of this file running in parallel do not
// count each other. Const-initialised and Drop-free, so the counter never
// allocates itself.
thread_local! {
    static ALLOCATIONS: Cell<usize> = const { Cell::new(0) };
    static ALLOCATED_BYTES: Cell<usize> = const { Cell::new(0) };
}

// Live and peak bytes on every thread, for the case whose work leaves the
// calling thread. Only meaningful while no other test allocates, which
// `exclusive` holds.
static LIVE_BYTES: AtomicIsize = AtomicIsize::new(0);
static PEAK_BYTES: AtomicIsize = AtomicIsize::new(0);

fn record(bytes: usize) {
    let _ = ALLOCATIONS.try_with(|n| n.set(n.get() + 1));
    let _ = ALLOCATED_BYTES.try_with(|n| n.set(n.get() + bytes));
    grow(bytes as isize);
}

fn grow(delta: isize) {
    let now = LIVE_BYTES.fetch_add(delta, Ordering::Relaxed) + delta;
    PEAK_BYTES.fetch_max(now, Ordering::Relaxed);
}

struct Counting;

#[allow(
    unsafe_code,
    reason = "the counting allocator is an unsafe impl of GlobalAlloc"
)]
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        record(layout.size());
        unsafe { System.alloc(layout) }
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        record(layout.size());
        unsafe { System.alloc_zeroed(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        grow(-(layout.size() as isize));
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let _ = ALLOCATIONS.try_with(|n| n.set(n.get() + 1));
        let _ = ALLOCATED_BYTES.try_with(|n| n.set(n.get() + new_size));
        grow(new_size as isize - layout.size() as isize);
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// Held by every test, so the process-wide peak one of them reads is its own.
fn exclusive() -> MutexGuard<'static, ()> {
    ONE_AT_A_TIME
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The most live bytes, on any thread, `work` adds above what was live when it
/// started.
fn peak_above_start<T>(work: impl FnOnce() -> T) -> (T, isize) {
    let start = LIVE_BYTES.load(Ordering::Relaxed);
    PEAK_BYTES.store(start, Ordering::Relaxed);
    let value = work();
    (value, PEAK_BYTES.load(Ordering::Relaxed) - start)
}

/// Allocations and bytes allocated on this thread while `read` runs.
fn allocations_in<T>(read: impl FnOnce() -> T) -> (T, usize, usize) {
    let count = ALLOCATIONS.with(Cell::get);
    let bytes = ALLOCATED_BYTES.with(Cell::get);
    let value = read();
    (
        value,
        ALLOCATIONS.with(Cell::get) - count,
        ALLOCATED_BYTES.with(Cell::get) - bytes,
    )
}

// ------------------------------------------------------------ fixture

const SMALL: usize = 60;
const LARGE: usize = 180;
const ACTIVITIES_PER_SECTION: usize = 4;
const POINTS_PER_TRACK: usize = 100;
const DAY: i64 = 86_400;
const WEEK: i64 = 7 * DAY;
const NOW: i64 = 1_757_000_000;

fn track(seed: usize) -> Vec<GpsPoint> {
    let seed = seed - seed % ACTIVITIES_PER_SECTION;
    let base_lat = 46.0 + (seed % 20) as f64 * 0.05;
    let base_lng = 7.0 + (seed / 20) as f64 * 0.05;
    (0..POINTS_PER_TRACK)
        .map(|i| GpsPoint {
            latitude: base_lat + i as f64 * 0.0001,
            longitude: base_lng,
            elevation: Some(500.0 + i as f64),
        })
        .collect()
}

/// A library of `activities` rides, four to a track, with a section on every
/// track, so every route group and every section has four members whatever
/// the library's size. Every other section has no name, every track carries a
/// clock beside its elevation, and each section has a retired one beside it,
/// half of them archived, so the reads that count or work out any of that see
/// it grow with the library.
fn seeded(activities: usize) -> PersistentEngine {
    seed(PersistentEngine::in_memory().expect("engine"), activities)
}

/// `seeded` into `engine`, which may name a file.
fn seed(engine: PersistentEngine, activities: usize) -> PersistentEngine {
    seed_spaced(engine, activities, DAY)
}

/// `seed` with the rides `spacing` seconds apart. The detector cuts a section
/// from rides a week or more apart, so a store that must form one spaces them.
fn seed_spaced(mut engine: PersistentEngine, activities: usize, spacing: i64) -> PersistentEngine {
    for i in 0..activities {
        let id = format!("a{i}");
        engine
            .add_activity(id.clone(), track(i), "Ride".into())
            .expect("add activity");
        engine
            .update_activity_metadata(
                &id,
                Some(NOW - (i as i64) * spacing),
                Some("ride"),
                Some(12_345.0),
                Some(3_600),
            )
            .expect("metadata");
        engine
            .set_activity_metrics(vec![ActivityMetrics {
                activity_id: id.clone(),
                name: format!("Ride {i}"),
                date: NOW - (i as i64) * spacing,
                distance: 12_345.0,
                moving_time: 3_600,
                elapsed_time: 3_700,
                elevation_gain: 100.0,
                sport_type: "Ride".into(),
                ..ActivityMetrics::default()
            }])
            .expect("metrics");
        engine
            .upsert_activity_bodies(&[(
                id.clone(),
                NOW - (i as i64) * spacing,
                format!(
                    r#"{{"id":"{id}","name":"Ride {i}","type":"Ride","distance":12345.0,"moving_time":3600,"elapsed_time":3700,"total_elevation_gain":100.0,"stream_types":["latlng","time"]}}"#
                ),
            )])
            .expect("body");
        if i % ACTIVITIES_PER_SECTION == 0 {
            engine
                .create_section(CreateSectionParams {
                    sport_type: "Ride".into(),
                    polyline: track(i),
                    distance_meters: 1_100.0,
                    name: (i / ACTIVITIES_PER_SECTION)
                        .is_multiple_of(2)
                        .then(|| format!("Section {i}")),
                    source_activity_id: Some(id.clone()),
                    start_index: Some(0),
                    end_index: Some(POINTS_PER_TRACK as u32 - 1),
                })
                .expect("create section");
            let gone = format!("gone_{i}");
            engine
                .append_section_history(&gone, "dissolved", None, None)
                .expect("retire");
            if (i / ACTIVITIES_PER_SECTION).is_multiple_of(2) {
                engine
                    .append_section_history(
                        &gone,
                        "archived",
                        Some("{\"sport_type\":\"Ride\"}"),
                        Some(1),
                    )
                    .expect("archive");
            }
        }
    }
    seed_clocks(&mut engine, activities);
    seed_strength(&mut engine, activities);
    seed_wellness(&mut engine);
    seed_run(&engine);
    assert!(
        !engine.get_groups().is_empty(),
        "the seed has no route groups"
    );
    engine.load().expect("load");
    engine
}

/// A clock, a second to a fix, for every track, so the reads that work a climb
/// rate out of elevation and time have something to decode.
fn seed_clocks(engine: &mut PersistentEngine, activities: usize) {
    let ids: Vec<String> = (0..activities).map(|i| format!("a{i}")).collect();
    let one: Vec<u32> = (0..POINTS_PER_TRACK as u32).collect();
    let times: Vec<u32> = ids.iter().flat_map(|_| one.iter().copied()).collect();
    let offsets: Vec<u32> = (0..activities)
        .map(|i| (i * POINTS_PER_TRACK) as u32)
        .collect();
    engine.set_time_streams_flat(&ids, &times, &offsets);
}

/// A strength session for every track's first activity, in two exercise
/// categories, each with two working sets, so the exercise reads hold rows
/// that grow with the library rather than an empty list.
fn seed_strength(engine: &mut PersistentEngine, activities: usize) {
    for i in (0..activities).step_by(ACTIVITIES_PER_SECTION) {
        let id = format!("s{i}");
        let category = if (i / ACTIVITIES_PER_SECTION).is_multiple_of(2) {
            25
        } else {
            26
        };
        engine
            .set_activity_metrics(vec![ActivityMetrics {
                activity_id: id.clone(),
                name: format!("Lift {i}"),
                date: NOW - (i as i64) * DAY,
                distance: 0.0,
                moving_time: 1_800,
                elapsed_time: 1_800,
                sport_type: "WeightTraining".into(),
                ..ActivityMetrics::default()
            }])
            .expect("strength metrics");
        let set = |order: u32, reps: u16| FitExerciseSet {
            set_order: order,
            exercise_category: category,
            exercise_name: Some(1),
            set_type: 0,
            repetitions: Some(reps),
            weight_kg: Some(60.0 + (i % 40) as f64),
            duration_secs: Some(30.0),
            start_time: None,
            corrected_from: None,
            side: None,
        };
        engine
            .store_exercise_sets(&id, &[set(0, 8), set(1, 5)])
            .expect("strength sets");
    }
}

/// One finished run of the stream download, which the run detail read opens.
fn seed_run(engine: &PersistentEngine) {
    let finished_at = NOW * 1_000;
    record_job_run(
        engine.raw_connection(),
        &JobRun {
            job: BackgroundJob::StreamBackfill,
            finished_at: veloqrs::WholeNumber(finished_at),
            outcome: RunOutcome::Partial,
            handled: 60,
            added: 0,
            changed: 20,
            retired: 0,
            failed: 0,
            ended_because: Some(FfiRunEnd::DayShareSpent),
            left: Some(40),
        },
        Some(finished_at - 90_000),
    );
}

/// A year of wellness days ending today, the same for both libraries. The
/// wellness reads take today from the clock, so the days are dated from the
/// same clock or no read reaches them.
fn seed_wellness(engine: &mut PersistentEngine) {
    let today = chrono::Local::now().date_naive();
    let rows: Vec<WellnessRow> = (0..365)
        .map(|back| WellnessRow {
            date: (today - chrono::Duration::days(back)).to_string(),
            ctl: Some(40.0 + (back % 30) as f64),
            atl: Some(45.0 + (back % 17) as f64),
            ramp_rate: Some(0.5),
            hrv: Some(50.0 + (back % 9) as f64 + 0.25),
            resting_hr: Some(48.0 + (back % 5) as f64),
            weight: Some(70.0),
            sleep_secs: Some(veloqrs::WholeNumber(25_200 + back % 7_200)),
            sleep_score: Some(75.0 + (back % 20) as f64),
            soreness: Some((back % 5) as i32),
            fatigue: Some((back % 4) as i32),
            stress: Some((back % 3) as i32),
            mood: Some(3),
            motivation: Some(4),
            raw: None,
        })
        .collect();
    engine.upsert_wellness(&rows).expect("wellness");
}

// ------------------------------------------------------------ lowering

/// The bytes UniFFI writes into the `RustBuffer` the front end lifts.
fn lowered<T: uniffi::Lower<UniFfiTag>>(value: T) -> usize {
    let mut buf = Vec::new();
    T::write(value, &mut buf);
    buf.len()
}

/// One top-level field of a read: its lowered bytes and the rows it lists,
/// `None` for a field that lists nothing and so should not grow at all.
struct Field {
    name: &'static str,
    bytes: usize,
    rows: Option<usize>,
}

/// A read's lowered result, whole and field by field.
struct Lowered {
    total: usize,
    fields: Vec<Field>,
}

impl Lowered {
    fn rows(&self) -> usize {
        self.fields.iter().filter_map(|f| f.rows).sum()
    }
}

/// Lowers each named field of `$v`, a `$ty`, and the whole of it. The record
/// is rebuilt from the listed fields, so a field added to it and left out here
/// fails to compile, naming the field. A gap between the sum and the whole
/// fails too.
macro_rules! lower {
    ($ty:ident, $v:expr; $($name:ident $(=> $rows:expr)?),* $(,)?) => {{
        let v: $ty = $v;
        let v = $ty { $($name: v.$name),* };
        let fields = vec![$(Field {
            name: stringify!($name),
            bytes: lowered(v.$name.clone()),
            rows: lower!(@rows v $(, $rows)?),
        }),*];
        Lowered { total: lowered(v), fields }
    }};
    (@rows $v:ident) => { None };
    (@rows $v:ident, $rows:expr) => { Some($rows(&$v)) };
}

fn activity_detail(v: FfiActivityDetailData) -> Lowered {
    lower!(FfiActivityDetailData, v;
        blocks => |v: &FfiActivityDetailData| v.blocks.len(),
        exercise_groups => |v: &FfiActivityDetailData| v.exercise_groups.len(),
        strength_record,
        lift_pairing,
        watch_question,
        fitness_impact,
        fitness_step,
        notification_claim,
        activity_count,
        has_gps_track,
        has_samples,
        track_without_times,
        fit_source,
        fit_kept_from,
        section_count,
        route_groups => |v: &FfiActivityDetailData| v.route_groups.len(),
        representative_signature,
        matched_sections => |v: &FfiActivityDetailData| v.matched_sections.len(),
        custom_sections => |v: &FfiActivityDetailData| v.custom_sections.len(),
        encounters => |v: &FfiActivityDetailData| v.encounters.len(),
        memberships => |v: &FfiActivityDetailData| v.memberships.len(),
        highlights,
        section_card_count,
        section_traces => |v: &FfiActivityDetailData| v.section_traces.len(),
        pr_section_ids => |v: &FfiActivityDetailData| v.pr_section_ids.len(),
        preview => |v: &FfiActivityDetailData| v.preview.records.len(),
        max_hr,
        max_hr_source,
        summary,
        hr_zones => |v: &FfiActivityDetailData| v.hr_zones.len(),
        power_zones => |v: &FfiActivityDetailData| v.power_zones.len(),
        hr_zone_seconds,
        power_zone_seconds,
        ledger_changes => |v: &FfiActivityDetailData| v.ledger_changes.len(),
        route_changes => |v: &FfiActivityDetailData| v.route_changes.len(),
        best_efforts => |v: &FfiActivityDetailData| v.best_efforts.len(),
        change_state,
        changed_section_count,
        intervals_id,
        pool_swim,
        sync_failure,
        held_back,
        stub,
        lost_track,
        original_unreadable,
        lost_series => |v: &FfiActivityDetailData| v.lost_series.len(),
        provenance,
        provenance_writer,
        heatmap_hidden,
        replaced_climb,
        edits,
        labels => |v: &FfiActivityDetailData| v.labels.len(),
        plan_steps => |v: &FfiActivityDetailData| v.plan_steps.len(),
        plan_entry,
        plan_stay,
        imagery_sharp,
        terrain_pose,
        terrain_pose_panel,
        figures_origin,
        zones_origin,
        series_origin,
        series_computed_here,
        weather,
        server_figures,
        supplied_parts => |v: &FfiActivityDetailData| v.supplied_parts.len(),
        filled_series => |v: &FfiActivityDetailData| v.filled_series.len(),
        places_summary,
    )
}

fn section_detail(v: FfiSectionDetailData) -> Lowered {
    lower!(FfiSectionDetailData, v;
        activity_count,
        section,
        retirement,
        merge_candidates => |v: &FfiSectionDetailData| v.merge_candidates.len(),
        excluded_activity_ids => |v: &FfiSectionDetailData| v.excluded_activity_ids.len(),
        has_original_bounds,
        activity_rows => |v: &FfiSectionDetailData| v.activity_rows.len(),
        map_signatures => |v: &FfiSectionDetailData| v.map_signatures.len(),
        missing_time_stream_ids => |v: &FfiSectionDetailData| v.missing_time_stream_ids.len(),
        history_count,
        geometry_versions => |v: &FfiSectionDetailData| v.geometry_versions.len(),
        pinned_version,
        blocks => |v: &FfiSectionDetailData| v.blocks.len(),
        imagery_sharp,
        start_reason,
        end_reason,
        waiting => |v: &FfiSectionDetailData| v.waiting.len(),
    )
}

fn performance(v: FfiSectionPerformanceData) -> Lowered {
    lower!(FfiSectionPerformanceData, v;
        sport_type,
        sport_counts => |v: &FfiSectionPerformanceData| v.sport_counts.len(),
        calendar_summary,
        performances => |v: &FfiSectionPerformanceData| v.performances.records.len(),
        chart_data => |v: &FfiSectionPerformanceData| v.chart_data.points.len(),
        excluded_points => |v: &FfiSectionPerformanceData| v.excluded_points.len(),
        lap_records => |v: &FfiSectionPerformanceData| v.lap_records.len(),
        best_forward_is_record,
        best_reverse_is_record,
        best_forward_is_recent_record,
        best_reverse_is_recent_record,
        trend_curves,
        histograms,
        correlations => |v: &FfiSectionPerformanceData| v.correlations.len(),
        correlation_floor,
        curves,
        curves_pending,
        efficiency_trend,
        scatter_focus,
        record_progression => |v: &FfiSectionPerformanceData| {
            v.record_progression.forward.len() + v.record_progression.reverse.len()
        },
        forward_line,
        reverse_line,
        best_efforts => |v: &FfiSectionPerformanceData| {
            v.best_efforts.forward.len() + v.best_efforts.reverse.len()
        },
        progress => |v: &FfiSectionPerformanceData| {
            usize::from(v.progress.forward.is_some()) + usize::from(v.progress.reverse.is_some())
        },
        preview => |v: &FfiSectionPerformanceData| {
            usize::from(v.preview.best.is_some()) + usize::from(v.preview.latest.is_some())
        },
        grade_adjusted,
        grade_adjusted_withheld,
    )
}

fn route_detail(v: FfiRouteDetailData) -> Lowered {
    lower!(FfiRouteDetailData, v;
        activity_count,
        group,
        distance_meters,
        elevation_gain_meters,
        encoded_representative,
        blocks => |v: &FfiRouteDetailData| v.blocks.len(),
        excluded_attempts => |v: &FfiRouteDetailData| v.excluded_attempts.len(),
        map_signatures => |v: &FfiRouteDetailData| v.map_signatures.len(),
        missing_time_stream_ids => |v: &FfiRouteDetailData| v.missing_time_stream_ids.len(),
        imagery_sharp,
        history_count,
        recorded_since,
        retirement,
    )
}

fn map_screen(v: FfiMapScreenData) -> Lowered {
    lower!(FfiMapScreenData, v;
        activity_count,
        available_sport_types => |v: &FfiMapScreenData| v.available_sport_types.len(),
        category_counts => |v: &FfiMapScreenData| v.category_counts.len(),
        kept_count,
        kept_bounds => |v: &FfiMapScreenData| usize::from(v.kept_bounds.is_some()),
        results => |v: &FfiMapScreenData| v.results.len(),
        route_count,
        route_lines => |v: &FfiMapScreenData| {
            v.route_lines.as_ref().and_then(|l| l.routes.as_ref()).map_or(0, Vec::len)
        },
        section_count,
        sections => |v: &FfiMapScreenData| {
            v.sections.as_ref().and_then(|l| l.sections.as_ref()).map_or(0, Vec::len)
        },
        empty_reason,
        unmapped,
        heatmap_token,
        marks_key,
        opening_frame,
    )
}

fn routes_screen(v: FfiRoutesScreenData) -> Lowered {
    lower!(FfiRoutesScreenData, v;
        activity_count,
        group_count,
        section_count,
        oldest_date,
        newest_date,
        groups => |v: &FfiRoutesScreenData| v.groups.len(),
        sections => |v: &FfiRoutesScreenData| v.sections.len(),
        has_more_groups,
        has_more_sections,
        groups_dirty,
        groups_hold,
        filtered_group_count,
        filtered_section_count,
        section_length_min_m,
        section_length_max_m,
        route_length_min_m,
        route_length_max_m,
        route_usual_time_min_s,
        route_usual_time_max_s,
        route_climb_per_km_min,
        route_climb_per_km_max,
        route_sport_families,
        unaccepted_auto_count,
        accepted_auto_count,
        custom_count,
        removed_count,
        ledger_retired_count,
        archived_retired_count,
        available_sport_types => |v: &FfiRoutesScreenData| v.available_sport_types.len(),
        group_empty_reason,
        section_empty_reason,
    )
}

fn startup(v: FfiStartupData) -> Lowered {
    lower!(FfiStartupData, v;
        summary_card,
        preview_tracks => |v: &FfiStartupData| v.preview_tracks.len(),
        sparklines,
        remote_search,
        feed_card_blocks => |v: &FfiStartupData| v.feed_card_blocks.len(),
        new_best_efforts_days,
    )
}

/// The routes screen's poll. It reads the process's own progress figures and
/// not the library, so every field is fixed size.
fn routes_status(v: FfiRoutesStatusData) -> Lowered {
    lower!(FfiRoutesStatusData, v;
        detection,
        detection_outcome,
        stream,
        elevation,
        elevation_remaining,
        elevation_paused,
        cutover,
        retired_pairs_running,
    )
}

fn fitness(v: FfiFitnessScreenData) -> Lowered {
    lower!(FfiFitnessScreenData, v;
        new_best_efforts_days,
        blocks => |v: &FfiFitnessScreenData| v.blocks.len(),
        ftp_trend,
        ftp_trend_coverage,
        threshold_paces,
        sport_mix,
        sport_families,
        sport_held,
        fitness_days,
        fatigue_days,
        cycling_ftp_setting,
        running_lthr,
        decoupling_sources,
        load_dots => |v: &FfiFitnessScreenData| v.load_dots.len(),
        load_trend,
        // A span's bars and the sport cells in them and in its total are the rows: the
        // spans are fixed, but a larger library fills more cells.
        volume => |v: &FfiFitnessScreenData| v
            .volume
            .iter()
            .map(|s| s.bars.len() + s.bars.iter().map(|b| b.cells.len()).sum::<usize>() + s.by_sport.len() + s.sport_averages.len())
            .sum::<usize>(),
        heatmap => |v: &FfiFitnessScreenData| v.heatmap.len(),
        calendar_first_day,
        calendar_older_owed,
        months => |v: &FfiFitnessScreenData| v.months.len(),
        season_year,
        season_months => |v: &FfiFitnessScreenData| v.season_months.len(),
        comparisons,
        served_rides,
    )
}

fn best_efforts(v: FfiBestEffortsData) -> Lowered {
    lower!(FfiBestEffortsData, v;
        sports => |v: &FfiBestEffortsData| v.sports.len(),
        climbing => |v: &FfiBestEffortsData| v.climbing.len(),
        new_periods => |v: &FfiBestEffortsData| v.new_periods.len(),
    )
}

fn feed_cards(v: FfiFeedCardsPage) -> Lowered {
    lower!(FfiFeedCardsPage, v;
        cards => |v: &FfiFeedCardsPage| v.cards.len(),
        matched_count,
        has_more,
    )
}

fn insights(v: FfiInsightsData) -> Lowered {
    lower!(FfiInsightsData, v;
        blocks => |v: &FfiInsightsData| v.blocks.len(),
        current_week,
        previous_week,
        chronic_period,
        chronic_week_average,
        weekly_totals => |v: &FfiInsightsData| v.weekly_totals.len(),
        ftp_trend,
        run_pace_trend,
        swim_pace_trend,
        recent_prs => |v: &FfiInsightsData| v.recent_prs.len(),
        recent_pr_counts => |v: &FfiInsightsData| v.recent_pr_counts.len(),
        section_count,
        sport_types => |v: &FfiInsightsData| v.sport_types.len(),
        ranked_sections => |v: &FfiInsightsData| {
            v.ranked_sections.iter().map(|s| s.sections.len()).sum()
        },
        trend_sections => |v: &FfiInsightsData| {
            v.trend_sections.iter().map(|s| s.sections.len()).sum()
        },
        route_insights => |v: &FfiInsightsData| v.route_insights.len(),
        efficiency_trends => |v: &FfiInsightsData| v.efficiency_trends.len(),
        has_strength_data,
        strength_series,
        week_over_week,
        week_against_chronic,
        hrv_trend,
        hrv_withheld_since,
        recent_section_changes => |v: &FfiInsightsData| v.recent_section_changes.len(),
        stale_pr_opportunities => |v: &FfiInsightsData| v.stale_pr_opportunities.len(),
        served_rides,
        library_empty,
        // A candidate carries its rows, bars and points, so each counts as a row.
        candidates => |v: &FfiInsightsData| {
            v.candidates
                .iter()
                .map(|c| 1 + c.rows.len() + c.changes.len() + c.history.len())
                .sum()
        },
        scores => |v: &FfiInsightsData| v.scores.len(),
        dropped => |v: &FfiInsightsData| {
            v.dropped
                .iter()
                .map(|d| {
                    let c = &d.candidate;
                    1 + c.rows.len() + c.changes.len() + c.history.len()
                })
                .sum()
        },
    )
}

/// The widget snapshot never crosses the FFI, the widget writer takes it in
/// Rust, so its size is the length of its debug text, field by field.
fn widget_snapshot(v: FfiWidgetSnapshotData) -> Lowered {
    let text = |name: &'static str, bytes: usize, rows: Option<usize>| Field { name, bytes, rows };
    let size = |value: &dyn std::fmt::Debug| format!("{value:?}").len();
    let fields = vec![
        text("sparklines", size(&v.sparklines), None),
        text("summary", size(&v.summary), None),
        text("latest", size(&v.latest), None),
        text("latest_is_pr", size(&v.latest_is_pr), None),
        text("latest_comparison", size(&v.latest_comparison), None),
        text("latest_gps", size(&v.latest_gps), Some(v.latest_gps.len())),
        text("ramp_rate", size(&v.ramp_rate), None),
        text("strength_last30", size(&v.strength_last30), None),
        text("athlete_sex", size(&v.athlete_sex), None),
        text("form_as_percent", size(&v.form_as_percent), None),
    ];
    let total = fields.iter().map(|f| f.bytes).sum();
    Lowered { total, fields }
}

fn jobs_list(v: FfiJobsListData) -> Lowered {
    lower!(FfiJobsListData, v;
        rows => |v: &FfiJobsListData| v.rows.len(),
        daily_limit,
        staged_history,
        headline,
        recent => |v: &FfiJobsListData| v.recent.len(),
    )
}

fn backup_screen(v: FfiBackupScreenData) -> Lowered {
    lower!(FfiBackupScreenData, v;
        export_trim,
        home_lat,
        home_lng,
        radius_m,
        suggestion,
        not_restored,
        names_not_restored,
        record_backup_run,
        last_backup_at,
        destinations => |v: &FfiBackupScreenData| v.destinations.len(),
        sealed,
        record_sealed,
        scopes => |v: &FfiBackupScreenData| v.scopes.len(),
        rides_total,
        rides_backed_up,
        months_pending,
        months_total,
        resealing,
        wellness_written_at,
        wellness_held,
        rides_no_source_returns,
        wellness_unprotected => |v: &FfiBackupScreenData| v.wellness_unprotected.len(),
        catch_up,
    )
}

fn calendar(v: FfiCalendarScreen) -> Lowered {
    lower!(FfiCalendarScreen, v;
        today,
        first_weekday,
        planned_window,
        plan_source,
        days => |v: &FfiCalendarScreen| v.days.len(),
        weeks => |v: &FfiCalendarScreen| v.weeks.len(),
    )
}

fn feed_bounds(v: FfiFeedFilterBounds) -> Lowered {
    lower!(FfiFeedFilterBounds, v;
        oldest_ts,
        newest_ts,
        min_distance,
        max_distance,
        min_moving_time,
        max_moving_time,
        figures => |v: &FfiFeedFilterBounds| v.figures.len(),
        sports => |v: &FfiFeedFilterBounds| v.sports.len(),
        devices => |v: &FfiFeedFilterBounds| v.devices.len(),
        labels => |v: &FfiFeedFilterBounds| v.labels.len(),
    )
}

fn account(v: FfiAccountScreenData) -> Lowered {
    lower!(FfiAccountScreenData, v;
        providers => |v: &FfiAccountScreenData| v.providers.len(),
        removed => |v: &FfiAccountScreenData| v.removed.len(),
        addable => |v: &FfiAccountScreenData| v.addable.len(),
        compare,
        overlap,
    )
}

fn cache(v: FfiCacheScreenData) -> Lowered {
    lower!(FfiCacheScreenData, v;
        stream_store_bytes,
        original_store_bytes,
        working_data_bytes,
        activity_year_counts => |v: &FfiCacheScreenData| v.activity_year_counts.len(),
    )
}

fn record_sports(v: FfiRecordScreenData) -> Lowered {
    lower!(FfiRecordScreenData, v;
        library_sports => |v: &FfiRecordScreenData| v.library_sports.len(),
    )
}

fn thresholds(v: FfiThresholdsScreenData) -> Lowered {
    lower!(FfiThresholdsScreenData, v;
        profile => |v: &FfiThresholdsScreenData| v.profile.len(),
        sports => |v: &FfiThresholdsScreenData| v.sports.len(),
        hr_zone_default_percents => |v: &FfiThresholdsScreenData| v.hr_zone_default_percents.len(),
    )
}

fn retired_map(v: FfiRetiredMapData) -> Lowered {
    lower!(FfiRetiredMapData, v;
        retired => |v: &FfiRetiredMapData| v.retired.len(),
        current => |v: &FfiRetiredMapData| v.current.len(),
        pairs => |v: &FfiRetiredMapData| v.pairs.len(),
        pairs_pending,
    )
}

fn launch(v: PersistentEngineStats) -> Lowered {
    lower!(PersistentEngineStats, v;
        activity_count,
        library_count,
        holds_athlete_data,
        signature_cache_size,
        group_count,
        section_count,
        groups_dirty,
        sections_dirty,
        gps_track_count,
        oldest_date,
        newest_date,
        activity_window_oldest,
        sqlite_heap_bytes,
        satellite_cache_bytes,
        unstored_candidate_ids => |v: &PersistentEngineStats| v.unstored_candidate_ids.len(),
    )
}

fn job_run(v: FfiJobRunDetail) -> Lowered {
    lower!(FfiJobRunDetail, v;
        run,
        units,
        duration_ms,
        failures => |v: &FfiJobRunDetail| v.failures.len(),
        items_recorded,
        groups => |v: &FfiJobRunDetail| v.groups.iter().map(|g| g.rows.len()).sum(),
    )
}

fn job_detail(v: FfiJobDetail) -> Lowered {
    lower!(FfiJobDetail, v;
        row,
        progress,
        limits,
        runs => |v: &FfiJobDetail| v.runs.len(),
        failures => |v: &FfiJobDetail| v.failures.len(),
        owed_bytes,
        garmin_pull,
        rebuilds => |v: &FfiJobDetail| v.rebuilds.len(),
        library_check,
        route_matching_off,
        backup_destinations => |v: &FfiJobDetail| v.backup_destinations.len(),
        source,
        brings_weather,
        leaves_alone,
        left_alone,
    )
}

fn exercise_detail(v: FfiExerciseDetailData) -> Lowered {
    lower!(FfiExerciseDetailData, v;
        exercise_category,
        exercise_name_id,
        exercise_name,
        sessions => |v: &FfiExerciseDetailData| v.sessions.len(),
        records,
        one_rep_max_change,
    )
}

fn exercise_picker(v: FfiExercisePickerData) -> Lowered {
    lower!(FfiExercisePickerData, v;
        rows => |v: &FfiExercisePickerData| v.rows.len(),
        equipment => |v: &FfiExercisePickerData| v.equipment.len(),
        muscles => |v: &FfiExercisePickerData| v.muscles.len(),
    )
}

/// The size of a value's debug text, for a read whose record does not cross
/// the FFI as a UniFFI record.
fn debug_bytes(value: &impl std::fmt::Debug) -> usize {
    format!("{value:?}").len()
}

// ------------------------------------------------------------ reads

/// What a read is about, which decides the rule its bytes are held to.
#[derive(Clone, Copy, PartialEq)]
enum Shape {
    /// One activity or one section of fixed size: the same bytes whatever the
    /// library holds.
    Item,
    /// Lists rows that may grow with the library: the same bytes per row.
    Listing,
    /// Folds the whole library into an answer of fixed shape, a total, a range
    /// or a ranking of a few, so the work may grow with the library and no
    /// faster, and the bytes per row hold as for a listing.
    Fold,
}

/// The first section and route group of a library, each with four members.
struct Ids {
    section: String,
    group: String,
}

fn ids(engine: &mut PersistentEngine) -> Ids {
    Ids {
        section: engine.get_section_summaries()[0].id.clone(),
        group: engine.get_groups()[0].group_id.clone(),
    }
}

type Read = fn(&mut PersistentEngine, &Ids) -> Lowered;

fn map(engine: &PersistentEngine, route_lines: bool, sections: bool) -> FfiMapScreenData {
    map_over(engine, 365, route_lines, sections)
}

/// The map read over the `days` days to now.
fn map_over(
    engine: &PersistentEngine,
    days: i64,
    route_lines: bool,
    sections: bool,
) -> FfiMapScreenData {
    engine.map_screen_data(
        &veloqrs::FfiMapFilter {
            is_metric: true,
            ..veloqrs::FfiMapFilter::window(NOW - days * DAY, NOW)
        },
        route_lines,
        sections,
    )
}

fn insights_params() -> FfiInsightsParams {
    let week = 7 * DAY;
    FfiInsightsParams {
        history_limit: 20,
        current_start: (NOW - week) as f64,
        current_end: NOW as f64,
        prev_start: (NOW - 2 * week) as f64,
        prev_end: (NOW - week) as f64,
        chronic_start: (NOW - 4 * week) as f64,
        today_start: (NOW - DAY) as f64,
        include_sections: true,
        ranked_limit: 20,
        active_window_days: 180,
        strength_month: FfiTimestampRange {
            start_ts: (NOW - 30 * DAY) as f64,
            end_ts: NOW as f64,
        },
        strength_weeks: vec![FfiTimestampRange {
            start_ts: (NOW - week) as f64,
            end_ts: NOW as f64,
        }],
        wellness_oldest: "2026-01-01".to_string(),
        wellness_newest: "2026-12-31".to_string(),
    }
}

fn feed_query() -> FfiActivityBodiesQuery {
    FfiActivityBodiesQuery {
        filters: Default::default(),
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: vec![],
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
    }
}

fn calendar_ask(grain: FfiCalendarGrain) -> FfiCalendarScreenAsk {
    let today = chrono::Local::now().date_naive();
    FfiCalendarScreenAsk {
        oldest: (today - chrono::Duration::days(60)).to_string(),
        newest: today.to_string(),
        now_wall_seconds: NOW as f64,
        grain,
    }
}

/// Every read under the gate, its shape, and how to call it and lower it.
/// The call is what the allocations are counted over; the lowering is not.
fn reads() -> Vec<(&'static str, Shape, Read)> {
    vec![
        ("activity_detail_data", Shape::Item, |e, _| {
            measure(|| e.activity_detail_data("a0", 2), activity_detail)
        }),
        ("section_detail_data", Shape::Item, |e, ids| {
            measure(|| e.section_detail_data(&ids.section), section_detail)
        }),
        ("section_detail_performance", Shape::Item, |e, ids| {
            measure(
                || e.section_detail_performance(&ids.section, 365 * 5, None, None),
                performance,
            )
        }),
        ("route_detail_data", Shape::Item, |e, ids| {
            measure(|| e.route_detail_data(&ids.group), route_detail)
        }),
        ("route_detail_performance", Shape::Item, |e, ids| {
            measure(
                || e.route_detail_performance(&ids.group, 365 * 5, None, None),
                performance,
            )
        }),
        // Counts, kept box, heatmap and marks cover every activity in the
        // window, so the work follows the window; the week read below holds it there.
        (MAP_BASE, Shape::Fold, |e, _| {
            measure(|| map(e, false, false), map_screen)
        }),
        // A week holds the same activities in either library, so the work stays
        // level unless something reads past the window.
        ("map_screen_data_over_a_week", Shape::Listing, |e, _| {
            measure(|| map_over(e, 7, false, false), map_screen)
        }),
        ("map_screen_data_with_route_lines", Shape::Fold, |e, _| {
            measure(|| map(e, true, false), map_screen)
        }),
        ("map_screen_data_with_sections", Shape::Fold, |e, _| {
            measure(|| map(e, false, true), map_screen)
        }),
        ("map_screen_data_with_both", Shape::Fold, |e, _| {
            measure(|| map(e, true, true), map_screen)
        }),
        ("routes_screen_data", Shape::Listing, |e, _| {
            measure(
                || {
                    e.get_routes_screen_data(FfiRoutesScreenQuery {
                        group_limit: 10,
                        section_limit: 10,
                        min_group_activity_count: 2,
                        ..Default::default()
                    })
                },
                routes_screen,
            )
        }),
        ("get_routes_status_data", Shape::Item, |_, _| {
            measure(get_routes_status_data, routes_status)
        }),
        ("startup_data", Shape::Fold, |e, _| {
            let ids: Vec<String> = (0..5).map(|i| format!("a{i}")).collect();
            measure(
                || {
                    e.startup_data(
                        NOW - 7 * DAY,
                        NOW,
                        NOW - 14 * DAY,
                        NOW - 7 * DAY,
                        &ids,
                        false,
                    )
                },
                startup,
            )
        }),
        ("fitness_screen_data", Shape::Listing, |e, _| {
            measure(
                || {
                    let span = |days: i64| FfiTimestampRange {
                        start_ts: (NOW - days * DAY) as f64,
                        end_ts: NOW as f64,
                    };
                    e.fitness_screen_data(
                        "2025-09-04",
                        &[7, 30, 90, 180, 365],
                        &FfiFitnessScreenWindows {
                            heatmap_first_day: "2024-09-01".into(),
                            heatmap_last_day: "2025-09-04".into(),
                            months: span(730),
                            now_wall_seconds: NOW as f64,
                            families: Vec::new(),
                        },
                    )
                    .expect("fitness screen")
                },
                fitness,
            )
        }),
        ("best_efforts_data", Shape::Fold, |e, _| {
            measure(
                || {
                    e.best_efforts_data(
                        0,
                        veloqrs::clock::Clock {
                            now_seconds: NOW,
                            now_wall_seconds: NOW,
                        },
                    )
                    .expect("best efforts")
                },
                best_efforts,
            )
        }),
        ("feed_cards", Shape::Listing, |e, _| {
            measure(
                || e.feed_cards(&feed_query()).expect("feed cards"),
                feed_cards,
            )
        }),
        ("feed_cards_filtered", Shape::Listing, |e, _| {
            measure(
                || {
                    e.feed_cards(&FfiActivityBodiesQuery {
                        sport_families: vec![FfiSportFamily::Ride],
                        min_distance: Some(1_000.0),
                        max_moving_time: Some(7_200),
                        ..feed_query()
                    })
                    .expect("filtered feed")
                },
                feed_cards,
            )
        }),
        ("feed_cards_searched", Shape::Listing, |e, _| {
            measure(
                || {
                    e.feed_cards(&FfiActivityBodiesQuery {
                        needle: "ride 1".into(),
                        ..feed_query()
                    })
                    .expect("searched feed")
                },
                feed_cards,
            )
        }),
        ("feed_filter_bounds", Shape::Fold, |e, _| {
            measure(
                || e.feed_filter_bounds(&[]).expect("feed bounds"),
                feed_bounds,
            )
        }),
        ("insights_data", Shape::Fold, |e, _| {
            measure(|| e.insights_data(&insights_params()), insights)
        }),
        ("jobs_list_data", Shape::Fold, |e, _| {
            measure(|| e.jobs_list_data().expect("jobs list"), jobs_list)
        }),
        ("backup_screen_data", Shape::Fold, |e, _| {
            measure(
                || e.backup_screen_data().expect("backup screen"),
                backup_screen,
            )
        }),
        ("widget_snapshot_data", Shape::Fold, |e, _| {
            measure(
                || {
                    e.widget_snapshot_data(
                        NOW - 7 * DAY,
                        NOW,
                        NOW - 14 * DAY,
                        NOW - 7 * DAY,
                        30,
                        200,
                    )
                },
                widget_snapshot,
            )
        }),
        ("calendar_screen_data_days", Shape::Listing, |e, _| {
            measure(
                || {
                    e.calendar_screen_data(&calendar_ask(FfiCalendarGrain::Days))
                        .expect("calendar days")
                },
                calendar,
            )
        }),
        ("calendar_screen_data_weeks", Shape::Listing, |e, _| {
            measure(
                || {
                    e.calendar_screen_data(&calendar_ask(FfiCalendarGrain::Weeks))
                        .expect("calendar weeks")
                },
                calendar,
            )
        }),
        ("account_screen_data", Shape::Fold, |e, _| {
            measure(
                || {
                    e.account_screen_data(&[
                        SourceKind::Intervals,
                        SourceKind::Garmin,
                        SourceKind::Files,
                    ])
                    .expect("account screen")
                },
                account,
            )
        }),
        ("cache_screen_data", Shape::Fold, |e, _| {
            measure(|| e.cache_screen_data().expect("cache screen"), cache)
        }),
        ("record_screen_data", Shape::Fold, |e, _| {
            measure(
                || e.record_screen_data().expect("record screen"),
                record_sports,
            )
        }),
        ("thresholds_screen_data", Shape::Item, |e, _| {
            measure(|| e.thresholds_screen_data(), thresholds)
        }),
        ("retired_map_data", Shape::Listing, |e, _| {
            measure(|| e.retired_map_data(), retired_map)
        }),
        ("launch_data", Shape::Fold, |e, _| {
            measure(|| e.launch_data(None, &[]).expect("launch"), launch)
        }),
        ("job_detail_data", Shape::Fold, |e, _| {
            measure(
                || {
                    e.job_detail_data(BackgroundJob::GarminPull)
                        .expect("job detail")
                },
                job_detail,
            )
        }),
        ("job_run_data", Shape::Fold, |e, _| {
            let id: i64 = e
                .raw_connection()
                .query_row("SELECT MAX(id) FROM job_run_log", [], |r| r.get(0))
                .expect("the seeded run");
            measure(
                || {
                    e.job_run_data(veloqrs::WholeNumber(id))
                        .expect("run detail")
                        .expect("the seeded run")
                },
                job_run,
            )
        }),
        ("exercise_detail_data", Shape::Listing, |e, _| {
            measure(
                || {
                    e.exercise_detail_data(25, Some(1))
                        .expect("exercise detail")
                },
                exercise_detail,
            )
        }),
        ("exercise_index_data", Shape::Fold, |e, _| {
            measure(
                || e.exercise_index_data().expect("exercise index"),
                |rows| {
                    // The rows the strength index hands across, field by field:
                    // its catalogue columns, its three records and the one-rep
                    // estimates, not the whole detail behind each row.
                    let bytes = rows
                        .iter()
                        .map(|row| {
                            debug_bytes(&(
                                row.category,
                                &row.name,
                                &row.primary_muscles,
                                &row.secondary_muscles,
                                row.sessions,
                                row.first_done,
                                row.last_done,
                                &row.detail.records,
                                &row.recent_one_rep_max,
                            ))
                        })
                        .sum();
                    Lowered {
                        total: bytes,
                        fields: vec![Field {
                            name: "exercises",
                            bytes,
                            rows: Some(rows.len()),
                        }],
                    }
                },
            )
        }),
        ("exercise_picker_data", Shape::Fold, |e, _| {
            measure(
                || {
                    e.exercise_picker_data(&[], None, None, "", None, NOW)
                        .expect("exercise picker")
                },
                exercise_picker,
            )
        }),
    ]
}

thread_local! {
    static LAST_ALLOCATIONS: Cell<(usize, usize)> = const { Cell::new((0, 0)) };
}

/// Calls `read` counting its allocations, then lowers what it returned.
fn measure<T>(read: impl FnOnce() -> T, lower: impl FnOnce(T) -> Lowered) -> Lowered {
    let (value, count, bytes) = allocations_in(read);
    LAST_ALLOCATIONS.with(|last| last.set((count, bytes)));
    lower(value)
}

static STEPS: AtomicUsize = AtomicUsize::new(0);

/// The statement each step is charged to, and the steps charged to each, kept
/// only while `STEP_TRACE` is set in the environment.
static STEP_TALLY: Mutex<Option<StepTally>> = Mutex::new(None);

/// The statement being charged, and the steps charged to each statement.
type StepTally = (String, Vec<(String, usize)>);

fn count_step() -> bool {
    STEPS.fetch_add(1, Ordering::Relaxed);
    if let Ok(mut tally) = STEP_TALLY.try_lock()
        && let Some((current, counts)) = tally.as_mut()
    {
        match counts.iter_mut().find(|(sql, _)| sql == current) {
            Some((_, n)) => *n += 1,
            None => counts.push((current.clone(), 1)),
        }
    }
    false
}

fn charge_steps_to(event: rusqlite::trace::TraceEvent<'_>) {
    if let rusqlite::trace::TraceEvent::Stmt(_, sql) = event
        && let Ok(mut tally) = STEP_TALLY.lock()
        && let Some((current, _)) = tally.as_mut()
        && !sql.starts_with("--")
    {
        *current = sql.chars().take(160).collect();
    }
}

/// The SQLite virtual machine steps `work` takes on `engine`'s connection.
fn steps_in<T>(
    engine: &mut PersistentEngine,
    work: impl FnOnce(&mut PersistentEngine) -> T,
) -> (T, usize) {
    STEPS.store(0, Ordering::Relaxed);
    let traced = std::env::var_os("STEP_TRACE").is_some();
    if traced {
        *STEP_TALLY.lock().expect("tally") = Some((String::new(), Vec::new()));
        engine
            .measurement_connection()
            .trace_v2(
                rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
                Some(charge_steps_to),
            )
            .expect("install statement trace");
    }
    engine
        .measurement_connection()
        .progress_handler(1, Some(count_step))
        .expect("install step counter");
    let value = work(engine);
    engine
        .measurement_connection()
        .progress_handler(1, None::<fn() -> bool>)
        .expect("remove step counter");
    if traced {
        engine
            .measurement_connection()
            .trace_v2(
                rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
                None::<fn(rusqlite::trace::TraceEvent<'_>)>,
            )
            .expect("remove statement trace");
        if let Some((_, mut counts)) = STEP_TALLY.lock().expect("tally").take() {
            counts.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
            for (sql, n) in counts.iter().take(25) {
                println!("{n:>9}  {sql}");
            }
        }
    }
    (value, STEPS.load(Ordering::Relaxed))
}

struct Measured {
    lowered: Lowered,
    allocations: usize,
    allocated_bytes: usize,
    steps: usize,
}

fn run(read: Read, engine: &mut PersistentEngine, ids: &Ids) -> Measured {
    // The first call warms the read cache and the statement cache, which a
    // screen pays once; the second is the one the screen repeats.
    read(engine, ids);
    let (lowered, steps) = steps_in(engine, |e| read(e, ids));
    let (allocations, allocated_bytes) = LAST_ALLOCATIONS.with(Cell::get);
    Measured {
        lowered,
        allocations,
        allocated_bytes,
        steps,
    }
}

/// How far a ratio may drift for three times the library before it fails:
/// ids and names grow a digit, and the allocator rounds.
const MARGIN: f64 = 1.2;

/// Reads whose allocations are known to grow with the library while their
/// output stays flat, because the route ids of each section they show are
/// filtered out of every route group's summary. Each must still fail the
/// allocation rule; once it passes, take it off this list so the rule holds
/// it from then on.
const ALLOCATES_PER_ROUTE_GROUP: &[&str] = &[];

struct Pair {
    name: &'static str,
    shape: Shape,
    small: Measured,
    large: Measured,
}

fn measured() -> Vec<Pair> {
    let mut small = seeded(SMALL);
    let mut large = seeded(LARGE);
    let (small_ids, large_ids) = (ids(&mut small), ids(&mut large));
    let pairs: Vec<Pair> = reads()
        .into_iter()
        .map(|(name, shape, read)| Pair {
            name,
            shape,
            small: run(read, &mut small, &small_ids),
            large: run(read, &mut large, &large_ids),
        })
        .collect();
    print_table(&pairs);
    pairs
}

fn print_table(pairs: &[Pair]) {
    println!(
        "{:<36} {:>9} {:>9} {:>7} {:>7} {:>9} {:>9}",
        "read / field", "bytes 60", "bytes 180", "rows 60", "rows 180", "allocs 60", "allocs 180"
    );
    println!("{:<36} {:>9} {:>9}", "", "steps 60", "steps 180");
    for pair in pairs {
        let (a, b) = (&pair.small, &pair.large);
        println!(
            "{:<36} {:>9} {:>9} {:>7} {:>7} {:>9} {:>9}",
            pair.name,
            a.lowered.total,
            b.lowered.total,
            a.lowered.rows(),
            b.lowered.rows(),
            a.allocations,
            b.allocations
        );
        println!("{:<36} {:>9} {:>9}", "", a.steps, b.steps);
        for (fa, fb) in a.lowered.fields.iter().zip(&b.lowered.fields) {
            let rows = |f: &Field| f.rows.map_or(String::new(), |r| r.to_string());
            println!(
                "  {:<34} {:>9} {:>9} {:>7} {:>7}",
                fa.name,
                fa.bytes,
                fb.bytes,
                rows(fa),
                rows(fb)
            );
        }
    }
}

/// The field whose bytes grew the most between the two libraries.
fn grown_field(pair: &Pair) -> &'static str {
    pair.small
        .lowered
        .fields
        .iter()
        .zip(&pair.large.lowered.fields)
        .max_by_key(|(a, b)| b.bytes as isize - a.bytes as isize)
        .map_or("none", |(a, _)| a.name)
}

/// What a read's work may grow by between the two libraries: nothing for a
/// read about one item, its rows for a listing, the library for a fold.
fn work_growth(pair: &Pair) -> f64 {
    match pair.shape {
        Shape::Item => 1.0,
        Shape::Listing => row_growth(pair),
        Shape::Fold => LARGE as f64 / SMALL as f64,
    }
}

/// The most any listed field's rows grew by, and at least one: what a
/// read's work may grow by.
fn row_growth(pair: &Pair) -> f64 {
    pair.small
        .lowered
        .fields
        .iter()
        .zip(&pair.large.lowered.fields)
        .filter_map(|(a, b)| match (a.rows, b.rows) {
            (Some(ra), Some(rb)) if ra > 0 => Some(rb as f64 / ra as f64),
            _ => None,
        })
        .fold(1.0, f64::max)
}

#[test]
fn every_field_of_a_read_is_in_its_table() {
    let _alone = exclusive();
    for pair in measured() {
        for side in [&pair.small, &pair.large] {
            let sum: usize = side.lowered.fields.iter().map(|f| f.bytes).sum();
            assert_eq!(
                sum, side.lowered.total,
                "{} lowers {} bytes and its listed fields {sum}: a field is missing from \
                 its table here, so no rule holds it",
                pair.name, side.lowered.total
            );
        }
    }
}

#[test]
fn a_read_about_one_item_lowers_the_same_bytes_whatever_the_library() {
    let _alone = exclusive();
    for pair in measured().iter().filter(|p| p.shape == Shape::Item) {
        let (a, b) = (pair.small.lowered.total, pair.large.lowered.total);
        assert_eq!(
            a,
            b,
            "{} lowers {a} bytes against {SMALL} activities and {b} against {LARGE}; \
             `{}` grew. A read about one item carries something that grows with the \
             library, and the front end lifts every byte of it on the JavaScript thread.",
            pair.name,
            grown_field(pair)
        );
    }
}

#[test]
fn a_listing_lowers_no_more_bytes_per_row_for_a_larger_library() {
    let _alone = exclusive();
    for pair in measured().iter().filter(|p| p.shape != Shape::Item) {
        for (fa, fb) in pair
            .small
            .lowered
            .fields
            .iter()
            .zip(&pair.large.lowered.fields)
        {
            let (allowed, what) = match (fa.rows, fb.rows) {
                (Some(ra), Some(rb)) if ra > 0 => (
                    fa.bytes as f64 / ra as f64 * rb as f64 * MARGIN,
                    format!("{ra} rows and {rb} rows"),
                ),
                (Some(0), Some(rb)) if rb > 0 => panic!(
                    "{}.{} lists nothing against {SMALL} activities and {rb} rows against \
                     {LARGE}, so the fixture cannot hold its bytes per row",
                    pair.name, fa.name
                ),
                _ => (fa.bytes as f64 * MARGIN, "no rows".to_string()),
            };
            assert!(
                fb.bytes as f64 <= allowed,
                "{}.{} lowers {} bytes against {SMALL} activities and {} against {LARGE} \
                 for {what}, over the {allowed:.0} its rows allow. Each row carries more as \
                 the library grows, and the front end lifts every byte on the JavaScript thread.",
                pair.name,
                fa.name,
                fa.bytes,
                fb.bytes
            );
        }
    }
}

#[test]
fn no_read_allocates_faster_than_the_rows_it_returns() {
    let _alone = exclusive();
    for pair in measured() {
        // An item read's work stays level, whatever its rows did.
        let growth = work_growth(&pair);
        let (a, b) = (&pair.small, &pair.large);
        // The count, not the bytes: a list's capacity doubles, so the bytes
        // it allocates step by powers of two while its rows grow smoothly.
        let within = b.allocations as f64 <= a.allocations as f64 * growth * MARGIN;
        if ALLOCATES_PER_ROUTE_GROUP.contains(&pair.name) {
            assert!(
                !within,
                "{} now allocates no faster than its rows; take it off \
                 ALLOCATES_PER_ROUTE_GROUP so this rule holds it",
                pair.name
            );
            continue;
        }
        assert!(
            within,
            "{} makes {} allocations of {} bytes against {SMALL} activities and {} of {} \
             against {LARGE}, while its rows grew {growth:.1}x. It allocates per activity, \
             section or group it does not return.",
            pair.name, a.allocations, a.allocated_bytes, b.allocations, b.allocated_bytes
        );
    }
}

/// Reads whose steps are known to grow faster than the rule allows. Each must
/// still fail the step rule; once it passes, take it off this list so the rule
/// holds it from then on.
const STEPS_PER_LIBRARY_ROW: &[&str] = &[];

/// How many times dearer, in steps, a read may get for three times the
/// library. A listing keeps to its rows. A fold may read the library once, so
/// it keeps to the library's growth, which a loop inside a loop over the
/// activities would exceed threefold. A read about one item looks things up,
/// and stays under what the in-crate step table has long allowed it.
fn step_growth(pair: &Pair) -> f64 {
    match pair.shape {
        Shape::Item => 2.6,
        Shape::Listing => row_growth(pair) * MARGIN,
        Shape::Fold => LARGE as f64 / SMALL as f64 * MARGIN,
    }
}

#[test]
fn no_read_steps_through_more_rows_than_the_rows_it_returns() {
    let _alone = exclusive();
    for pair in measured() {
        let allowed = pair.small.steps as f64 * step_growth(&pair);
        let within = pair.large.steps as f64 <= allowed;
        if STEPS_PER_LIBRARY_ROW.contains(&pair.name) {
            assert!(
                !within,
                "{} now steps no faster than its rows; take it off STEPS_PER_LIBRARY_ROW \
                 so this rule holds it",
                pair.name
            );
            continue;
        }
        assert!(
            within,
            "{} takes {} steps of SQLite against {SMALL} activities and {} against {LARGE}, \
             over the {allowed:.0} its rows allow. It scans rather than looks up, and it \
             blocks the JavaScript thread for every step.",
            pair.name, pair.small.steps, pair.large.steps
        );
    }
}

/// The map read with no layer: the window fold every layered read pays too.
const MAP_BASE: &str = "map_screen_data";

/// The map reads that add a layer of route lines or sections to the base read.
const MAP_LAYERED: &[&str] = &[
    "map_screen_data_with_route_lines",
    "map_screen_data_with_sections",
    "map_screen_data_with_both",
];

#[test]
fn a_map_layer_works_no_faster_than_the_lines_it_lists() {
    let _alone = exclusive();
    let pairs = measured();
    let base = pairs
        .iter()
        .find(|p| p.name == MAP_BASE)
        .expect("the base map read is measured");
    for pair in pairs.iter().filter(|p| MAP_LAYERED.contains(&p.name)) {
        // The base read folds the window, so what the layer adds over it is
        // the layer's own work, and a layer is a listing.
        let growth = row_growth(pair) * MARGIN;
        let added = |of: fn(&Measured) -> usize| {
            (
                of(&pair.small).saturating_sub(of(&base.small)),
                of(&pair.large).saturating_sub(of(&base.large)),
            )
        };
        for (what, (small, large)) in [
            ("steps of SQLite", added(|m| m.steps)),
            ("allocations", added(|m| m.allocations)),
        ] {
            assert!(
                small > 0,
                "{} adds no {what} over {MAP_BASE} against {SMALL} activities, so its \
                 layer is not read and this rule holds nothing",
                pair.name
            );
            let allowed = small as f64 * growth;
            assert!(
                large as f64 <= allowed,
                "{} adds {small} {what} over {MAP_BASE} against {SMALL} activities and \
                 {large} against {LARGE}, over the {allowed:.0} its lines allow. The layer \
                 reads the library rather than the lines it lists, and the map pays for it \
                 on every read.",
                pair.name
            );
        }
    }
}

// ------------------------------------------------------------ one new activity

/// What storing one activity cost.
struct Stored {
    /// Peak live bytes on every thread, the detector's included.
    peak: isize,
    /// Steps taken on the engine's connection.
    steps: usize,
    /// Rows written on the engine's connection, triggers' included.
    rows: u64,
    /// Rankings that read the catalogue on the engine's connection.
    locked_ranks: usize,
    /// Sections the catalogue holds after the store.
    sections: usize,
    /// Bytes of the evidence cache row, which each apply rewrites whole.
    evidence_bytes: usize,
    /// Bytes of the evidence cluster and member rows, written and cleared with it.
    member_bytes: usize,
    /// Bytes of the section identity registry, rewritten inside every catalogue
    /// transaction.
    registry_bytes: usize,
}

/// Lifecycle rows given to one live section for each `SMALL` activities of the
/// library, so the larger library's section has the longer history.
const HISTORY_PER_SMALL_LIBRARY: usize = 20;

/// The most bytes a store may write into the evidence cache row, the identity
/// registry or the evidence member rows for each activity of the library. A
/// row is rewritten whole by every store, so its size is the write's size. The
/// cache measured 0.79 MB compressed at 256 activities, about 3.1 KB each, and
/// the figures here are that rounded up for the cache and the registry, and
/// the ids a member row repeats for the members.
const EVIDENCE_BYTES_PER_ACTIVITY: usize = 3_200;
const REGISTRY_BYTES_PER_ACTIVITY: usize = 3_200;
const MEMBER_BYTES_PER_ACTIVITY: usize = 256;

/// The most live bytes a store may add at its peak for each activity the
/// library holds, measured at about 8.2 KB and rounded up.
const PEAK_BYTES_PER_ACTIVITY: f64 = 10_000.0;

/// The sum of the one-column query `sql` on the engine's connection.
fn stored_bytes(engine: &mut PersistentEngine, sql: &str) -> usize {
    engine
        .measurement_connection()
        .query_row(sql, [], |r| r.get::<_, i64>(0))
        .expect("count the stored bytes") as usize
}

/// Stores one activity on ground the library already holds, then does what a
/// sync does after it: regroups, detects, applies what the detector found and
/// ranks the catalogue. The library is a file, as on a phone, so the ranking
/// can read it on a connection of its own.
fn store_one_activity(library: usize) -> Stored {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("library.db");
    let mut engine = seed_spaced(
        PersistentEngine::new(path.to_str().expect("path")).expect("engine"),
        library,
        WEEK,
    );
    let first = engine.detect_sections_background();
    let (main, cache_update) = first.recv_with_cache();
    let (sections, processed) = main.expect("the first detection ran and answered");
    engine
        .apply_sections_with_cache(sections, cache_update)
        .expect("apply the first detection");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save processed ids");
    engine.get_groups();

    // A live section carries a ledger that is longer in a larger library, as a
    // section does that has been recut and renamed through many syncs.
    let live = engine
        .get_sections()
        .iter()
        .find(|s| !s.is_user_defined)
        .or_else(|| engine.get_sections().first())
        .map(|s| s.id.clone())
        .expect("the first detection left a live section");
    for _ in 0..HISTORY_PER_SMALL_LIBRARY * library / SMALL {
        engine
            .append_section_history(&live, "reference_reset", None, None)
            .expect("give the live section a history");
    }

    let locked_before = locked_rank_passes();
    let (rows, peak) = peak_above_start(|| {
        let (rows, steps) = steps_in(&mut engine, |e| {
            let written_before = e.measurement_connection().total_changes();
            let id = "new".to_string();
            e.add_activity(id.clone(), track(0), "Ride".into())
                .expect("add the activity");
            e.update_activity_metadata(
                &id,
                Some(NOW + WEEK),
                Some("ride"),
                Some(12_345.0),
                Some(3_600),
            )
            .expect("metadata");
            e.set_time_streams_flat(
                std::slice::from_ref(&id),
                &(0..POINTS_PER_TRACK as u32).collect::<Vec<_>>(),
                &[0],
            );
            assert!(
                !e.get_groups().is_empty(),
                "no route groups after the store"
            );
            let handle = e.detect_sections_background();
            let (main, cache_update) = handle.recv_with_cache();
            // A refused run answers nothing, and applying an empty catalogue
            // would pass this gate having measured no detection at all.
            let (sections, processed) = main.expect("the detection ran and answered");
            assert!(
                cache_update.is_some(),
                "the second detection owed no cache update against {library} activities"
            );
            assert!(
                sections.iter().any(|s| !s.is_user_defined),
                "the second detection found no derived section against {library} activities"
            );
            e.apply_sections_with_cache(sections, cache_update)
                .expect("apply the detection");
            e.save_processed_activity_ids(&processed)
                .expect("save processed ids");
            e.measurement_connection().total_changes() - written_before
        });
        STEPS.store(steps, Ordering::Relaxed);
        rows
    });
    let locked_ranks = locked_rank_passes() - locked_before;
    // The store still ranks: every section the catalogue holds after it
    // carries a score.
    let unranked: Vec<&str> = engine
        .get_sections()
        .iter()
        .filter(|s| s.rank.is_none())
        .map(|s| s.id.as_str())
        .collect();
    assert!(
        unranked.is_empty(),
        "storing one activity left {unranked:?} without a score against {library} activities"
    );
    let evidence_bytes = stored_bytes(
        &mut engine,
        "SELECT COALESCE(SUM(length(cache) + length(folded_ids)), 0) FROM evidence_cache",
    );
    let member_bytes = stored_bytes(
        &mut engine,
        "SELECT COALESCE((SELECT SUM(length(sport) + 8 + length(activity_id))
                           FROM evidence_cluster_members), 0)
              + COALESCE((SELECT SUM(length(sport) + 16) FROM evidence_clusters), 0)",
    );
    let registry_bytes = stored_bytes(
        &mut engine,
        "SELECT COALESCE(SUM(length(blob)), 0) FROM identity_state WHERE key = 'section_identity'",
    );
    let sections = engine.get_sections().len();
    Stored {
        peak,
        sections,
        steps: STEPS.load(Ordering::Relaxed),
        rows,
        locked_ranks,
        evidence_bytes,
        member_bytes,
        registry_bytes,
    }
}

#[test]
fn storing_one_activity_costs_the_same_in_a_larger_library() {
    let _alone = exclusive();
    let small = store_one_activity(SMALL);
    let large = store_one_activity(LARGE);
    let (peak_small, steps_small, rows_small) = (small.peak, small.steps, small.rows);
    let (peak_large, steps_large, rows_large) = (large.peak, large.steps, large.rows);
    // Ranking reads every pass, every activity's sport and date and every
    // track's size, so on the engine's connection it holds every reader up
    // for a time that follows the library. It reads on a connection of its
    // own, and the engine's takes only the scores that moved.
    assert_eq!(
        (small.locked_ranks, large.locked_ranks),
        (0, 0),
        "storing one activity ranked the catalogue on the engine's connection \
         against {SMALL} and {LARGE} activities"
    );
    println!(
        "one activity: peak {peak_small} B, {steps_small} steps and {rows_small} rows written \
         against {SMALL} activities, {peak_large} B, {steps_large} steps and {rows_large} rows \
         against {LARGE}"
    );
    // The detector holds every pooled activity's evidence while it folds the
    // new one in, so the peak follows the library by a bounded number of bytes
    // for each activity and no more.
    let peak_ceiling = peak_small as f64 + PEAK_BYTES_PER_ACTIVITY * (LARGE - SMALL) as f64;
    assert!(
        peak_large as f64 <= peak_ceiling,
        "storing one activity peaked at {peak_large} B against {LARGE} activities and \
         {peak_small} B against {SMALL}, over the {PEAK_BYTES_PER_ACTIVITY} B for each \
         activity added that it is allowed."
    );
    // Forming a section re-scores the sections the catalogue holds and writes
    // each one's score rows, and every row marks the link feed, so rows follow
    // the sections. Rows that follow the activities beyond that are a rewrite
    // of rows the store did not change.
    let sections_growth = large.sections as f64 / small.sections as f64;
    assert!(
        rows_large as f64 <= rows_small as f64 * sections_growth * MARGIN,
        "storing one activity wrote {rows_large} rows against {} sections and \
         {rows_small} against {}. It rewrites rows of every route or section it did \
         not change.",
        large.sections,
        small.sections
    );
    // The reads may still take a row of every activity, so the steps may
    // follow the library. A loop inside a loop over the activities would take
    // nine times as many. Set STEP_TRACE to print the statements the steps
    // are charged to.
    let ceiling = LARGE as f64 / SMALL as f64 * MARGIN;
    assert!(
        steps_large as f64 <= steps_small as f64 * ceiling,
        "storing one activity took {steps_large} steps against {LARGE} activities and \
         {steps_small} against {SMALL}, over the {ceiling:.1}x the library's growth allows."
    );
    // The evidence row, its member rows and the identity registry are one row
    // or a few whatever their size, so the rows and steps above cannot see
    // them grow. Each is written whole by every store, so its bytes are the
    // write. Each stays under a ceiling per activity and follows the library
    // no faster than it does.
    println!(
        "stored bytes against {SMALL} and {LARGE} activities: evidence {} and {}, members {} \
         and {}, registry {} and {}",
        small.evidence_bytes,
        large.evidence_bytes,
        small.member_bytes,
        large.member_bytes,
        small.registry_bytes,
        large.registry_bytes
    );
    for (name, per_activity, at_small, at_large) in [
        (
            "the evidence cache row",
            EVIDENCE_BYTES_PER_ACTIVITY,
            small.evidence_bytes,
            large.evidence_bytes,
        ),
        (
            "the evidence member rows",
            MEMBER_BYTES_PER_ACTIVITY,
            small.member_bytes,
            large.member_bytes,
        ),
        (
            "the identity registry",
            REGISTRY_BYTES_PER_ACTIVITY,
            small.registry_bytes,
            large.registry_bytes,
        ),
    ] {
        assert!(
            at_small > 0 && at_large > 0,
            "{name} is empty after a detection against {SMALL} and {LARGE} activities, so \
             the store wrote nothing to measure"
        );
        assert!(
            at_small <= per_activity * SMALL && at_large <= per_activity * LARGE,
            "{name} holds {at_small} B against {SMALL} activities and {at_large} B against \
             {LARGE}, over {per_activity} B an activity. A store writes it whole."
        );
        assert!(
            at_large as f64 <= at_small as f64 * ceiling,
            "{name} holds {at_large} B against {LARGE} activities and {at_small} B against \
             {SMALL}, growing faster than the library does."
        );
    }
}
