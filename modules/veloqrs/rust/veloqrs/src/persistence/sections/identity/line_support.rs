//! How many of a section's passes follow a moved line, and how many the line
//! it replaced.
//!
//! A told change that moved a section's line stores the two counts beside the
//! confirmations it waited for, so its row can say the new line won on the
//! passes and by how many. They are facts of the moment the change fired: the
//! tracks and the debounce behind them are gone afterwards, so a row written
//! without them reads as not recorded.

use super::*;
use tracematch::sections::{GROUND_TOL_M, PointIndex, RECUT_SIDEWAYS_M, build_rtree};

/// Metres between the points each line is measured at.
const SAMPLE_M: f64 = 5.0;

/// How near a line a point of a pass runs to be on it.
const ON_LINE_M: f64 = GROUND_TOL_M;

/// How much nearer one line than the other a point runs for it to tell the
/// two apart. Over ground both lines share, a point is as near the one as the
/// other, and says nothing.
const APART_M: f64 = RECUT_SIDEWAYS_M;

/// The section's passes over the ground a change moved, counted on each side,
/// and the confirmations the change reached and needed. `confirmations` is
/// `None` for a change that waited for none.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct LineSupport {
    pub(crate) new_line: u32,
    pub(crate) old_line: u32,
    pub(crate) confirmations: Option<tracematch::Confirmations>,
}

impl LineSupport {
    /// Write the counts into a ledger row's details, under the keys the
    /// ledger read takes them from.
    pub(crate) fn write_into(&self, details: &mut serde_json::Map<String, serde_json::Value>) {
        use super::super::ledger_details::{
            CONFIRMATIONS_NEEDED, CONFIRMED, PASSES_NEW_LINE, PASSES_OLD_LINE,
        };
        details.insert(PASSES_NEW_LINE.into(), self.new_line.into());
        details.insert(PASSES_OLD_LINE.into(), self.old_line.into());
        if let Some(confirmations) = self.confirmations {
            details.insert(CONFIRMED.into(), confirmations.reached.into());
            details.insert(CONFIRMATIONS_NEEDED.into(), confirmations.needed.into());
        }
    }
}

/// The line a move is counted against, when the move is told: the line of the
/// newest told version of `section_id`, else `replaced`. `None` when the new
/// line is shown quietly, so a quiet change reads no track.
pub(super) fn told_against(
    conn: &Connection,
    section_id: &str,
    replaced: &[GpsPoint],
    after: &[GpsPoint],
) -> Option<Vec<GpsPoint>> {
    let reference =
        super::super::changes::told_line_on(conn, section_id).unwrap_or_else(|| replaced.to_vec());
    super::super::changes::moved_enough(&reference, after).then_some(reference)
}

/// Count the passes of a section whose line moved from `old` to `new`.
/// `passes` is every pass the section held either side of the change, the
/// portions cut over either line: one activity's portions that overlap are one
/// pass. Each pass is read point by point on its own track, and every point
/// that runs on one of the lines and nearer one than the other votes for it.
/// A pass goes to the line most of its votes name, and a pass with no vote, or
/// as many for each, never covered the ground that moved and is in neither
/// count. Tracks are read a chunk at a time.
pub(super) fn count_passes<'a>(
    conn: &Connection,
    old: &[GpsPoint],
    new: &[GpsPoint],
    passes: impl IntoIterator<Item = &'a tracematch::SectionPortion>,
) -> (u32, u32) {
    if old.len() < 2 || new.len() < 2 {
        return (0, 0);
    }
    let mut spans: BTreeMap<&str, Vec<(usize, usize)>> = BTreeMap::new();
    for pass in passes {
        let (a, b) = (pass.start_index as usize, pass.end_index as usize);
        spans
            .entry(pass.activity_id.as_str())
            .or_default()
            .push((a.min(b), a.max(b)));
    }
    for list in spans.values_mut() {
        *list = merged(std::mem::take(list));
    }
    let old_line = tracematch::sections::resample_by_arc(old, SAMPLE_M);
    let new_line = tracematch::sections::resample_by_arc(new, SAMPLE_M);
    let (old_index, new_index) = (build_rtree(&old_line), build_rtree(&new_line));
    let ids: Vec<&str> = spans.keys().copied().collect();
    let (mut on_new, mut on_old) = (0u32, 0u32);
    read_arrival_chunks(conn, &ids, |_, tracks| {
        note_tracks_read(tracks.len());
        for (aid, track) in tracks {
            for &(start, end) in spans.get(aid.as_str()).into_iter().flatten() {
                let Some(points) = track.get(start..=end.min(track.len().saturating_sub(1))) else {
                    continue;
                };
                match side_of(points, &old_index, &new_index) {
                    Some(Side::New) => on_new += 1,
                    Some(Side::Old) => on_old += 1,
                    None => {}
                }
            }
        }
        ControlFlow::Continue(())
    });
    (on_new, on_old)
}

enum Side {
    New,
    Old,
}

/// The line a pass's points run nearer over the ground the two lines do not
/// share, or `None` when no point tells them apart or as many name each.
fn side_of(points: &[GpsPoint], old: &PointIndex, new: &PointIndex) -> Option<Side> {
    let (mut new_votes, mut old_votes) = (0usize, 0usize);
    for point in points {
        let at = [point.latitude, point.longitude];
        let (Some((_, to_old)), Some((_, to_new))) = (old.nearest(&at), new.nearest(&at)) else {
            continue;
        };
        if to_old.min(to_new) > ON_LINE_M || (to_old - to_new).abs() < APART_M {
            continue;
        }
        if to_new < to_old {
            new_votes += 1;
        } else {
            old_votes += 1;
        }
    }
    match new_votes.cmp(&old_votes) {
        std::cmp::Ordering::Greater => Some(Side::New),
        std::cmp::Ordering::Less => Some(Side::Old),
        std::cmp::Ordering::Equal => None,
    }
}

/// Index spans, overlapping or touching ones joined, in order.
fn merged(mut spans: Vec<(usize, usize)>) -> Vec<(usize, usize)> {
    spans.sort_unstable();
    let mut out: Vec<(usize, usize)> = Vec::with_capacity(spans.len());
    for (start, end) in spans {
        match out.last_mut() {
            Some(last) if start <= last.1 + 1 => last.1 = last.1.max(end),
            _ => out.push((start, end)),
        }
    }
    out
}

thread_local! {
    static TRACKS_READ: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn note_tracks_read(n: usize) {
    TRACKS_READ.with(|read| read.set(read.get() + n));
}

/// Member tracks this thread has read to count passes on a moved line, for
/// the tests that pin that a quiet change reads none.
#[cfg(feature = "counters")]
pub fn line_support_tracks_read() -> usize {
    TRACKS_READ.with(std::cell::Cell::get)
}
