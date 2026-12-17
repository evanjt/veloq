//! What the phone holds: activities by year and by source, the state of its
//! sync, the recordings made on it and the devices linked to it.

use ratatui::Frame;
use ratatui::crossterm::event::KeyCode;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::Line;
use ratatui::widgets::Paragraph;
use serde_json::{Value, json};

use super::{Act, Cursor, Scroll, View};
use crate::dash::app::{Ask, Desk, Hit};
use crate::dash::figures::{Read, count, many, spelled, titled as raised, whole};
use crate::dash::palette::{Hue, Palette};
use crate::dash::parts::{Column, Total, bar, note, table, titled};

const HELD: &str = "status.library";
const SYNC: &str = "status.sync";
const RECORDINGS: &str = "recordings.list";
const DEVICES: &str = "status.linkedDevices";

#[derive(Default)]
pub struct Library {
    year: Cursor,
    recordings: Scroll,
    devices: Scroll,
}

fn source(kind: &str) -> String {
    match kind {
        "intervals" => "intervals.icu".into(),
        "garmin" => "Garmin".into(),
        "files" => "Files".into(),
        "phone" => "Recorded on the phone".into(),
        "healthConnect" => "Health Connect".into(),
        "appleHealth" => "Apple Health".into(),
        other => raised(other),
    }
}

/// The activities of each row, with a bar against the most of any.
fn holdings(
    paint: Palette,
    rows: &[Value],
    name: impl Fn(&Value) -> String,
) -> ([Column; 6], Vec<Vec<Line<'static>>>) {
    let most = rows
        .iter()
        .filter_map(|row| row.num("activities"))
        .fold(0.0, f64::max);
    let cells = rows.iter().map(|row| {
        let share = row.num("activities").unwrap_or(0.0) / most;
        vec![
            Line::from(name(row)),
            Line::styled(bar(share, 6), paint.fg(Hue::Series(0))),
            Line::from(count(row.num("activities"))),
            Line::from(count(row.num("withTrack"))),
            Line::from(count(row.num("withStreams"))),
            Line::from(count(row.num("withOriginal"))),
        ]
    });
    let columns = [
        Column::text("", 9),
        Column::word(""),
        Column::figure("No."),
        Column::figure("Tracks"),
        Column::figure("Streams"),
        Column::figure("Original"),
    ];
    (columns, cells.collect())
}

/// The activities of each year as bars, oldest first, where the height allows,
/// and what is left for the table.
fn draw_years(desk: &Desk, rows: &[Value], frame: &mut Frame, area: Rect) -> Rect {
    if area.height < 14 {
        return area;
    }
    let [bars, _, list] = Layout::vertical([
        Constraint::Length(7),
        Constraint::Length(1),
        Constraint::Min(0),
    ])
    .areas(area);
    let mut totals: Vec<Total> = rows
        .iter()
        .map(|row| Total {
            period: row
                .num("year")
                .map_or_else(String::new, |year| format!("{year:.0}")),
            value: row.num("activities"),
        })
        .collect();
    totals.sort_by(|a, b| a.period.cmp(&b.period));
    let span = match (totals.first(), totals.last()) {
        (Some(first), Some(last)) => format!("{} – {}", first.period, last.period),
        _ => String::new(),
    };
    desk.bars(
        frame,
        bars,
        "Activities a year",
        Hue::Series(0),
        &totals,
        &span,
        whole,
        whole,
    );
    list
}

/// The sync as one line: what it is doing, or when it last finished.
fn sync_line(sync: &Value, desk: &Desk) -> String {
    let step = spelled(sync.word("step"));
    let state = match sync.word("state") {
        "syncing" if step.is_empty() => "Syncing".to_owned(),
        "syncing" => format!("Syncing: {step}"),
        "paused" => "Sync paused".to_owned(),
        "authExpired" => "Sign in again on the phone to sync".to_owned(),
        _ => "Not syncing".to_owned(),
    };
    let last = chrono::DateTime::parse_from_rfc3339(sync.word("lastSuccessAt"))
        .map(|at| desk.day_of(Some(at.timestamp() as f64)));
    match last {
        Ok(day) => format!("{state}. Last finished {day}."),
        Err(_) => format!("{state}. No finished sync yet."),
    }
}

fn recording_lines(desk: &Desk) -> Vec<Line<'static>> {
    if let Some(words) = desk.missing(RECORDINGS) {
        return vec![Line::from(words)];
    }
    let recordings = desk.at(RECORDINGS).rows("recordings");
    if recordings.is_empty() {
        return vec![Line::from("None made on the phone.")];
    }
    recordings
        .iter()
        .map(|recording| {
            Line::from(format!(
                "{}  {}  {}",
                desk.day_of(recording.num("startTime").map(|ms| ms / 1_000.0)),
                recording.word("name"),
                spelled(recording.word("uploadStatus")),
            ))
        })
        .collect()
}

fn device_lines(desk: &Desk) -> Vec<Line<'static>> {
    if let Some(words) = desk.missing(DEVICES) {
        return vec![Line::from(words)];
    }
    let answer = desk.at(DEVICES);
    answer
        .rows("devices")
        .iter()
        .map(|device| {
            let here = answer.word("thisBrowser") == device.word("id");
            let seen = if here {
                "this computer".to_owned()
            } else if device.num("connectedSince").is_some() {
                "connected".to_owned()
            } else {
                format!("last seen {}", desk.day_of(device.num("lastSeenAt")))
            };
            let scope: Vec<&str> = device
                .rows("scope")
                .iter()
                .filter_map(Value::as_str)
                .collect();
            Line::from(format!(
                "{}  {seen}  {}",
                device.word("name"),
                scope.join(", ")
            ))
        })
        .collect()
}

impl View for Library {
    fn asks(&self, _: &Desk) -> Vec<Ask> {
        [HELD, SYNC, RECORDINGS, DEVICES]
            .map(|method| Ask::new(method, json!({})))
            .into()
    }

    fn hint(&self) -> &'static str {
        "↑↓ scroll"
    }

    fn key(&mut self, code: KeyCode, desk: &Desk) -> Act {
        self.year.turn(code, desk.at(HELD).rows("byYear").len());
        Act::None
    }

    fn click(&mut self, row: usize, _: &Desk) -> Act {
        self.year.chosen = row;
        Act::None
    }

    fn wheel(&mut self, pane: u8, down: bool, desk: &Desk) {
        match pane {
            0 => {
                self.key(if down { KeyCode::Down } else { KeyCode::Up }, desk);
            }
            1 => self.recordings.wheel(down),
            _ => self.devices.wheel(down),
        }
    }

    fn draw(&self, desk: &Desk, frame: &mut Frame, area: Rect) {
        let [left, _, right] = Layout::horizontal([
            Constraint::Fill(4),
            Constraint::Length(1),
            Constraint::Fill(3),
        ])
        .areas(area);
        let held = desk.at(HELD);
        let sources = held.rows("bySource");
        let [years, by_source] = Layout::vertical([
            Constraint::Fill(1),
            Constraint::Length(sources.len().min(6) as u16 + 2),
        ])
        .areas(left);
        let title = many(held["total"].num("activities"), "activity");
        let inner = titled(desk.paint, frame, years, title);
        match desk.missing(HELD) {
            Some(words) => note(frame, inner, words),
            None => {
                let rows = held.rows("byYear");
                let name = |row: &Value| {
                    row.num("year")
                        .map_or_else(String::new, |y| format!("{y:.0}"))
                };
                let (columns, cells) = holdings(desk.paint, rows, name);
                let inner = draw_years(desk, rows, frame, inner);
                desk.list(frame, inner, &columns, cells, self.year.place(rows.len()));
                let inner = titled(desk.paint, frame, by_source, "By source");
                let (columns, cells) =
                    holdings(desk.paint, sources, |row| source(row.word("source")));
                table(desk.paint, frame, inner, &columns, cells, None);
            }
        }

        let [sync, recordings, devices] = Layout::vertical([
            Constraint::Length(3),
            Constraint::Fill(1),
            Constraint::Fill(1),
        ])
        .areas(right);
        let inner = titled(desk.paint, frame, sync, "Sync");
        let words = desk
            .missing(SYNC)
            .unwrap_or_else(|| sync_line(desk.at(SYNC), desk));
        frame.render_widget(
            Paragraph::new(words).wrap(ratatui::widgets::Wrap { trim: true }),
            inner,
        );
        desk.hit(recordings, Hit::Pane(1));
        let inner = titled(desk.paint, frame, recordings, "Recordings");
        self.recordings.draw(frame, inner, recording_lines(desk));
        desk.hit(devices, Hit::Pane(2));
        let inner = titled(desk.paint, frame, devices, "Linked devices");
        self.devices.draw(frame, inner, device_lines(desk));
    }
}
