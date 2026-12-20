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
//! reached this device after the last visit, and its figure beats the one seen.
//! A best that ages out of its window, a figure recomputed higher and a
//! window that empties are never new: those cells take the current figure as
//! their baseline without a mark.

use rusqlite::{Connection, Result as SqlResult};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

use crate::clock::Clock;
use crate::persistence::settings::{self, settings_keys};

/// The periods the Best Efforts page offers, in its order, in days. Zero is
/// all time.
pub(crate) const PERIOD_DAYS: [i64; 6] = [7, 30, 90, 180, 365, 0];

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

/// Judge `current` against the state and rebuild `fresh` whole. A cell is new
/// only when a different activity holds it than the one seen, that activity
/// reached this device after the last visit, and its figure beats the seen
/// one. Any other cell takes the current figure and holder as its baseline,
/// silently, and a cell with nothing in its window is dropped. `first_seen` is
/// when an activity reached this device.
pub(crate) fn judge(state: &mut State, current: &[Cell], first_seen: &dyn Fn(&str) -> Option<i64>) {
    let mut fresh = BTreeMap::new();
    let keys: BTreeSet<&str> = current.iter().map(|c| c.key.as_str()).collect();
    state.cells.retain(|key, _| keys.contains(key.as_str()));
    for cell in current {
        let now_held = Held {
            figure: cell.figure,
            holder: cell.holder.clone(),
        };
        let is_new = state.cells.get(&cell.key).is_some_and(|seen| {
            let better = if cell.higher_is_better {
                cell.figure > seen.figure
            } else {
                cell.figure < seen.figure
            };
            let arrived_since = cell.holder != seen.holder
                && cell
                    .holder
                    .as_deref()
                    .and_then(first_seen)
                    .zip(state.seen_at)
                    .is_some_and(|(arrived, visited)| arrived > visited);
            better && arrived_since
        });
        if is_new {
            fresh.insert(cell.key.clone(), now_held);
        } else {
            state.cells.insert(cell.key.clone(), now_held);
        }
    }
    state.fresh = fresh;
}

/// Show what is new: the highlighted cells become the new ones, which the
/// athlete is taken to have seen from here on.
pub(crate) fn visit(state: &mut State, now: i64) {
    state.showing = state.fresh.keys().cloned().collect();
    for (key, held) in std::mem::take(&mut state.fresh) {
        state.cells.insert(key, held);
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
    let mut arrivals = BTreeMap::new();
    let mut lookup =
        conn.prepare("SELECT MIN(first_seen) FROM ride_sources WHERE activity_id = ?1")?;
    for holder in current.iter().filter_map(|c| c.holder.as_deref()) {
        if !arrivals.contains_key(holder) {
            let arrived: Option<i64> = lookup.query_row([holder], |row| row.get(0))?;
            arrivals.insert(holder.to_string(), arrived);
        }
    }
    let stored = read(conn);
    let mut state = stored.clone();
    judge(&mut state, &current, &|id| {
        arrivals.get(id).copied().flatten()
    });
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

    fn never(_: &str) -> Option<i64> {
        None
    }

    /// A state that has seen `cells` and was last visited at `seen_at`.
    fn seen(cells: &[Cell], seen_at: i64) -> State {
        let mut state = State::default();
        judge(&mut state, cells, &never);
        state.seen_at = Some(seen_at);
        state
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn no_snapshot_absorbs_every_cell_and_none_is_new() {
        let mut state = State::default();
        judge(
            &mut state,
            &[power(90, 310.0, "a"), pace(0, 1500.0, "b")],
            &never,
        );
        assert!(!state.has_fresh());
        assert_eq!(state.cells.len(), 2);
    }

    fn after(_: &str) -> Option<i64> {
        Some(150)
    }

    #[test]
    fn a_higher_power_is_new_and_names_every_period_holding_it() {
        let mut state = seen(&[power(90, 300.0, "a"), power(0, 300.0, "a")], 100);
        judge(
            &mut state,
            &[power(90, 310.0, "b"), power(0, 310.0, "b")],
            &after,
        );
        assert!(state.has_fresh());
        visit(&mut state, 200);
        assert_eq!(state.showing_periods(), vec![90, 0]);
        assert!(state.is_showing("Ride", 300.0, 90));
        assert!(!state.is_showing("Ride", 300.0, 30));
    }

    #[test]
    fn an_equal_figure_from_a_re_stored_body_is_not_new() {
        let mut state = seen(&[power(90, 300.0, "a")], 100);
        judge(&mut state, &[power(90, 300.0, "a")], &never);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_higher_figure_whose_holder_arrived_before_the_visit_is_not_new() {
        let mut state = seen(&[power(90, 300.0, "a")], 100);
        judge(&mut state, &[power(90, 310.0, "b")], &|_| Some(50));
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_best_leaving_its_window_for_a_weaker_later_arrival_is_not_new() {
        let mut state = seen(&[power(7, 300.0, "a")], 100);
        judge(&mut state, &[power(7, 250.0, "b")], &after);
        assert!(!state.has_fresh());
        assert_eq!(state.cells[&cell_key("Ride", 300.0, 7)].figure, 250.0);
    }

    #[test]
    fn the_same_holder_recomputed_higher_is_not_new() {
        let mut state = seen(&[power(90, 300.0, "a")], 100);
        judge(&mut state, &[power(90, 301.0, "a")], &after);
        assert!(!state.has_fresh());
        let mut state = seen(&[pace(30, 1500.0, "a")], 100);
        judge(&mut state, &[pace(30, 1490.0, "a")], &after);
        assert!(!state.has_fresh());
    }

    #[test]
    fn an_older_activity_recomputed_past_the_holder_is_not_new() {
        let mut state = seen(&[power(90, 300.0, "a")], 100);
        judge(&mut state, &[power(90, 320.0, "old")], &|_| Some(50));
        assert!(!state.has_fresh());
    }

    #[test]
    fn after_a_best_leaves_its_window_a_later_arrival_beating_the_rest_is_new() {
        let mut state = seen(&[power(7, 300.0, "a")], 100);
        judge(&mut state, &[power(7, 250.0, "b")], &|_| Some(50));
        state.seen_at = Some(100);
        judge(&mut state, &[power(7, 260.0, "c")], &after);
        assert!(state.has_fresh());
    }

    #[test]
    fn a_ride_into_an_emptied_window_is_not_new() {
        let mut state = seen(&[power(7, 300.0, "a")], 100);
        judge(&mut state, &[], &never);
        assert!(!state.cells.contains_key(&cell_key("Ride", 300.0, 7)));
        judge(&mut state, &[power(7, 200.0, "b")], &after);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_better_figure_counts_for_nothing_before_a_first_visit() {
        let mut state = State::default();
        judge(&mut state, &[power(90, 300.0, "a")], &never);
        judge(&mut state, &[power(90, 310.0, "b")], &after);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_pace_cell_is_new_for_a_lower_time_and_not_for_a_higher() {
        let mut state = seen(&[pace(30, 1500.0, "a")], 100);
        judge(&mut state, &[pace(30, 1490.0, "b")], &after);
        assert!(state.has_fresh());
        judge(&mut state, &[pace(30, 1510.0, "b")], &after);
        assert!(!state.has_fresh());
    }

    #[test]
    fn an_old_activity_first_seen_today_taking_the_all_time_cell_is_new() {
        let mut state = seen(&[power(0, 300.0, "a")], 100);
        judge(&mut state, &[power(0, 320.0, "old")], &after);
        assert!(state.has_fresh());
    }

    #[test]
    fn a_period_stored_for_the_first_time_is_absorbed() {
        let mut state = seen(&[power(90, 300.0, "a")], 100);
        judge(
            &mut state,
            &[power(90, 300.0, "a"), power(30, 400.0, "b")],
            &after,
        );
        assert!(!state.has_fresh());
        assert!(state.cells.contains_key(&cell_key("Ride", 300.0, 30)));
    }

    #[test]
    fn a_cell_that_lost_its_best_leaves_fresh() {
        let mut state = seen(&[power(90, 300.0, "a")], 100);
        judge(&mut state, &[power(90, 310.0, "b")], &after);
        assert!(state.has_fresh());
        judge(&mut state, &[], &never);
        assert!(!state.has_fresh());
    }

    #[test]
    fn a_second_visit_highlights_nothing() {
        let mut state = seen(&[power(90, 300.0, "a")], 100);
        judge(&mut state, &[power(90, 310.0, "b")], &after);
        visit(&mut state, 200);
        assert_eq!(state.showing_periods(), vec![90]);
        visit(&mut state, 300);
        assert!(state.showing_periods().is_empty());
        assert!(!state.has_fresh());
        judge(&mut state, &[power(90, 310.0, "b")], &after);
        assert!(!state.has_fresh());
    }
}
