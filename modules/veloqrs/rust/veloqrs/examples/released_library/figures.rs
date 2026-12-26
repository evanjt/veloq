//! The figures an athlete reads off a library's screens, each under a name that
//! stays the same from release to release.
//!
//! A release's run of `released_library` writes them beside its library, read
//! through that release's own screens, and the upgrade test reads the same
//! names through this build's screens from the upgraded library. A read whose
//! shape a release lacks is written the release's way in the copy run at the
//! tag, under the same name, never renamed here.
//!
//! Every read is taken as of [`TODAY`], a fixed day after the library's last
//! activity, so a figure does not move with the day the test runs.

use std::collections::BTreeMap;
use veloqrs::PersistentEngine;

/// The day the screens are read on, the day after the library's last served
/// wellness day.
pub const TODAY: &str = "2025-10-26";
/// Midday of [`TODAY`] on the wall clock an activity's date is recorded in.
pub const NOW_WALL: i64 = 1_761_436_800 + 12 * 3_600;
/// The week the library's activities fall in, Monday to Monday.
const WEEK: (i64, i64) = (1_760_918_400, 1_761_523_200);
/// The month before it, for the week's comparison.
const MONTH: (i64, i64) = (1_759_276_800, 1_761_955_200);
/// The first day the calendar reads.
const CALENDAR_FIRST_DAY: &str = "2025-10-01";
/// The spans the fitness screen reads its trends over.
const SPANS: [u32; 2] = [42, 90];
/// The period the best efforts screen reads.
const BEST_EFFORT_DAYS: i64 = 365;

/// The named figures, sorted by name.
pub type Figures = BTreeMap<String, String>;

fn num(value: f64) -> String {
    format!("{value:.2}")
}

fn opt(value: Option<f64>) -> String {
    value.map_or_else(|| "none".to_string(), num)
}

/// A timestamp of the library's year as the float a screen window takes.
fn seconds(at: i64) -> f64 {
    f64::from(i32::try_from(at).expect("a date of the library's year fits in 32 bits"))
}

fn put(figures: &mut Figures, name: impl Into<String>, value: String) {
    figures.insert(name.into(), value);
}

fn totals(engine: &PersistentEngine, figures: &mut Figures) {
    for (period, (start, end)) in [("week", WEEK), ("month", MONTH)] {
        let stats = engine.get_period_stats(start, end);
        put(
            figures,
            format!("totals.{period}.count"),
            stats.count.to_string(),
        );
        put(
            figures,
            format!("totals.{period}.distance"),
            num(stats.total_distance),
        );
        put(
            figures,
            format!("totals.{period}.duration"),
            num(stats.total_duration),
        );
        put(
            figures,
            format!("totals.{period}.load"),
            num(stats.total_tss),
        );
    }
}

fn form_and_vitals(engine: &PersistentEngine, figures: &mut Figures) {
    let w = engine.wellness_summary();
    for (name, value) in [
        ("form.fitness", w.fitness),
        ("form.fatigue", w.fatigue),
        ("form.form", w.form),
        ("form.fitness_previous", w.fitness_previous),
        ("form.form_previous", w.form_previous),
        ("vitals.hrv", w.hrv),
        ("vitals.hrv_previous", w.hrv_previous),
        ("vitals.resting_hr", w.rhr),
        ("vitals.resting_hr_previous", w.rhr_previous),
        ("vitals.weight", w.weight),
        ("vitals.weight_previous", w.weight_previous),
    ] {
        put(figures, name, opt(value));
    }
    for (name, value) in [
        ("trend.fitness", w.fitness_trend),
        ("trend.form", w.form_trend),
        ("trend.hrv", w.hrv_trend),
        ("trend.resting_hr", w.rhr_trend),
        ("trend.weight", w.weight_trend),
    ] {
        put(figures, name, value.unwrap_or_else(|| "none".to_string()));
    }
}

fn fitness_screen(engine: &PersistentEngine, figures: &mut Figures) {
    let windows = veloqrs::FfiFitnessScreenWindows {
        heatmap_first_day: CALENDAR_FIRST_DAY.to_string(),
        heatmap_last_day: TODAY.to_string(),
        months: veloqrs::FfiTimestampRange {
            start_ts: seconds(MONTH.0),
            end_ts: seconds(MONTH.1),
        },
        families: Vec::new(),
        now_wall_seconds: seconds(NOW_WALL),
    };
    let screen = engine
        .fitness_screen_data(TODAY, &SPANS, &windows)
        .expect("read the fitness screen");
    put(
        figures,
        "thresholds.cycling_ftp",
        opt(screen.cycling_ftp_setting),
    );
    put(figures, "thresholds.running_lthr", opt(screen.running_lthr));
    put(
        figures,
        "thresholds.latest_eftp",
        opt(screen.ftp_trend.latest_ftp.map(f64::from)),
    );
    put(
        figures,
        "thresholds.previous_eftp",
        opt(screen.ftp_trend.previous_ftp.map(f64::from)),
    );
    for day in &screen.heatmap {
        if day.activity_count > 0 || day.intensity > 0 {
            put(
                figures,
                format!("calendar.{}.level", day.date),
                day.intensity.to_string(),
            );
            put(
                figures,
                format!("calendar.{}.count", day.date),
                day.activity_count.to_string(),
            );
        }
    }
    let week = &screen.comparisons.week;
    for (name, trend) in [
        ("count", &week.count),
        ("duration", &week.duration),
        ("distance", &week.distance),
        ("load", &week.load),
    ] {
        put(
            figures,
            format!("trend.week.{name}"),
            trend.as_ref().map_or_else(
                || "none".to_string(),
                |t| format!("{} {}", t.glyph, num(t.change)),
            ),
        );
    }
}

fn zones(engine: &PersistentEngine, activity_ids: &[&str], figures: &mut Figures) {
    for id in activity_ids {
        let detail = engine.activity_detail_data(id, 1);
        put(figures, format!("zones.{id}.max_hr"), num(detail.max_hr));
        for band in &detail.hr_zones {
            put(
                figures,
                format!("zones.{id}.hr.{}", band.zone),
                format!("{}-{} {}", band.min_bpm, band.max_bpm, num(band.seconds)),
            );
        }
        for band in &detail.power_zones {
            let top = band
                .max_watts
                .map_or_else(|| "open".to_string(), |w| w.to_string());
            put(
                figures,
                format!("zones.{id}.power.{}", band.zone),
                format!("{}-{top} {}", band.min_watts, num(band.seconds)),
            );
        }
    }
}

fn bests(engine: &PersistentEngine, figures: &mut Figures) {
    let clock = veloqrs::clock::Clock {
        now_seconds: NOW_WALL,
        now_wall_seconds: NOW_WALL,
    };
    let data = engine
        .best_efforts_data(BEST_EFFORT_DAYS, clock)
        .expect("read the best efforts");
    for sport in &data.sports {
        for effort in &sport.efforts {
            if effort.value.is_none() && effort.time.is_none() {
                continue;
            }
            put(
                figures,
                format!("bests.{}.{}", sport.sport, effort.checkpoint),
                format!(
                    "{} {} {}",
                    opt(effort.value),
                    opt(effort.time),
                    effort.activity_id.as_deref().unwrap_or("none")
                ),
            );
        }
    }
}

/// Lap times, record marks and visit counts of each named section.
fn sections(engine: &PersistentEngine, section_ids: &[String], figures: &mut Figures) {
    for id in section_ids {
        let detail = engine.section_detail_data(id);
        let Some(section) = detail.section else {
            continue;
        };
        let name = section.name.unwrap_or_else(|| id.clone());
        put(
            figures,
            format!("sections.{name}.visits"),
            section.visit_count.to_string(),
        );
        let performance = engine.section_detail_performance(id, 0, None, None);
        for record in &performance.lap_records {
            for lap in &record.laps {
                put(
                    figures,
                    format!("sections.{name}.lap.{}", lap.activity_id),
                    format!("{} {}", num(lap.time), lap.is_record),
                );
            }
        }
        put(
            figures,
            format!("sections.{name}.best"),
            opt(performance.chart_data.best_time_secs),
        );
        put(
            figures,
            format!("sections.{name}.best_forward_is_record"),
            performance.best_forward_is_record.to_string(),
        );
    }
}

/// Every figure, read through the screens of the build this is compiled into.
pub fn read(engine: &PersistentEngine, activity_ids: &[&str], section_ids: &[String]) -> Figures {
    let mut figures = Figures::new();
    totals(engine, &mut figures);
    form_and_vitals(engine, &mut figures);
    fitness_screen(engine, &mut figures);
    zones(engine, activity_ids, &mut figures);
    bests(engine, &mut figures);
    sections(engine, section_ids, &mut figures);
    figures
}
