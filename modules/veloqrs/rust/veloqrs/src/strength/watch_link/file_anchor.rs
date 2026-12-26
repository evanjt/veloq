//! Matching a done set to the set the watch recorded in its file.

use super::*;
use crate::fit::FitExerciseSet;
use crate::persistence::strength_sessions::SessionKind;

/// How far the end of a set the phone holds as done may sit from the end of
/// the file's set that is the same press, in seconds: the two clocks differ
/// and a press can arrive late.
pub(super) const FILE_MATCH_SECS: i64 = 20;

/// How late a tick may be and still be the file set it follows, in seconds,
/// when the tick has no exact match and the file holds a set to spare for it.
pub(super) const LATE_TICK_SECS: i64 = 120;

/// How long after the phone's end of a lift a file set may start and still be
/// that lift's, in seconds.
pub(super) const AFTER_END_SECS: i64 = 900;

/// The end of a file set, `None` for one with no start or a usable length.
pub(super) fn file_end(set: &FitExerciseSet) -> Option<i64> {
    let (start, length) = (set.start_time?, set.duration_secs?);
    (length.is_finite() && length >= 0.0).then(|| start + length.round() as i64)
}

/// For each place in `order`, the file set a done set is, when it has one: the
/// unclaimed file set whose end sits nearest the set's own, within
/// [`FILE_MATCH_SECS`]. The one pairing the fill and the offer both read.
pub(super) fn anchor_done_sets(
    session: &StrengthSession,
    order: &[(u32, u32)],
    active: &[FitExerciseSet],
) -> Vec<Option<usize>> {
    let mut taken = vec![false; active.len()];
    let mut anchor: Vec<Option<usize>> = vec![None; order.len()];
    for (at, &(exercise, set)) in order.iter().enumerate() {
        let row = &session.exercises[exercise as usize].sets[set as usize];
        let Some(done_at) = row.done.then_some(row.done_at).flatten() else {
            continue;
        };
        let nearest = active
            .iter()
            .enumerate()
            .filter(|(i, _)| !taken[*i])
            .filter_map(|(i, f)| Some((i, (file_end(f)? - done_at).abs())))
            .filter(|&(_, gap)| gap <= FILE_MATCH_SECS)
            .min_by_key(|&(_, gap)| gap);
        if let Some((i, _)) = nearest {
            taken[i] = true;
            anchor[at] = Some(i);
        }
    }
    // A tick that came late still ends the file set it follows, so the done
    // sets left over take the file's remaining sets in order, nearest in time.
    let lost: Vec<usize> = (0..order.len())
        .filter(|&at| {
            let (e, s) = order[at];
            let row = &session.exercises[e as usize].sets[s as usize];
            anchor[at].is_none() && row.done && row.done_at.is_some()
        })
        .collect();
    for (n, &at) in lost.iter().enumerate() {
        let (e, s) = order[at];
        let done_at = session.exercises[e as usize].sets[s as usize]
            .done_at
            .unwrap_or_default();
        let low = anchor[..at]
            .iter()
            .rev()
            .flatten()
            .next()
            .map_or(0, |i| i + 1);
        let high = anchor[at..]
            .iter()
            .flatten()
            .next()
            .copied()
            .unwrap_or(active.len());
        let later = lost.len() - n - 1;
        let room: Vec<usize> = (low..high.max(low)).filter(|&i| !taken[i]).collect();
        let usable = room.len().saturating_sub(later);
        let nearest = room[..usable]
            .iter()
            .filter_map(|&i| Some((i, (file_end(&active[i])? - done_at).abs())))
            .filter(|&(_, gap)| gap <= LATE_TICK_SECS)
            .min_by_key(|&(_, gap)| gap);
        if let Some((i, _)) = nearest {
            taken[i] = true;
            anchor[at] = Some(i);
        }
    }
    anchor
}

/// When each done set in `order` was finished, the ends a file set is checked
/// against for spanning two sets.
fn done_end_times(session: &StrengthSession, order: &[(u32, u32)]) -> Vec<i64> {
    order
        .iter()
        .filter_map(|&(e, s)| {
            let row = &session.exercises[e as usize].sets[s as usize];
            row.done.then_some(row.done_at).flatten()
        })
        .collect()
}

/// Whether a file set from `start` to `end` began before another done set ended
/// and ended after it, so it is one press for two sets and pairs with neither.
fn spans_another(start: i64, end: i64, done_ends: &[i64]) -> bool {
    done_ends
        .iter()
        .any(|&d| d > start && d < end && (end - d).abs() > FILE_MATCH_SECS)
}

/// What the watch's file offers for one finished working set: the reps and
/// weight it holds when they differ from the set's own. The set keeps its own
/// values, since the file's are guesses unless the athlete typed them there.
#[derive(Debug, Clone, PartialEq)]
pub struct WatchOffer {
    /// The set's place among the session's done working sets, from 0.
    pub set_order: u32,
    pub reps: Option<u32>,
    pub weight_kg: Option<f64>,
}

/// The offers a watch's file makes to the done working sets of `session`. A
/// file set is paired as the fill pairs it. A file set that began before
/// another done set ended also spans that set, so it is one press for two sets
/// and offers to neither. Reps or weight of 0 or none are no offer.
pub fn watch_offers(session: &StrengthSession, active: &[FitExerciseSet]) -> Vec<WatchOffer> {
    let order = walk_order(session);
    let anchor = anchor_done_sets(session, &order, active);
    let done_ends = done_end_times(session, &order);
    let mut numbers = std::collections::HashMap::new();
    let mut next = 0u32;
    for (e, exercise) in session.exercises.iter().enumerate() {
        for (s, row) in exercise.sets.iter().enumerate() {
            if row.done && !row.warm_up {
                numbers.insert((e as u32, s as u32), next);
                next += 1;
            }
        }
    }
    let mut offers: Vec<WatchOffer> = order
        .iter()
        .zip(&anchor)
        .filter_map(|(at, file)| {
            let file = &active[(*file)?];
            let set_order = *numbers.get(at)?;
            let row = &session.exercises[at.0 as usize].sets[at.1 as usize];
            let (start, end) = (file.start_time?, file_end(file)?);
            if spans_another(start, end, &done_ends) {
                return None;
            }
            let reps = file
                .repetitions
                .map(u32::from)
                .filter(|&r| r > 0 && Some(r) != row.reps);
            let weight_kg = file
                .weight_kg
                .filter(|w| w.is_finite() && *w > 0.0 && Some(*w) != row.weight_kg);
            (reps.is_some() || weight_kg.is_some()).then_some(WatchOffer {
                set_order,
                reps,
                weight_kg,
            })
        })
        .collect();
    offers.sort_by_key(|o| o.set_order);
    offers
}

/// A finished set the watch's file holds and the phone's lift has no place for.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWatchExtra")]
pub struct WatchExtra {
    /// When the set ended, on the athlete's wall clock.
    /// Unit: epoch_second.
    pub end_at: crate::WholeNumber,
    /// Unit: second.
    pub duration_secs: f64,
    /// The `set_order` of the phone's last done working set, which it follows.
    /// Unit: identifier.
    pub after_set_order: u32,
}

/// The finished sets of the watch's file that come after every set the phone
/// holds as done: a set the phone never heard and has no undone place for.
/// Empty unless the file anchors at least one done set, since a file whose
/// times meet none of the lift's is another activity's. A set that began long
/// after the lift ended is another workout's. A set with no start or length is
/// not finished. The fill runs first, so a file set that has an undone place
/// is never listed here.
pub fn extra_file_sets(session: &StrengthSession, active: &[FitExerciseSet]) -> Vec<WatchExtra> {
    let order = walk_order(session);
    let anchor = anchor_done_sets(session, &order, active);
    let Some(last) = anchor.iter().flatten().max().copied() else {
        return Vec::new();
    };
    let done_working = session
        .exercises
        .iter()
        .flat_map(|e| e.sets.iter())
        .filter(|row| row.done && !row.warm_up)
        .count() as u32;
    let ended = session.ended_at;
    active
        .iter()
        .enumerate()
        .skip(last + 1)
        .filter(|(i, _)| !anchor.contains(&Some(*i)))
        .filter_map(|(_, file)| {
            let (start, end) = (file.start_time?, file_end(file)?);
            if matches!(ended, Some(ended) if start > ended + AFTER_END_SECS) {
                return None;
            }
            Some(WatchExtra {
                end_at: crate::WholeNumber(end),
                duration_secs: file.duration_secs?,
                after_set_order: done_working.saturating_sub(1),
            })
        })
        .collect()
}

/// Fill the sets the phone never heard from the file the watch saved for the
/// same lift. A file set whose end matches a set the phone holds as done,
/// within [`FILE_MATCH_SECS`], is that set and fills nothing. Each file set
/// left is placed in the sets the session holds as undone, in the order the
/// watch walks them, between the neighbours it sits between in time: an
/// undone set past the file's last set, or between two matched sets that have
/// no file set between them, was skipped and stays as it is. A set the
/// session holds as done keeps its reps, weight and done time, and takes its
/// file set's length only when it has none. One filled is done at the end of
/// the file's set, takes the file's length as its own, keeps the reps and
/// weight it was planned with, since the watch's are guesses, and is marked
/// as filled from the file. A file set with no start or length fills
/// nothing but keeps its place. A file set that starts after the lift was
/// finished is the watch still recording, not a set of the lift, so it is
/// left out. Answers how many sets were filled.
pub fn fill_from_watch_file(session: &mut StrengthSession, active: &[FitExerciseSet]) -> usize {
    // A finished lift's `last_used_at` is the moment the athlete finished it;
    // `ended_at` is the last tick when the lift stopped at its last set.
    let finished = (session.kind == SessionKind::Finished)
        .then_some(session.last_used_at)
        .flatten();
    let active: Vec<FitExerciseSet> = active
        .iter()
        .filter(|f| finished.is_none_or(|end| f.start_time.is_none_or(|start| start <= end)))
        .cloned()
        .collect();
    let active = active.as_slice();
    let order = walk_order(session);
    let anchor = anchor_done_sets(session, &order, active);
    let done_ends = done_end_times(session, &order);
    // A done set a late press left with no length takes its file set's, unless that
    // file set is one press for two sets. Nothing else about the set changes.
    for (at, &(exercise, set)) in order.iter().enumerate() {
        let Some(index) = anchor[at] else {
            continue;
        };
        let file = &active[index];
        let row = &mut session.exercises[exercise as usize].sets[set as usize];
        if !row.done || row.duration_secs.is_some() {
            continue;
        }
        let (Some(start), Some(end)) = (file.start_time, file_end(file)) else {
            continue;
        };
        if !spans_another(start, end, &done_ends) {
            row.duration_secs = file.duration_secs;
        }
    }
    let mut taken = vec![false; active.len()];
    for &i in anchor.iter().flatten() {
        taken[i] = true;
    }
    let ended = session.ended_at;
    let mut filled = 0;
    for (at, &(exercise, set)) in order.iter().enumerate() {
        if session.exercises[exercise as usize].sets[set as usize].done {
            continue;
        }
        let low = anchor[..at]
            .iter()
            .rev()
            .flatten()
            .next()
            .map_or(0, |i| i + 1);
        let high = anchor[at..]
            .iter()
            .flatten()
            .next()
            .copied()
            .unwrap_or(active.len());
        let Some(index) = (low..high.max(low)).find(|&i| {
            // A set starting well after the lift ended belongs to another workout. The
            // slack is for trailing sets the phone never heard, which leave its end early.
            !taken[i]
                && !matches!((ended, active[i].start_time), (Some(end), Some(start)) if start > end + AFTER_END_SECS)
        }) else {
            continue;
        };
        taken[index] = true;
        let Some(end) = file_end(&active[index]) else {
            continue;
        };
        let row = &mut session.exercises[exercise as usize].sets[set as usize];
        row.done = true;
        row.done_at = Some(end);
        row.duration_secs = active[index].duration_secs;
        row.from_watch_file = true;
        filled += 1;
    }
    filled
}
