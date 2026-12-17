//! The best efforts of each sport and the climbing rates over a period.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::Rect;
use ratatui::style::Stylize;
use ratatui::text::Line;
use serde_json::{Value, json};

use super::{Act, Choice, Scroll, View, period};
use crate::dash::app::{Ask, Desk, Hit};
use crate::dash::figures::{NONE, Read, clock, day, hours, many, or_none, with_unit};
use crate::dash::palette::Hue;
use crate::dash::parts::{note, titled};

pub struct Records {
    days: Choice<i64>,
    scroll: Scroll,
}

impl Default for Records {
    fn default() -> Self {
        Self {
            days: Choice::of(&[42, 90, 365, 0], 1),
            scroll: Scroll::default(),
        }
    }
}

/// What a checkpoint is called: its time for power, its distance for pace.
pub(super) fn checkpoint(row: &Value, desk: &Desk) -> String {
    match row.word("kind") {
        "mile" => "Mile".into(),
        "halfMarathon" => "Half marathon".into(),
        "marathon" => "Marathon".into(),
        "distance" => desk.units().length(row.num("checkpoint")),
        _ => hours(row.num("checkpoint")),
    }
}

/// The figure of a best: watts and watts a kilogram, or its time and pace.
pub(super) fn best(effort: &Value, sport: &str, desk: &Desk) -> String {
    if effort.word("kind") == "duration" {
        let share = effort
            .num("wattsPerKg")
            .map_or_else(String::new, |share| format!("  {share:.1} W/kg"));
        return format!("{}{share}", with_unit(effort.num("value"), "W"));
    }
    let pace = desk
        .units()
        .text(effort, "paceMetricText", "paceImperialText")
        .map_or_else(String::new, |pace| {
            format!("  {pace} {}", desk.units().pace_unit(sport))
        });
    format!("{}{pace}", clock(effort.num("time")))
}

/// The activity that holds a best, and its day.
fn holder(row: &Value) -> String {
    let activity = &row["activity"];
    if activity.word("name").is_empty() {
        return String::new();
    }
    format!(
        "{:<12} {}",
        day(activity.num("date")),
        activity.word("name")
    )
}

impl Records {
    fn ask(&self) -> Ask {
        let days = self.days.get();
        Ask::new("fitness.bestEfforts", json!({ "days": days as f64 })).named(days)
    }
}

impl View for Records {
    fn asks(&self, _: &Desk) -> Vec<Ask> {
        vec![self.ask()]
    }

    fn hint(&self) -> &'static str {
        "[ ] period  ↑↓ scroll"
    }

    fn key(&mut self, code: KeyCode, _: &Desk) -> Act {
        self.days.turn(code);
        self.scroll.turn(code);
        Act::None
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        desk.hit(area, Hit::Pane(0));
        let title = format!("Best efforts, {}", period(self.days.get()));
        let inner = titled(desk.paint, frame, area, title);
        let key = self.ask().key;
        if let Some(words) = desk.missing(&key) {
            return note(frame, inner, words);
        }
        let answer = desk.at(&key);
        let mut lines = Vec::new();
        for sport in answer.rows("sports") {
            let name = sport.word("sport");
            let family = desk.paint.fg(Hue::sport(name));
            lines.push(Line::styled(name.to_owned(), family).bold());
            if !sport.yes("fetched") {
                lines.push(Line::from("  The phone has not fetched this period yet.").dim());
            }
            for effort in sport.rows("efforts") {
                let new = if effort.yes("isNew") { "new" } else { "" };
                lines.push(Line::from(format!(
                    "  {:<14} {:<22} {new:<4}{}",
                    checkpoint(effort, desk),
                    best(effort, name, desk),
                    holder(effort),
                )));
            }
        }
        for climbing in answer.rows("climbing") {
            lines.push(Line::from(format!("Climbing rate, {}", climbing.word("sport"))).bold());
            for row in climbing.rows("bests") {
                let share = row
                    .num("wattsPerKg")
                    .map_or_else(String::new, |share| format!("  {share:.1} W/kg"));
                let rate = or_none(row.num("vam"), |vam| desk.units().climb(Some(vam)) + "/h");
                lines.push(Line::from(format!(
                    "  {:<14} {:<22}     {}",
                    hours(row.num("windowS")),
                    rate + &share,
                    holder(row),
                )));
            }
            if let Some(owed) = climbing.num("owed").filter(|owed| *owed > 0.0) {
                let owed = many(Some(owed), "activity");
                lines.push(Line::from(format!("  {owed} still being measured")).dim());
            }
        }
        if lines.is_empty() {
            lines.push(Line::from(format!("{NONE} No best effort in this period.")).dim());
        }
        self.scroll.draw(frame, inner, lines);
    }
}
