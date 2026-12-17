//! Where the athlete stands: fitness, fatigue and form, the totals of each
//! period against the one before, and the recent weeks and months.

use ratatui::Frame;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::Stylize;
use ratatui::text::{Line, Span};
use serde_json::Value;

use super::{FITNESS, View, fitness, fitness_screen, insights_data, insights_key};
use crate::dash::app::{Ask, Desk};
use crate::dash::figures::{Read, count, day, hours, month_name, signed, spelled};
use crate::dash::palette::{Hue, Palette};
use crate::dash::parts::{Column, bar, note, table, titled};

pub struct Summary;

/// The period fitness, fatigue and form are drawn over.
const DAYS: i64 = 90;

/// The cells of the longest week's or month's bar.
const BAR: usize = 4;

const TOTALS: [Column; 5] = [
    Column::text("Period", 8),
    Column::figure("Activities"),
    Column::figure("Time"),
    Column::figure("Distance"),
    Column::figure("Load"),
];

/// Fitness, fatigue and form of the newest day that has them.
pub(super) fn form_line(form: &Value) -> Option<String> {
    let fitness = form.num("ctl")?;
    let mut text = format!(
        "Fitness {}   Fatigue {}",
        count(Some(fitness)),
        count(form.num("atl"))
    );
    if !form.word("formText").is_empty() {
        text += &format!("   Form {}", form.word("formText"));
    }
    if !form.word("formZone").is_empty() {
        text += &format!(" ({})", spelled(form.word("formZone")));
    }
    Some(text)
}

/// The move of one figure against the period before, when both periods are whole
/// on the phone and it is not flat.
fn change(paint: Palette, comparison: &Value, figure: &str) -> Span<'static> {
    let held = |name: &str| comparison.word(name) != "notFetched";
    let trend = &comparison[figure];
    match (trend.num("percent"), trend.num("change")) {
        (Some(percent), Some(change)) if held("currentCoverage") && held("previousCoverage") => {
            let hue = if change < 0.0 { Hue::Down } else { Hue::Up };
            let said = format!(" {:>5}", signed(percent.abs().copysign(change), "%"));
            Span::styled(said, paint.fg(hue))
        }
        _ => Span::from(" ".repeat(6)),
    }
}

/// The four figures of a period's totals.
fn totals(stats: &Value, desk: &Desk) -> [String; 4] {
    [
        count(stats.num("count")),
        hours(stats.num("totalDuration")),
        desk.units().distance(stats.num("totalDistance")),
        count(stats.num("totalTss")),
    ]
}

fn compared(name: &str, comparison: &Value, desk: &Desk) -> Vec<Line<'static>> {
    let [activities, time, distance, load] = totals(&comparison["currentStats"], desk);
    let moved = |text: String, figure: &str| {
        Line::from(vec![
            Span::from(text),
            change(desk.paint, comparison, figure),
        ])
    };
    vec![
        Line::from(name.to_owned()),
        moved(activities, "count"),
        moved(time, "duration"),
        moved(distance, "distance"),
        moved(load, "load"),
    ]
}

const RECENT: [Column; 6] = [
    Column::text("", 7),
    Column::word(""),
    Column::figure("Load"),
    Column::figure("Time"),
    Column::figure("Distance"),
    Column::figure("No."),
];

fn recent(
    frame: &mut Frame,
    area: Rect,
    desk: &Desk,
    title: &str,
    key: &str,
    rows: Vec<(String, &Value)>,
) {
    let inner = titled(desk.paint, frame, area, title);
    if let Some(words) = desk.missing(key) {
        return note(frame, inner, words);
    }
    let most = rows
        .iter()
        .filter_map(|(_, stats)| stats.num("totalTss"))
        .fold(0.0, f64::max);
    let rows = rows.into_iter().map(|(name, stats)| {
        let [activities, time, distance, load] = totals(stats, desk);
        let share = stats.num("totalTss").unwrap_or(0.0) / most;
        vec![
            Line::from(name),
            Line::styled(bar(share, BAR), desk.paint.fg(Hue::Fitness)),
            Line::from(load),
            Line::from(time),
            Line::from(distance),
            Line::from(activities),
        ]
    });
    table(desk.paint, frame, inner, &RECENT, rows, None);
}

impl View for Summary {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        [fitness_screen(desk), fitness::wellness(DAYS, desk)]
            .into_iter()
            .chain(insights_data(desk))
            .collect()
    }

    fn hint(&self) -> &'static str {
        "1-9 0 - = tabs"
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let [form, periods, rest] = Layout::vertical([
            Constraint::Length(1),
            Constraint::Length(7),
            Constraint::Min(0),
        ])
        .areas(area);
        let key = insights_key(desk);
        let insights = desk.at(&key);
        match desk.missing(&key) {
            Some(words) => note(frame, form, words),
            None => match form_line(&insights["form"]) {
                Some(text) => frame.render_widget(Line::from(text).bold(), form),
                None => note(frame, form, "No fitness on the phone yet."),
            },
        }

        let screen = desk.at(FITNESS);
        let inner = titled(
            desk.paint,
            frame,
            periods,
            "Totals to now, against the same span before",
        );
        if let Some(words) = desk.missing(FITNESS) {
            note(frame, inner, words);
        } else {
            let periods = &screen["comparisons"];
            let rows = [
                ("Week", &periods["week"]),
                ("Month", &periods["month"]),
                ("3 months", &periods["threeMonths"]),
                ("6 months", &periods["sixMonths"]),
                ("Season", &screen["seasonYear"]),
            ];
            table(
                desk.paint,
                frame,
                inner,
                &TOTALS,
                rows.map(|(name, comparison)| compared(name, comparison, desk)),
                None,
            );
        }

        // The plot takes what the recent weeks leave, where that is enough to
        // read.
        let tables = if rest.height >= 12 {
            (rest.height / 2).min(12)
        } else {
            rest.height
        };
        let [load, recents] =
            Layout::vertical([Constraint::Min(0), Constraint::Length(tables)]).areas(rest);
        if !load.is_empty() {
            fitness::draw_load(DAYS, desk, frame, load);
        }

        let [weeks, _, months] = Layout::horizontal([
            Constraint::Fill(1),
            Constraint::Length(1),
            Constraint::Fill(1),
        ])
        .areas(recents);
        let by_week = insights.rows("weeklyTotals").iter().rev().map(|week| {
            let name = day(week.num("start"));
            let name = name.rsplit_once(' ').map_or("", |(day, _)| day);
            let mark = if week.yes("partial") { "…" } else { "" };
            (format!("{name}{mark}"), &week["stats"])
        });
        recent(frame, weeks, desk, "Weeks", &key, by_week.collect());
        let by_month = screen.rows("months").iter().rev().map(|month| {
            let name = month_name(month.num("month").unwrap_or(0.0) as i64);
            let year = month.num("year").unwrap_or(0.0);
            (format!("{name} {year:.0}"), &month["stats"])
        });
        recent(frame, months, desk, "Months", FITNESS, by_month.collect());
    }
}
