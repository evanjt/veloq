//! The snapshots the widget captures render: the sample library in the app's
//! own words, the same shape with the longest words any locale has, a
//! 60-character activity name and five-digit values, an empty library, and a
//! library with rides and no wellness reading. All are composed here, so a
//! capture draws what the engine writes rather than a hand-kept copy.
//!
//! The files under `widget/fixtures/` are compared with what this composes, and
//! `VELOQ_WRITE_WIDGET_FIXTURES=1` rewrites them.

use super::super::*;

use crate::FfiWellnessSparklines;

const CLOCK: Clock = Clock {
    now_seconds: 1_733_360_000,
    now_wall_seconds: 1_733_360_000,
};

fn context(strings: &[(&str, &str)]) -> FfiWidgetContext {
    FfiWidgetContext {
        locale: "en-GB".to_string(),
        is_metric: true,
        strings: strings
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        ..Default::default()
    }
}

/// The words the app hands over for a change and its window.
fn english() -> FfiWidgetContext {
    context(&[
        ("metrics.fitness", "Fitness"),
        ("metrics.form", "Form"),
        ("metrics.hrv", "HRV"),
        (
            "summaryCardChange.window_one",
            "{{change}} in {{count}} day",
        ),
        (
            "summaryCardChange.window_other",
            "{{change}} in {{count}} days",
        ),
        ("summaryCardChange.period.7d", "{{change}} in 1 week"),
        ("summaryCardChange.period.1m", "{{change}} in 1 month"),
        ("summaryCardChange.period.3m", "{{change}} in 3 months"),
        ("summaryCardChange.period.6m", "{{change}} in 6 months"),
        ("summaryCardChange.period.1y", "{{change}} in 1 year"),
        ("period.short.7d", "1W"),
        ("period.short.1m", "1M"),
        ("period.short.3m", "3M"),
        ("period.short.6m", "6M"),
        ("period.short.1y", "1Y"),
        ("period.long.7d", "1 week"),
        ("period.long.1m", "1 month"),
        ("period.long.3m", "3 months"),
        ("period.long.6m", "6 months"),
        ("period.long.1y", "1 year"),
        ("time.daysCount_one", "{{count}} day"),
        ("time.daysCount_other", "{{count}} days"),
        (
            "systemSurfaces.spoken.change",
            "{{metric}} {{change}} over {{days}}",
        ),
        ("systemSurfaces.spoken.changeIn", "{{metric}} {{words}}"),
    ])
}

/// `days` values from `from` to `to` in even steps, to one decimal.
fn ramp(from: f64, to: f64, days: usize) -> Vec<f64> {
    let step = if days > 1 {
        (to - from) / (days - 1) as f64
    } else {
        0.0
    };
    (0..days)
        .map(|i| ((from + step * i as f64) * 10.0).round() / 10.0)
        .collect()
}

/// A library holding these loads and HRV, oldest first, the last entry today,
/// with form the difference of the rounded loads as the engine gives it.
fn library(fitness: &[f64], fatigue: &[f64], hrv: &[i32]) -> FfiWidgetSnapshotData {
    let whole = |line: &[f64]| line.iter().map(|v| v.round() as i32).collect::<Vec<_>>();
    let (fit, fat) = (whole(fitness), whole(fatigue));
    let form = fit.iter().zip(&fat).map(|(c, a)| c - a).collect();
    FfiWidgetSnapshotData {
        sparklines: Some(FfiWellnessSparklines {
            fitness_line: fitness.to_vec(),
            fatigue_line: fatigue.to_vec(),
            fitness: fit,
            fatigue: fat,
            form,
            hrv: hrv.to_vec(),
            ..Default::default()
        }),
        ..Default::default()
    }
}

fn plots(data: &FfiWidgetSnapshotData) -> Plots {
    compose(data, &english(), CLOCK).plots
}

/// A plot's window over `period`.
fn window<'a>(plot: Option<&'a Plot>, period: &str) -> Option<&'a PlotWindow> {
    plot?.periods.get(period)
}

/// A plot's month, the period the card opens on.
fn month(plot: Option<&Plot>) -> Option<&PlotWindow> {
    window(plot, "1m")
}

fn limits(plot: Option<&Plot>) -> Option<(i32, i32)> {
    month(plot)?.scale.as_ref().map(|s| (s.low, s.high))
}

fn words(plot: Option<&Plot>) -> Option<String> {
    month(plot)?.change.as_ref()?.words.clone()
}

/// Scenario: fatigue far above fitness shared one plot with it, so a month in
/// which fitness rose six points drew as a flat line along the bottom.
///
/// Expected behaviour: fitness is scaled on its own drawn window, fatigue on
/// its own, and the change is said over the days the plot draws.
#[test]
fn fatigue_far_above_fitness_leaves_fitness_its_own_scale() {
    // Twelve older days the plot does not draw, then the month it does.
    let mut fitness = vec![20.0; 12];
    fitness.extend(ramp(30.0, 36.0, 30));
    let mut fatigue = vec![10.0; 12];
    fatigue.extend(ramp(17.0, 61.0, 30));
    let p = plots(&library(&fitness, &fatigue, &[]));

    assert_eq!(limits(p.fitness.as_ref()), Some((28, 38)));
    assert_eq!(limits(p.fatigue.as_ref()), Some((17, 61)));
    let fit = p.fitness.as_ref().expect("a fitness plot");
    assert_eq!(
        fit.line.len(),
        42,
        "the line is every day held, up to a year"
    );
    assert_eq!(
        month(Some(fit)).unwrap().days,
        30,
        "the month draws its tail"
    );
    assert_eq!(fit.line.last(), Some(&36.0));
    let change = month(Some(fit)).unwrap().change.as_ref().expect("a change");
    assert_eq!(change.short, "+6");
    assert_eq!(change.words.as_deref(), Some("+6 in 1 month"));
    assert_eq!(change.spoken.as_deref(), Some("Fitness +6 in 1 month"));
    assert!(
        month(p.fatigue.as_ref()).unwrap().change.is_none(),
        "fatigue is never the headline"
    );
}

/// Scenario: a steady month on a plot ten points tall.
///
/// Expected behaviour: it sits in the middle of the plot and still looks steady.
#[test]
fn a_steady_month_widens_to_ten_points_about_its_middle() {
    let p = plots(&library(&ramp(61.4, 62.9, 30), &ramp(55.0, 56.0, 30), &[]));
    assert_eq!(limits(p.fitness.as_ref()), Some((57, 67)));
    assert_eq!(
        month(p.fitness.as_ref())
            .unwrap()
            .scale
            .as_ref()
            .unwrap()
            .mid,
        Some(62)
    );
    assert_eq!(words(p.fitness.as_ref()).as_deref(), Some("+2 in 1 month"));
}

/// Scenario: an athlete whose fitness runs past a hundred.
///
/// Expected behaviour: the range is the extremes, the change and its words are
/// whole, and an odd span has no midpoint.
#[test]
fn a_three_digit_fitness_keeps_its_extremes() {
    let p = plots(&library(
        &ramp(118.2, 131.4, 30),
        &ramp(100.0, 140.0, 30),
        &[],
    ));
    let fit = p.fitness.as_ref().unwrap();
    assert_eq!(limits(Some(fit)), Some((118, 132)));
    assert_eq!(
        month(Some(fit)).unwrap().scale.as_ref().unwrap().mid,
        Some(125)
    );
    assert_eq!(words(Some(fit)).as_deref(), Some("+13 in 1 month"));
}

/// Scenario: an athlete with less history than the plot spans.
///
/// Expected behaviour: the words give the days there are, and a single day
/// says no change at all.
#[test]
fn a_short_history_says_its_real_days_and_one_day_says_none() {
    let five = plots(&library(
        &ramp(40.0, 43.0, 5),
        &ramp(40.0, 50.0, 5),
        &[60, 61, 62, 63, 64],
    ));
    assert_eq!(
        words(five.fitness.as_ref()).as_deref(),
        Some("+3 in 5 days")
    );
    assert_eq!(words(five.hrv.as_ref()).as_deref(), Some("+4 in 5 days"));

    let one = plots(&library(&[40.0], &[45.0], &[60]));
    for (label, plot) in [
        ("fitness", &one.fitness),
        ("form", &one.form),
        ("hrv", &one.hrv),
    ] {
        assert!(
            month(plot.as_ref())
                .and_then(|w| w.change.as_ref())
                .is_none(),
            "{label}: one day has no change"
        );
    }
}

/// Scenario: HRV as the headline moves several milliseconds a day.
///
/// Expected behaviour: its plot is at least twenty milliseconds tall and says
/// its change in its own words.
#[test]
fn hrv_takes_a_twenty_millisecond_scale() {
    let hrv: Vec<i32> = (0..30).map(|i| 50 + (i % 9)).collect();
    let p = plots(&library(&ramp(40.0, 41.0, 30), &ramp(40.0, 41.0, 30), &hrv));
    let plot = p.hrv.as_ref().expect("an HRV plot");
    assert_eq!(limits(Some(plot)), Some((44, 64)));
    assert_eq!(
        month(Some(plot)).unwrap().change.as_ref().unwrap().short,
        "+2"
    );
    assert_eq!(plot.line.first(), Some(&50.0));
}

/// Scenario: form is read as a percentage of fitness, and its change was
/// worked out in points.
///
/// Expected behaviour: form's change is in the headline's unit, percentage
/// points of each day's own fitness, and form draws on its zones, not a scale.
#[test]
fn form_read_as_a_percentage_changes_in_percentage_points() {
    // Form runs from 40 - 50 = -10 to 50 - 45 = +5: -25 % to +10 %.
    let mut data = library(&ramp(40.0, 50.0, 30), &ramp(50.0, 45.0, 30), &[]);
    let points = plots(&data);
    let form = month(points.form.as_ref()).expect("a form plot");
    assert_eq!(form.change.as_ref().unwrap().short, "+15");
    assert!(form.scale.is_none(), "form draws on its zones");

    data.form_as_percent = true;
    let percent = plots(&data);
    let change = month(percent.form.as_ref())
        .unwrap()
        .change
        .as_ref()
        .unwrap();
    assert_eq!(change.short, "+35%");
    assert_eq!(change.words.as_deref(), Some("+35% in 1 month"));
}

/// Scenario: a context stored before the change words were handed over.
///
/// Expected behaviour: the short change still prints, and no words are made up.
#[test]
fn an_older_context_has_the_number_and_no_words() {
    let data = library(&ramp(30.0, 36.0, 30), &ramp(17.0, 61.0, 30), &[]);
    let p = compose(&data, &context(&[]), CLOCK).plots;
    let change = month(p.fitness.as_ref()).unwrap().change.as_ref().unwrap();
    assert_eq!(change.short, "+6");
    assert_eq!(change.words, None);
    assert_eq!(change.spoken, None);
}

/// Scenario: data from before the engine sent the lines with a decimal.
///
/// Expected behaviour: the whole numbers are drawn and scaled instead.
#[test]
fn whole_numbers_stand_in_for_a_missing_line() {
    let mut data = library(&ramp(30.0, 36.0, 30), &ramp(17.0, 61.0, 30), &[]);
    let sp = data.sparklines.as_mut().unwrap();
    sp.fitness_line.clear();
    sp.fatigue_line.clear();
    let p = plots(&data);
    assert_eq!(p.fitness.as_ref().unwrap().line.last(), Some(&36.0));
    assert_eq!(limits(p.fatigue.as_ref()), Some((17, 61)));
}

/// Scenario: a widget reads the plots out of the file by metric.
///
/// Expected behaviour: each plot sits under its metric's id, in camel case,
/// and an empty library writes none.
#[test]
fn the_file_keys_each_plot_by_metric() {
    let data = library(&ramp(30.0, 36.0, 30), &ramp(17.0, 61.0, 30), &[]);
    let json = serde_json::to_value(compose(&data, &english(), CLOCK)).unwrap();
    let fitness = &json["plots"]["fitness"]["periods"]["1m"];
    assert_eq!(fitness["days"], 30);
    assert_eq!(
        fitness["scale"],
        serde_json::json!({"low": 28, "high": 38, "mid": 33})
    );
    assert_eq!(fitness["change"]["words"], "+6 in 1 month");
    assert!(json["plots"].get("hrv").is_none(), "no HRV has no plot");

    let empty = serde_json::to_value(compose(&Default::default(), &english(), CLOCK)).unwrap();
    assert_eq!(empty["plots"], serde_json::json!({}));
}

/// Scenario: a plot's range has no whole midpoint, because its limits sum to an odd number.
///
/// Expected behaviour: the file carries the limits and no `mid` key at all, never a null that a
/// reader would take for a number.
#[test]
fn a_range_with_no_whole_midpoint_writes_no_mid_key() {
    let data = library(&ramp(30.0, 36.0, 30), &ramp(17.0, 60.0, 30), &[]);
    let json = serde_json::to_value(compose(&data, &english(), CLOCK)).unwrap();
    let scale = json["plots"]["fatigue"]["periods"]["1m"]["scale"]
        .as_object()
        .unwrap();
    assert_eq!(scale["low"], 17);
    assert_eq!(scale["high"], 60);
    assert!(
        !scale.contains_key("mid"),
        "no whole midpoint, no key: {scale:?}"
    );
    let text = serialise(&compose(&data, &english(), CLOCK));
    assert!(!text.contains("\"mid\":null"), "{text}");
}

/// Scenario: a widget draws the period as a button, and says it aloud.
///
/// Expected behaviour: the display carries each period's short and long label
/// in the app's words, in the order the card steps through them.
#[test]
fn the_display_names_every_period_short_and_long() {
    let data = library(&ramp(20.0, 30.0, 40), &ramp(20.0, 30.0, 40), &[]);
    let s = compose(&data, &english(), CLOCK);
    let got: Vec<(&str, &str, &str)> = s
        .display
        .period_labels
        .iter()
        .map(|l| (l.id, l.short.as_str(), l.long.as_str()))
        .collect();
    assert_eq!(
        got,
        [
            ("7d", "1W", "1 week"),
            ("1m", "1M", "1 month"),
            ("3m", "3M", "3 months"),
            ("6m", "6M", "6 months"),
            ("1y", "1Y", "1 year"),
        ]
    );
}

/// The periods the card steps through, with their days.
const PERIODS: [(&str, u32); 5] = [("7d", 7), ("1m", 30), ("3m", 90), ("6m", 180), ("1y", 365)];

/// Scenario: an athlete with over a year of fitness, fatigue and HRV.
///
/// Expected behaviour: each plot carries the last year of its line once, and
/// every period draws its own tail of it with its own limits and its change
/// said in the period's words.
#[test]
fn a_year_of_history_gives_every_period_its_tail_limits_and_words() {
    let hrv: Vec<i32> = (0..400).map(|i| 50 + (i % 11)).collect();
    let p = plots(&library(
        &ramp(20.0, 59.9, 400),
        &ramp(30.0, 50.0, 400),
        &hrv,
    ));
    let fit = p.fitness.as_ref().expect("a fitness plot");
    assert_eq!(fit.line.len(), 365, "one year, once");
    assert_eq!(p.form.as_ref().unwrap().values.len(), 365);

    let expected = [
        ("7d", "in 1 week"),
        ("1m", "in 1 month"),
        ("3m", "in 3 months"),
        ("6m", "in 6 months"),
        ("1y", "in 1 year"),
    ];
    for ((period, days), (_, said)) in PERIODS.iter().zip(expected) {
        for plot in [&p.fitness, &p.fatigue, &p.form, &p.hrv] {
            let w = window(plot.as_ref(), period).expect("every period");
            assert_eq!(
                w.span.as_deref(),
                Some(said.trim_start_matches("in ")),
                "{period}"
            );
        }
        for (label, plot) in [("fitness", &p.fitness), ("form", &p.form), ("hrv", &p.hrv)] {
            let w = window(plot.as_ref(), period).expect("every period");
            assert_eq!(w.days, *days, "{label} {period}");
            let words = w.change.as_ref().and_then(|c| c.words.clone()).unwrap();
            assert!(words.ends_with(said), "{label} {period}: {words}");
        }
        let fatigue = window(p.fatigue.as_ref(), period).unwrap();
        assert_eq!(fatigue.days, *days);
        assert!(fatigue.scale.is_some() && fatigue.change.is_none());
    }
    // A month rises from 57.0 to 59.9 and a year from 23.5: each scaled on its own days.
    assert_eq!(limits(p.fitness.as_ref()), Some((54, 64)));
    let year = window(Some(fit), "1y").unwrap();
    assert_eq!(year.scale.map(|s| (s.low, s.high)), Some((23, 60)));
    assert_eq!(year.change.as_ref().unwrap().short, "+36");
    assert_eq!(
        year.change.as_ref().unwrap().spoken.as_deref(),
        Some("Fitness +36 in 1 year")
    );
}

/// Scenario: an athlete twelve days into their library looks at three months.
///
/// Expected behaviour: three months draws the twelve days there are, and its
/// words give twelve days rather than a period it does not cover. A week,
/// which twelve days fill, is still a week.
#[test]
fn a_library_shorter_than_a_period_says_the_days_it_has() {
    let p = plots(&library(&ramp(40.0, 41.1, 12), &ramp(40.0, 45.0, 12), &[]));
    let quarter = window(p.fitness.as_ref(), "3m").unwrap();
    assert_eq!(quarter.days, 12);
    assert_eq!(quarter.span.as_deref(), Some("12 days"));
    let form = plots(&library(&ramp(40.0, 41.1, 60), &ramp(40.0, 45.0, 60), &[]));
    assert_eq!(
        window(form.form.as_ref(), "3m").unwrap().span.as_deref(),
        Some("60 days"),
        "form words its days like the lines do"
    );
    let change = quarter.change.as_ref().unwrap();
    assert_eq!(change.words.as_deref(), Some("+1 in 12 days"));
    assert_eq!(change.spoken.as_deref(), Some("Fitness +1 over 12 days"));
    let week = window(p.fitness.as_ref(), "7d").unwrap();
    assert_eq!(week.days, 7);
    assert!(
        week.change
            .as_ref()
            .unwrap()
            .words
            .as_deref()
            .unwrap()
            .ends_with("in 1 week")
    );
}

/// Scenario: the card is set to three months, and a context stored before the
/// card had a period.
///
/// Expected behaviour: the file names the card's period, and one month where
/// none is stored.
#[test]
fn the_file_names_the_cards_period() {
    let data = library(&ramp(30.0, 36.0, 30), &ramp(17.0, 61.0, 30), &[]);
    let mut ctx = english();
    assert_eq!(compose(&data, &ctx, CLOCK).summary_period, "1m");
    ctx.summary_card = Some(SummaryPrefs {
        period: "3m".to_string(),
        ..crate::persistence::summary_card_choice::default_choice()
    });
    assert_eq!(compose(&data, &ctx, CLOCK).summary_period, "3m");
    ctx.summary_card.as_mut().unwrap().period = String::new();
    assert_eq!(compose(&data, &ctx, CLOCK).summary_period, "1m");
}

/// Scenario: the widget and the feed card both draw an athlete's last 400
/// days of wellness, the widget from one read of a year.
///
/// Expected behaviour: for every period the widget's limits and change are the
/// ones the feed's read of that period gives.
#[test]
fn every_period_of_the_file_matches_the_feeds_read_of_it() {
    use crate::persistence::wellness::{WellnessRow, pooled::sparklines_to, today_iso};

    let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    let today = chrono::NaiveDate::parse_from_str(&today_iso(), "%Y-%m-%d").unwrap();
    let rows: Vec<WellnessRow> = (0..400)
        .map(|i| {
            let t = f64::from(i);
            let ctl = 45.0 + 15.0 * (t / 23.0).sin() + t / 40.0;
            WellnessRow {
                date: (today - chrono::Duration::days(399 - i64::from(i))).to_string(),
                ctl: Some((ctl * 10.0).round() / 10.0),
                atl: Some(((ctl + 12.0 * (t / 6.0).cos()) * 10.0).round() / 10.0),
                ramp_rate: None,
                hrv: Some(55.0 + f64::from(i % 13)),
                resting_hr: None,
                weight: None,
                sleep_secs: None,
                sleep_score: None,
                soreness: None,
                fatigue: None,
                stress: None,
                mood: None,
                motivation: None,
                raw: None,
            }
        })
        .collect();
    engine.upsert_wellness(&rows).expect("the wellness");

    let data = data_from(&engine.db, CLOCK);
    let p = compose(&data, &english(), CLOCK).plots;
    let short = |delta: i32| match delta {
        d if d > 0 => format!("+{d}"),
        d => d.to_string(),
    };
    let ends = |series: &[i32]| short(series.last().unwrap() - series.first().unwrap());
    for (period, days) in PERIODS {
        let feed = sparklines_to(&engine.db, days, &today_iso())
            .unwrap()
            .unwrap();
        let fit = window(p.fitness.as_ref(), period).unwrap();
        assert_eq!(fit.days as usize, feed.fitness.len(), "{period}");
        assert_eq!(fit.scale, feed.fitness_scale, "{period}");
        assert_eq!(
            fit.change.as_ref().unwrap().short,
            short(feed.fitness_delta.unwrap())
        );
        let fatigue = window(p.fatigue.as_ref(), period).unwrap();
        assert_eq!(fatigue.scale, feed.fatigue_scale, "{period}");
        let hrv = window(p.hrv.as_ref(), period).unwrap();
        assert_eq!(hrv.scale, feed.hrv_scale, "{period}");
        assert_eq!(
            hrv.change.as_ref().unwrap().short,
            ends(&feed.hrv),
            "{period}"
        );
        let form = window(p.form.as_ref(), period).unwrap();
        assert_eq!(
            form.change.as_ref().unwrap().short,
            ends(&feed.form),
            "{period}"
        );
    }
}
