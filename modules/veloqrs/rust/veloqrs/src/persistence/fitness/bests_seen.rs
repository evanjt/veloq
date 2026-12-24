//! Which best efforts the athlete has seen, and which are new since.
//!
//! The Best Efforts page reads a figure per sport, checkpoint and period from
//! the stored curves. This module keeps one settings row beside them: the
//! figure and holder the athlete last saw in each cell, the cells that have
//! moved since, and the cells the visit under way highlights. The sync job
//! judges the cells after it stores curves ([`refresh`]); a visit to the page
//! moves them from new to shown ([`begin_visit`]); the reads take the row and
//! nothing else ([`read`]). Nothing is judged on a read.
//!
//! A cell the row has never held is absorbed as seen, so a first sync, a
//! first-fetched period and a first-ever best are never new. A held cell is new
//! only when a different activity holds it than the one seen, that activity
//! started within a week of the last visit or later, and its figure beats the
//! one seen. `cells` is what the last visit showed and moves only at a visit,
//! apart from following a recomputed figure of the same holder and absorbing a
//! cell never held, so a best that ages out, a window that empties or a
//! half-rebuilt table never lowers the bar. `latest` is the figures as the last
//! judgement found them, which the next visit takes as seen.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

use crate::clock::Clock;
use crate::persistence::settings::{self, settings_keys};

/// The periods the Best Efforts page offers, in its order, in days. Zero is
/// all time.
pub(crate) const PERIOD_DAYS: [i64; 6] = [7, 30, 90, 180, 365, 0];

/// How many days before the last visit an activity may have started and still
/// be new: a ride is recorded, then synced a few days later.
pub(crate) const NEW_START_GRACE_DAYS: i64 = 7;

/// The figure and holder of one cell.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Held {
    figure: f64,
    holder: Option<String>,
}

/// The stored row.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub(crate) struct State {
    /// Epoch seconds of the last visit, absent before the first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    seen_at: Option<i64>,
    /// What the athlete last saw, per cell.
    #[serde(default)]
    cells: BTreeMap<String, Held>,
    /// The figures the last judgement found, which the next visit shows. Empty
    /// in a row an earlier build wrote.
    #[serde(default)]
    latest: BTreeMap<String, Held>,
    /// The cells that are new since the last visit.
    #[serde(default)]
    fresh: BTreeMap<String, Held>,
    /// The cells the visit under way highlights.
    #[serde(default)]
    showing: BTreeSet<String>,
}

impl State {
    /// Whether any cell is new since the last visit.
    pub(crate) fn has_fresh(&self) -> bool {
        !self.fresh.is_empty()
    }

    /// Whether the cell is highlighted by the visit under way.
    pub(crate) fn is_showing(&self, sport: &str, checkpoint: f64, days: i64) -> bool {
        self.showing.contains(&cell_key(sport, checkpoint, days))
    }

    /// Whether the climbing cell is highlighted by the visit under way.
    pub(crate) fn is_showing_climb(&self, sport: &str, window_s: u32, days: i64) -> bool {
        self.showing
            .contains(&cell_key(&climb_family(sport), f64::from(window_s), days))
    }

    /// The days of every period holding a highlighted cell, in the page's order.
    pub(crate) fn showing_periods(&self) -> Vec<i64> {
        PERIOD_DAYS
            .into_iter()
            .filter(|days| {
                let suffix = format!("|{days}");
                self.showing.iter().any(|key| key.ends_with(&suffix))
            })
            .collect()
    }
}

/// One cell as the stored curves hold it now.
#[derive(Debug, Clone)]
pub(crate) struct Cell {
    key: String,
    figure: f64,
    holder: Option<String>,
    /// Watts rise, a time falls.
    higher_is_better: bool,
}

/// The sport part of a climbing cell's key, which no power or pace sport shares.
fn climb_family(sport: &str) -> String {
    format!("climb:{sport}")
}

pub(crate) fn cell_key(sport: &str, checkpoint: f64, days: i64) -> String {
    format!("{sport}|{checkpoint}|{days}")
}

/// Judge `current` against the state and rebuild `fresh` and `latest` whole. A
/// cell is new only when a different activity holds it than the one seen, that
/// activity started later than a week before the last visit, and its figure
/// beats the seen one. `start_of` gives an activity's start on the wall clock,
/// and `wall_offset` is the wall clock less the true instant, which moves the
/// visit onto it. A cell never held, or any cell before the first visit, takes
/// the current figure as seen. The same holder recomputed takes its new figure.
/// Any other cell is left as the last visit showed it.
pub(crate) fn judge(
    state: &mut State,
    current: &[Cell],
    start_of: &dyn Fn(&str) -> Option<i64>,
    wall_offset: i64,
) {
    let mut fresh = BTreeMap::new();
    let recent_after = state
        .seen_at
        .map(|at| at + wall_offset - NEW_START_GRACE_DAYS * 86_400);
    for cell in current {
        let now_held = Held {
            figure: cell.figure,
            holder: cell.holder.clone(),
        };
        match state.cells.get(&cell.key) {
            Some(seen) if seen.holder != cell.holder => {
                let better = if cell.higher_is_better {
                    cell.figure > seen.figure
                } else {
                    cell.figure < seen.figure
                };
                let recent = recent_after
                    .zip(cell.holder.as_deref().and_then(start_of))
                    .is_some_and(|(after, start)| start > after);
                if better && recent {
                    fresh.insert(cell.key.clone(), now_held.clone());
                } else if state.seen_at.is_none() {
                    state.cells.insert(cell.key.clone(), now_held.clone());
                }
            }
            _ => {
                state.cells.insert(cell.key.clone(), now_held.clone());
            }
        }
    }
    state.latest = current
        .iter()
        .map(|c| {
            (
                c.key.clone(),
                Held {
                    figure: c.figure,
                    holder: c.holder.clone(),
                },
            )
        })
        .collect();
    state.fresh = fresh;
}

/// Show what is new: the highlighted cells become the new ones, and the
/// figures the last judgement found become what the athlete has seen. A row an
/// earlier build wrote holds no `latest`, and takes the new cells alone.
pub(crate) fn visit(state: &mut State, now: i64) {
    let fresh = std::mem::take(&mut state.fresh);
    state.showing = fresh.keys().cloned().collect();
    if state.latest.is_empty() {
        state.cells.extend(fresh);
    } else {
        state.cells = state.latest.clone();
    }
    state.seen_at = Some(now);
}

/// The stored row, or an empty state when there is none or it will not parse.
pub(crate) fn read(conn: &Connection) -> State {
    settings::setting_from(conn, settings_keys::BEST_EFFORTS_SEEN)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write(conn: &Connection, state: &State) -> SqlResult<()> {
    let raw = serde_json::to_string(state)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    settings::set_settings_on(conn, &[(settings_keys::BEST_EFFORTS_SEEN.to_string(), raw)])?;
    Ok(())
}

/// Every cell the stored curves and climb rows hold a figure for, across the
/// six periods. Each climbing family's rows are read once and answer every
/// period.
fn current_cells(conn: &Connection, clock: Clock) -> SqlResult<Vec<Cell>> {
    use crate::persistence::screens::pooled::best_effort_sports;
    use crate::persistence::screens::{CLIMB_SPORTS, climb_best_windows};

    let mut cells = Vec::new();
    for days in PERIOD_DAYS {
        for sport in best_effort_sports(conn, days, None, clock)? {
            let higher_is_better = sport.sport == "Ride";
            for effort in &sport.efforts {
                let figure = if higher_is_better {
                    effort.value
                } else {
                    effort.time
                };
                if let Some(figure) = figure {
                    cells.push(Cell {
                        key: cell_key(&sport.sport, effort.checkpoint, days),
                        figure,
                        holder: effort.activity_id.clone(),
                        higher_is_better,
                    });
                }
            }
        }
    }
    // Activity dates hold the wall clock, so the period edges are taken from it too.
    let sinces: Vec<Option<i64>> = PERIOD_DAYS
        .iter()
        .map(|&days| (days > 0).then(|| clock.now_wall_seconds - days * 86_400))
        .collect();
    for sport in CLIMB_SPORTS {
        let by_period = climb_best_windows(conn, sport, &sinces, None)?;
        for (days, bests) in PERIOD_DAYS.into_iter().zip(by_period) {
            for (window_s, (vam, holder)) in bests {
                cells.push(Cell {
                    key: cell_key(&climb_family(sport), f64::from(window_s), days),
                    figure: vam,
                    holder: Some(holder),
                    higher_is_better: true,
                });
            }
        }
    }
    Ok(cells)
}

/// Judge the stored curves and climb rows against the row and write it, which
/// settles a judgement a writer left owed. Run after curves are stored and
/// where a batch of climb rows ends, and before a read that finds one owed.
pub(crate) fn refresh(conn: &Connection, clock: Clock) -> SqlResult<()> {
    let current = current_cells(conn, clock)?;
    let mut starts = BTreeMap::new();
    let mut lookup = conn.prepare("SELECT date FROM activity_metrics WHERE activity_id = ?1")?;
    for holder in current.iter().filter_map(|c| c.holder.as_deref()) {
        if !starts.contains_key(holder) {
            let start: Option<i64> = lookup.query_row([holder], |row| row.get(0)).optional()?;
            starts.insert(holder.to_string(), start);
        }
    }
    let stored = read(conn);
    let mut state = stored.clone();
    judge(
        &mut state,
        &current,
        &|id| starts.get(id).copied().flatten(),
        clock.now_wall_seconds - clock.now_seconds,
    );
    // An unchanged state writes nothing, so a store that moves no best does
    // not mark the settings domain.
    if state != stored {
        write(conn, &state)?;
    }
    settings::delete_setting_on(conn, crate::persistence::climb_bests::JUDGEMENT_OWED_KEY)
}

/// Begin a visit to the page: see [`visit`]. One row write.
pub(crate) fn begin_visit(conn: &Connection, now: i64) -> SqlResult<()> {
    let mut state = read(conn);
    visit(&mut state, now);
    write(conn, &state)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn power(days: i64, watts: f64, holder: &str) -> Cell {
        Cell {
            key: cell_key("Ride", 300.0, days),
            figure: watts,
            holder: Some(holder.to_string()),
            higher_is_better: true,
        }
    }

    fn pace(days: i64, seconds: f64, holder: &str) -> Cell {
        Cell {
            key: cell_key("Run", 5000.0, days),
            figure: seconds,
            holder: Some(holder.to_string()),
            higher_is_better: false,
        }
    }

    const DAY: i64 = 86_400;
    const SEEN: i64 = 100 * DAY;

    fn never(_: &str) -> Option<i64> {
        None
    }

    /// Every holder started at `at`.
    fn started(at: i64) -> impl Fn(&str) -> Option<i64> {
        move |_| Some(at)
    }

    /// A state that has seen `cells` and was last visited at `SEEN`.
    fn seen(cells: &[Cell]) -> State {
        let mut state = State::default();
        judge(&mut state, cells, &never, 0);
        state.seen_at = Some(SEEN);
        state
    }

    fn cell_of(state: &State, key: &str) -> f64 {
        state.cells[key].figure
    }

    #[test]
    fn a_higher_power_is_new_and_names_every_period_holding_it() {
        let mut state = seen(&[power(90, 300.0, "a"), power(0, 300.0, "a")]);
        judge(
            &mut state,
            &[power(90, 310.0, "b"), power(0, 310.0, "b")],
            &started(SEEN + DAY),
            0,
        );
        assert!(state.has_fresh());
        visit(&mut state, SEEN + 2 * DAY);
        assert_eq!(state.showing_periods(), vec![90, 0]);
        assert!(state.is_showing("Ride", 300.0, 90));
        assert!(!state.is_showing("Ride", 300.0, 30));
    }

    #[test]
    fn an_equal_figure_from_a_re_stored_body_is_not_new() {
        let mut state = seen(&[power(90, 300.0, "a")]);
        judge(&mut state, &[power(90, 300.0, "a")], &never, 0);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_better_figure_from_a_holder_that_started_long_before_the_visit_is_not_new() {
        let mut state = seen(&[power(0, 300.0, "a")]);
        // Imported history, first seen today, started 210 days before the visit.
        judge(
            &mut state,
            &[power(0, 320.0, "old")],
            &started(SEEN - 110 * DAY),
            0,
        );
        assert!(!state.has_fresh());
        // The same figure from a holder started after the visit is new.
        judge(
            &mut state,
            &[power(0, 320.0, "old")],
            &started(SEEN + DAY),
            0,
        );
        assert!(state.has_fresh());
    }

    #[test]
    fn a_holder_that_started_an_hour_before_the_visit_is_new() {
        let mut state = seen(&[power(90, 300.0, "a")]);
        judge(
            &mut state,
            &[power(90, 310.0, "b")],
            &started(SEEN - 3_600),
            0,
        );
        assert!(state.has_fresh());
    }

    #[test]
    fn the_start_is_read_on_the_wall_clock() {
        let mut state = seen(&[power(90, 300.0, "a")]);
        // The wall clock is five hours ahead of the instant the visit stored.
        let ahead = 5 * 3_600;
        let edge = SEEN + ahead - NEW_START_GRACE_DAYS * DAY;
        judge(&mut state, &[power(90, 310.0, "b")], &started(edge), ahead);
        assert!(!state.has_fresh());
        judge(
            &mut state,
            &[power(90, 310.0, "b")],
            &started(edge + 1),
            ahead,
        );
        assert!(state.has_fresh());
    }

    #[test]
    fn a_best_leaving_its_window_for_a_weaker_later_ride_keeps_the_bar() {
        let mut state = seen(&[power(7, 300.0, "a")]);
        judge(&mut state, &[power(7, 250.0, "b")], &started(SEEN + DAY), 0);
        assert!(!state.has_fresh());
        assert_eq!(cell_of(&state, &cell_key("Ride", 300.0, 7)), 300.0);
    }

    #[test]
    fn a_time_aged_out_and_then_beaten_is_new_only_by_beating_what_was_seen() {
        let key = cell_key("Run", 5000.0, 7);
        let mut state = seen(&[pace(7, 24.0 * 60.0, "a")]);
        // Judged after it aged out, a slower ride holds the window.
        judge(
            &mut state,
            &[pace(7, 27.0 * 60.0, "b")],
            &started(SEEN + DAY),
            0,
        );
        assert!(!state.has_fresh());
        assert_eq!(cell_of(&state, &key), 24.0 * 60.0);
        // A run slower than the one seen is not new.
        judge(
            &mut state,
            &[pace(7, 26.5 * 60.0, "c")],
            &started(SEEN + 2 * DAY),
            0,
        );
        assert!(!state.has_fresh());
        // A run quicker than the one seen is.
        judge(
            &mut state,
            &[pace(7, 23.0 * 60.0 + 50.0, "c")],
            &started(SEEN + 2 * DAY),
            0,
        );
        assert!(state.has_fresh());
    }

    #[test]
    fn an_emptied_cell_restored_to_the_same_holder_is_not_new() {
        let mut state = seen(&[power(7, 300.0, "a")]);
        judge(&mut state, &[], &never, 0);
        assert!(state.cells.contains_key(&cell_key("Ride", 300.0, 7)));
        judge(&mut state, &[power(7, 300.0, "a")], &started(SEEN + DAY), 0);
        assert!(!state.has_fresh());
    }

    #[test]
    fn the_same_holder_recomputed_is_not_new_and_moves_its_figure() {
        let mut state = seen(&[power(90, 300.0, "a")]);
        judge(&mut state, &[power(90, 301.0, "a")], &started(SEEN + DAY), 0);
        assert!(!state.has_fresh());
        assert_eq!(cell_of(&state, &cell_key("Ride", 300.0, 90)), 301.0);
        let mut state = seen(&[pace(30, 1500.0, "a")]);
        judge(&mut state, &[pace(30, 1490.0, "a")], &started(SEEN + DAY), 0);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_better_figure_counts_for_nothing_before_a_first_visit() {
        let mut state = State::default();
        judge(&mut state, &[power(90, 300.0, "a")], &never, 0);
        judge(&mut state, &[power(90, 310.0, "b")], &started(SEEN), 0);
        assert!(!state.has_fresh());
        assert_eq!(cell_of(&state, &cell_key("Ride", 300.0, 90)), 310.0);
    }

    #[test]
    fn a_pace_cell_is_new_for_a_lower_time_and_not_for_a_higher() {
        let mut state = seen(&[pace(30, 1500.0, "a")]);
        judge(&mut state, &[pace(30, 1490.0, "b")], &started(SEEN + DAY), 0);
        assert!(state.has_fresh());
        judge(&mut state, &[pace(30, 1510.0, "b")], &started(SEEN + DAY), 0);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_holder_with_no_start_is_not_new() {
        let mut state = seen(&[power(90, 300.0, "a")]);
        judge(&mut state, &[power(90, 310.0, "b")], &never, 0);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_period_stored_for_the_first_time_is_absorbed() {
        let mut state = seen(&[power(90, 300.0, "a")]);
        judge(
            &mut state,
            &[power(90, 300.0, "a"), power(30, 400.0, "b")],
            &started(SEEN + DAY),
            0,
        );
        assert!(!state.has_fresh());
        assert!(state.cells.contains_key(&cell_key("Ride", 300.0, 30)));
    }

    #[test]
    fn a_cell_that_lost_its_best_leaves_fresh() {
        let mut state = seen(&[power(90, 300.0, "a")]);
        judge(&mut state, &[power(90, 310.0, "b")], &started(SEEN + DAY), 0);
        assert!(state.has_fresh());
        judge(&mut state, &[], &never, 0);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_visit_takes_the_latest_figures_as_seen() {
        let mut state = seen(&[power(7, 300.0, "a")]);
        judge(&mut state, &[power(7, 250.0, "b")], &started(SEEN + DAY), 0);
        visit(&mut state, SEEN + 2 * DAY);
        assert_eq!(cell_of(&state, &cell_key("Ride", 300.0, 7)), 250.0);
    }

    #[test]
    fn a_second_visit_highlights_nothing() {
        let mut state = seen(&[power(90, 300.0, "a")]);
        judge(&mut state, &[power(90, 310.0, "b")], &started(SEEN + DAY), 0);
        visit(&mut state, SEEN + 2 * DAY);
        assert_eq!(state.showing_periods(), vec![90]);
        visit(&mut state, SEEN + 3 * DAY);
        assert!(state.showing_periods().is_empty());
        assert!(!state.has_fresh());
        judge(
            &mut state,
            &[power(90, 310.0, "b")],
            &started(SEEN + DAY),
            0,
        );
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_row_written_before_latest_parses_and_marks_nothing_on_a_visit() {
        let raw = r#"{"seen_at":5000,"cells":{"Ride|300|90":{"figure":300.0,"holder":"a"}}}"#;
        let mut state: State = serde_json::from_str(raw).unwrap();
        assert_eq!(state.seen_at, Some(5000));
        assert_eq!(cell_of(&state, "Ride|300|90"), 300.0);
        assert!(state.latest.is_empty());
        visit(&mut state, 6000);
        assert!(state.showing_periods().is_empty());
        assert_eq!(cell_of(&state, "Ride|300|90"), 300.0);
    }
}
