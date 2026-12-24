//! What the phone found in the recent weeks: section records, sections and
//! routes changing, heart rate at the same effort, and the week against the
//! ones before. The verdicts are the engine's.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::Rect;
use ratatui::style::Stylize;
use ratatui::text::Line;
use serde_json::Value;
use veloq_link::window::day_of;

use super::{Act, Scroll, View, fitness, insights_data, insights_key, summary};
use crate::dash::app::{Ask, Desk, Hit};
use crate::dash::figures::{
    Read, Units, clock, count, hours, many, month_name, short_day, signed, spelled, with_unit,
};
use crate::dash::palette::{Hue, Palette};
use crate::dash::parts::note;
use chrono::Datelike;

#[derive(Default)]
pub struct Insights {
    scroll: Scroll,
}

/// A heading and its lines, or a word for there being none.
fn part(
    paint: Palette,
    lines: &mut Vec<Line<'static>>,
    title: &str,
    rows: Vec<String>,
    none: &str,
) {
    if !lines.is_empty() {
        lines.push(Line::default());
    }
    lines.push(Line::styled(title.to_owned(), paint.fg(Hue::Accent)).bold());
    if rows.is_empty() {
        lines.push(Line::from(format!("  {none}")).dim());
    }
    lines.extend(rows.into_iter().map(|row| Line::from(format!("  {row}"))));
}

fn week(comparison: &Value, against: &str) -> Option<String> {
    let load = comparison.word("metric") == "tss";
    let figure = |member: &str| {
        let value = comparison.num(member);
        if load { count(value) } else { hours(value) }
    };
    let ratio = comparison.num("ratio")?;
    Some(format!(
        "{} {} against {} {against}, {}",
        if load { "Load" } else { "Time" },
        figure("current"),
        figure("previous"),
        signed(ratio * 100.0, "%")
    ))
}

fn records(data: &Value) -> Vec<String> {
    data.rows("recentPrs")
        .iter()
        .map(|record| {
            let before = record
                .num("previousBestTime")
                .map_or_else(String::new, |time| {
                    format!(", {} before", clock(Some(time)))
                });
            format!(
                "{:<28} {:>8}{before}   {}, {} ago",
                record.word("sectionName"),
                clock(record.num("bestTime")),
                spelled(record.word("sportType")),
                many(record.num("daysAgo"), "day"),
            )
        })
        .collect()
}

/// The word of a move on a section or a route, none when it is steady.
fn pace_word(trend: Option<f64>) -> Option<&'static str> {
    match trend {
        Some(trend) if trend > 0.0 => Some("faster"),
        Some(trend) if trend < 0.0 => Some("slower"),
        _ => None,
    }
}

fn sections(data: &Value) -> Vec<String> {
    data.rows("trendSections")
        .iter()
        .flat_map(|sport| sport.rows("sections").iter().map(move |row| (sport, row)))
        .filter_map(|(sport, section)| {
            let word = pace_word(section.num("trend"))?;
            Some(format!(
                "{:<28} {word}   recent median {}, best {}, {}   {}",
                section.word("sectionName"),
                clock(section.num("medianRecentSecs")),
                clock(section.num("bestTimeSecs")),
                many(section.num("traversalCount"), "time"),
                spelled(sport.word("sportType")),
            ))
        })
        .collect()
}

fn routes(data: &Value) -> Vec<String> {
    data.rows("routeInsights")
        .iter()
        .filter_map(|route| {
            let moved = pace_word(route.num("trend")).map(|word| {
                let by = route
                    .num("trendSeconds")
                    .map_or_else(String::new, |by| format!(" by {}", clock(Some(by.abs()))));
                format!("{word}{by}")
            });
            let record = route.yes("isRecentRecord").then(|| "a new best".to_owned());
            let said: Vec<String> = moved.into_iter().chain(record).collect();
            (!said.is_empty()).then(|| {
                format!(
                    "{:<28} {}   best {}, {}",
                    route.word("routeName"),
                    said.join(", "),
                    clock(route.num("bestTime")),
                    many(route.num("attemptCount"), "attempt"),
                )
            })
        })
        .collect()
}

fn efforts(data: &Value, units: Units) -> Vec<String> {
    data.rows("efficiencyTrends")
        .iter()
        .map(|trend| {
            let at = trend
                .num("referencePowerWatts")
                .map(|watts| with_unit(Some(watts), "W"))
                .or_else(|| {
                    let pace = trend.num("referencePaceSecsPerKm")?;
                    Some(units.speed_text("run", Some(1_000.0 / pace)))
                })
                .map_or_else(String::new, |effort| format!(" at {effort}"));
            let said = match trend.num("effortsNeeded") {
                Some(needed) if needed > 0.0 => {
                    format!(
                        "{} before it can be read",
                        many(Some(needed), "more effort")
                    )
                }
                _ => format!(
                    "{} ± {}{at}, {}",
                    signed(trend.num("hrChangeBpm").unwrap_or_default(), " bpm"),
                    count(trend.num("hrChangeIntervalBpm")),
                    compared(trend),
                ),
            };
            format!("{:<28} {said}", trend.word("sectionName"))
        })
        .collect()
}

/// What a heart rate claim compared: its recent activities against the ones
/// before them, back to the month the earlier block starts in.
fn compared(trend: &Value) -> String {
    let blocks = &trend["comparison"];
    let (Some(recent), Some(baseline)) = (blocks.num("recentCount"), blocks.num("baselineCount"))
    else {
        return format!("over {}", many(trend.num("effortCount"), "effort"));
    };
    let since = blocks
        .num("baselineFrom")
        .and_then(|secs| chrono::DateTime::from_timestamp(secs as i64, 0))
        .map_or_else(String::new, |at| {
            format!(
                ", back to {} {}",
                month_name(i64::from(at.month())),
                at.year()
            )
        });
    format!(
        "last {} against the {} before{since}",
        many(Some(recent), "activity"),
        count(Some(baseline)),
    )
}

fn recut(data: &Value, today: &str) -> Vec<String> {
    data.rows("recentSectionChanges")
        .iter()
        .map(|change| {
            format!(
                "{:<28} {}   {}",
                change.word("sectionName"),
                spelled(change.word("kind")),
                short_day(change.word("at"), today),
            )
        })
        .collect()
}

impl View for Insights {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        insights_data(desk)
            .into_iter()
            .chain([fitness::wellness(summary::DAYS, desk)])
            .collect()
    }

    fn hint(&self) -> &'static str {
        "↑↓ scroll"
    }

    fn key(&mut self, code: KeyCode, _: &Desk) -> Act {
        self.scroll.turn(code);
        Act::None
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        desk.hit(area, Hit::Pane(0));
        let key = insights_key(desk);
        if let Some(words) = desk.missing(&key) {
            return note(frame, area, words);
        }
        let data = desk.at(&key);
        let weeks = [
            week(&data["weekOverWeek"], "the week before"),
            week(&data["weekAgainstChronic"], "in an average week"),
        ];
        let hrv = &data["hrvTrend"];
        let body = summary::form_line(desk.at(&fitness::wellness(summary::DAYS, desk).key))
            .into_iter()
            .chain(hrv.num("latest").map(|latest| {
                format!(
                    "HRV {}, {} on average over {}",
                    with_unit(Some(latest), "ms"),
                    with_unit(hrv.num("avg"), "ms"),
                    many(hrv.num("dataPoints"), "day"),
                )
            }));
        let mut lines = Vec::new();
        part(
            desk.paint,
            &mut lines,
            "This week",
            weeks.into_iter().flatten().chain(body).collect(),
            "Nothing to set it against yet.",
        );
        part(
            desk.paint,
            &mut lines,
            "Section records",
            records(data),
            "No recent record.",
        );
        part(
            desk.paint,
            &mut lines,
            "Sections changing",
            sections(data),
            "Every section is steady.",
        );
        part(
            desk.paint,
            &mut lines,
            "Routes changing",
            routes(data),
            "Every route is steady.",
        );
        part(
            desk.paint,
            &mut lines,
            "Heart rate at the same effort",
            efforts(data, desk.units()),
            "Too few matched efforts yet.",
        );
        let recut = recut(data, &day_of(desk.now));
        if !recut.is_empty() {
            part(desk.paint, &mut lines, "Sections redrawn", recut, "");
        }
        self.scroll.draw(frame, area, lines);
    }
}
