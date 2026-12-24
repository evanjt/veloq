//! Where the athlete stands: fitness, fatigue and form, the totals of each
//! period against the one before, and the recent weeks and months.

use ratatui::Frame;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::style::Stylize;
use ratatui::text::{Line, Span};
use serde_json::Value;

use super::{FITNESS, View, fitness, fitness_screen, insights_data, insights_key};
use crate::dash::app::{Ask, Desk};
use crate::dash::figures::{NONE, Read, count, day, hours, month_name, signed, spelled, whole};
use crate::dash::palette::{Hue, Palette};
use crate::dash::parts::{Column, Total, note, table, titled};

pub struct Summary;

/// The period fitness, fatigue and form are drawn over.
pub(super) const DAYS: i64 = 90;

const TOTALS: [Column; 5] = [
    Column::text("Period", 8),
    Column::figure("Activities"),
    Column::figure("Time"),
    Column::figure("Distance"),
    Column::figure("Load"),
];

/// Fitness, fatigue and form of the newest day the wellness answer prints a
/// fitness for.
pub(super) fn form_line(wellness: &Value) -> Option<String> {
    let text_at = |name: &str, at: usize| {
        wellness
            .rows(name)
            .get(at)
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
    };
    let at = wellness
        .rows("fitnessText")
        .iter()
        .rposition(|text| text.as_str().is_some_and(|text| !text.is_empty()))?;
    let mut text = format!(
        "Fitness {}   Fatigue {}",
        text_at("fitnessText", at)?,
        text_at("fatigueText", at).unwrap_or(NONE)
    );
    if let Some(form) = text_at("formText", at) {
        text += &format!("   Form {form}");
    }
    if let Some(zone) = text_at("formZone", at) {
        text += &format!(" ({})", spelled(zone));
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

const RECENT: [Column; 5] = [
    Column::text("", 7),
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
    let rows = rows.into_iter().map(|(name, stats)| {
        let [activities, time, distance, load] = totals(stats, desk);
        vec![name, load, time, distance, activities]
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
        let insights = desk.at(&insights_key(desk));
        let key = fitness::wellness(DAYS, desk).key;
        match desk.missing(&key) {
            Some(words) => note(frame, form, words),
            None => match form_line(desk.at(&key)) {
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

        // The bars come first where the height is short, then the areas, and the
        // figures under the bars only where the screen is tall.
        let tables = if rest.height >= 28 {
            (rest.height - 18).min(12)
        } else {
            0
        };
        // Ten rows give each area a header and two rows, which form needs to
        // hang below zero.
        let bars = if rest.height >= 12 {
            rest.height.saturating_sub(10).clamp(4, 7)
        } else {
            rest.height.min(7)
        };
        let [load, recents, figures] = Layout::vertical([
            Constraint::Min(0),
            Constraint::Length(bars + 1),
            Constraint::Length(tables),
        ])
        .areas(rest);
        if load.height >= 6 {
            fitness::draw_load(DAYS, desk, frame, load);
        }

        let halves = |area: Rect| {
            let [weeks, _, months] = Layout::horizontal([
                Constraint::Fill(1),
                Constraint::Length(2),
                Constraint::Fill(1),
            ])
            .areas(area);
            (weeks, months)
        };
        // A blank row parts the bars from what is above them.
        let recents = Rect {
            y: recents.y.saturating_add(1).min(recents.bottom()),
            height: recents.height.saturating_sub(1),
            ..recents
        };
        let by_week: Vec<(String, &Value)> = insights
            .rows("weeklyTotals")
            .iter()
            .map(|week| {
                let name = day(week.num("start"));
                let name = name.rsplit_once(' ').map_or("", |(day, _)| day);
                let mark = if week.yes("partial") { "…" } else { "" };
                (format!("{name}{mark}"), &week["stats"])
            })
            .collect();
        let by_month: Vec<(String, &Value)> = screen
            .rows("months")
            .iter()
            .map(|month| {
                let name = month_name(month.num("month").unwrap_or(0.0) as i64);
                let year = month.num("year").unwrap_or(0.0);
                (format!("{name} {year:.0}"), &month["stats"])
            })
            .collect();
        let (weeks, months) = halves(recents);
        load_bars(desk, frame, weeks, "Weekly load", "weeks", &by_week);
        load_bars(desk, frame, months, "Monthly load", "months", &by_month);
        if tables > 0 {
            let (weeks, months) = halves(figures);
            let by_week = by_week.into_iter().rev().collect();
            recent(frame, weeks, desk, "Weeks", &key, by_week);
            let by_month = by_month.into_iter().rev().collect();
            recent(frame, months, desk, "Months", FITNESS, by_month);
        }
    }
}

/// The load of each period as bars, oldest first.
fn load_bars(
    desk: &Desk,
    frame: &mut Frame,
    area: Rect,
    name: &str,
    unit: &str,
    rows: &[(String, &Value)],
) {
    let totals: Vec<Total> = rows
        .iter()
        .map(|(period, stats)| Total {
            period: period.clone(),
            value: stats.num("totalTss"),
        })
        .collect();
    let span = format!("{} {unit}", totals.len());
    desk.bars(
        frame,
        area,
        name,
        Hue::Fitness,
        &totals,
        &span,
        whole,
        whole,
    );
}
