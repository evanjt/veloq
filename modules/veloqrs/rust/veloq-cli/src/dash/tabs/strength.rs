//! Sets and volume by muscle, the balance of opposing muscles, and the saved
//! workouts.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::Line;
use serde_json::{Value, json};

use super::{Act, Choice, Cursor, View, period};
use crate::dash::app::{Ask, Desk, Hit};
use crate::dash::figures::{Read, count, many, or_none, signed, spelled};
use crate::dash::palette::{Hue, Palette};
use crate::dash::parts::{Column, bar, note, spark, table, titled};

const WORKOUTS: &str = "strength.workouts";

pub struct Strength {
    days: Choice<i64>,
    muscle: Cursor,
    /// How far the saved workouts are scrolled.
    workouts: std::cell::Cell<usize>,
}

impl Default for Strength {
    fn default() -> Self {
        Self {
            days: Choice::of(&[28, 90, 365], 0),
            muscle: Cursor::default(),
            workouts: std::cell::Cell::new(0),
        }
    }
}

fn sets(value: Option<f64>) -> String {
    or_none(value, |value| format!("{value:.1}"))
}

impl Strength {
    fn ask(&self, desk: &Desk) -> Ask {
        let days = self.days.get();
        Ask::new(
            "strength.screen",
            json!({ "nowWallSeconds": desk.now as f64, "periodDays": days }),
        )
        .named(days)
    }

    fn draw_muscles(&self, answer: &Value, desk: &Desk, frame: &mut Frame, area: Rect) {
        let summary = &answer["summary"];
        let title = format!(
            "{}: {}, {}",
            period(self.days.get()),
            many(summary.num("activityCount"), "workout"),
            many(summary.num("totalSets"), "set"),
        );
        let inner = titled(desk.paint, frame, area, title);
        let muscles = summary.rows("muscleVolumes");
        if muscles.is_empty() {
            return note(frame, inner, "No strength sets in this period.");
        }
        let symbol = answer.word("weightSymbol");
        let most = muscles
            .iter()
            .filter_map(|muscle| muscle.num("weightedSets"))
            .fold(0.0, f64::max);
        let paint = desk.paint.fg(Hue::Strength);
        let rows = muscles.iter().map(|muscle| {
            let share = muscle.num("weightedSets").unwrap_or(0.0) / most;
            let slug = muscle.word("slug");
            let progression = answer
                .rows("progressions")
                .iter()
                .find(|progression| progression.word("muscleSlug") == slug)
                .unwrap_or(&Value::Null);
            let change = progression
                .num("changePct")
                .map_or_else(Line::default, |change| {
                    let hue = if change < 0.0 { Hue::Down } else { Hue::Up };
                    Line::styled(signed(change, "%"), desk.paint.fg(hue))
                });
            vec![
                Line::from(spelled(slug)),
                Line::styled(bar(share, 4), paint),
                Line::from(sets(muscle.num("weightedSets"))),
                Line::from(count(muscle.num("totalReps"))),
                Line::from(format!("{} {symbol}", count(muscle.num("volume")))),
                Line::styled(spark(&progression.nums("weeklyWeightedSets"), 8), paint),
                change,
            ]
        });
        let columns = [
            Column::text("Muscle", 10),
            Column::word(""),
            Column::figure("Sets"),
            Column::figure("Reps"),
            Column::figure("Volume"),
            Column::word("Weeks"),
            Column::figure("Change"),
        ];
        desk.list(
            frame,
            inner,
            &columns,
            rows,
            self.muscle.place(muscles.len()),
        );
    }
}

fn draw_balance(paint: Palette, answer: &Value, frame: &mut Frame, area: Rect) {
    let inner = titled(paint, frame, area, "Balance, in sets");
    let pairs = answer["summary"].rows("balance");
    if pairs.is_empty() {
        return note(frame, inner, "No pair trained yet.");
    }
    let rows = pairs.iter().map(|pair| {
        vec![
            format!(
                "{}, {}",
                spelled(pair.word("leftSlug")),
                spelled(pair.word("rightSlug"))
            ),
            format!(
                "{} : {}",
                sets(pair.num("leftWeightedSets")),
                sets(pair.num("rightWeightedSets"))
            ),
            spelled(pair.word("status")),
        ]
    });
    let columns = [Column::text("", 10), Column::figure(""), Column::word("")];
    table(paint, frame, inner, &columns, rows, None);
}

fn draw_workouts(desk: &Desk, top: &std::cell::Cell<usize>, frame: &mut Frame, area: Rect) {
    desk.hit(area, Hit::Pane(1));
    let inner = titled(desk.paint, frame, area, "Saved workouts");
    if let Some(words) = desk.missing(WORKOUTS) {
        return note(frame, inner, words);
    }
    let workouts = desk.at(WORKOUTS).rows("workouts");
    if workouts.is_empty() {
        return note(frame, inner, "No saved workout.");
    }
    let rows = workouts.iter().map(|workout| {
        vec![
            workout.word("name").to_owned(),
            format!("{} sets", count(workout.num("setCount"))),
            desk.day_of(workout.num("lastUsedAt")),
        ]
    });
    let columns = [
        Column::text("", 12),
        Column::figure(""),
        Column::figure("Last used"),
    ];
    let place = Some((top, None));
    table(desk.paint, frame, inner, &columns, rows, place);
}

impl View for Strength {
    fn asks(&self, desk: &Desk) -> Vec<Ask> {
        vec![self.ask(desk), Ask::new(WORKOUTS, json!({}))]
    }

    fn hint(&self) -> &'static str {
        "[ ] period  ↑↓ scroll"
    }

    fn key(&mut self, code: KeyCode, desk: &Desk) -> Act {
        self.days.turn(code);
        let answer = desk.at(&self.ask(desk).key);
        let muscles = answer["summary"].rows("muscleVolumes").len();
        self.muscle.turn(code, muscles);
        Act::None
    }

    fn click(&mut self, row: usize, _: &Desk) -> Act {
        self.muscle.chosen = row;
        Act::None
    }

    fn wheel(&mut self, pane: u8, down: bool, desk: &Desk) {
        if pane == 0 {
            self.key(if down { KeyCode::Down } else { KeyCode::Up }, desk);
        } else {
            let top = self.workouts.get();
            self.workouts
                .set(if down { top + 1 } else { top.saturating_sub(1) });
        }
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let [left, _, right] = Layout::horizontal([
            Constraint::Fill(3),
            Constraint::Length(1),
            Constraint::Fill(2),
        ])
        .areas(area);
        let [balance, workouts] =
            Layout::vertical([Constraint::Fill(1), Constraint::Fill(1)]).areas(right);
        let key = self.ask(desk).key;
        if let Some(words) = desk.missing(&key) {
            note(frame, left, words);
        } else {
            let answer = desk.at(&key);
            self.draw_muscles(answer, desk, frame, left);
            draw_balance(desk.paint, answer, frame, balance);
        }
        draw_workouts(desk, &self.workouts, frame, workouts);
    }
}
