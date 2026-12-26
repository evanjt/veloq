//! What-if section detection over one riding area, without writing a byte.
//!
//! A preview runs the pure batch detector over the geographic component
//! containing a chosen point, on its own read-only SQLite connection, and
//! diffs the proposal against the live catalogue. The engine, the DB and the
//! evidence cache are untouched; the result leaves as one record.

use crate::FrequentSection;
use crate::observer::Announcement;
use rusqlite::{Connection, OpenFlags};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Instant;
use tracematch::sections::{RECUT_AGREEMENT, Tunables, mutual_overlap, shares_ground};

use super::super::{PersistentEngine, SectionDetectionProgress};

/// Tell the listener which phase a preview run entered.
///
/// The screen reads progress on the transition rather than on a timer, so a
/// phase that is set without being announced leaves the button where it stood.
/// The call blocks on JavaScript, so every site is on the worker thread and
/// none is under the engine lock or the preview slot lock.
fn notify_phase(phase: &str) {
    crate::observer::notify(Announcement::PreviewPhase(phase.to_string()));
}

fn announce_phase(progress: &SectionDetectionProgress, phase: &str, total: u32) {
    progress.set_phase(phase, total);
    notify_phase(phase);
}

/// Bin edge of the key an area is named by, in degrees of latitude.
const BIN_DEG: f64 = 0.045;

/// A (min_lat, max_lat, min_lng, max_lng) box in degrees.
type DegreeBox = (f64, f64, f64, f64);

/// The one preview slot. Occupied from start until the result is taken or the
/// run ends cancelled or dead, so a second preview can never overlap the
/// first: two resident pools would double the peak memory on a phone.
pub static SECTION_PREVIEW_HANDLE: LazyLock<Mutex<Option<SectionPreviewHandle>>> =
    LazyLock::new(|| Mutex::new(None));

/// A ranked riding area: one connected region of the user's library.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiPreviewCentre")]
pub struct PreviewCentre {
    /// "lat_bin:lng_bin" of the area's centre at ~5 km, an order-free ranking key.
    pub bin_key: String,
    pub lat: f64,
    pub lng: f64,
    /// Sum of section visit counts in the area, or activity count on fallback.
    pub visit_total: u32,
    /// 0 on the activities fallback.
    pub section_count: u32,
    /// Route groups centred in the area. 0 when none is.
    pub route_count: u32,
    /// The locality most of the area's sections are named for, when at least
    /// two share one. None leaves the screen to letter the area.
    pub name: Option<String>,
    /// "sections" | "activities"
    pub source: String,
}

/// One section's centre, or an activity's when there are no sections.
pub(crate) struct CentreMember {
    pub(crate) lat: f64,
    pub(crate) lng: f64,
    pub(crate) visits: u32,
    /// The athlete's name for the section, absent for a handle or an activity.
    pub(crate) name: Option<String>,
}

/// One route group's centre, assigned to the area it rides in.
pub(crate) struct RouteCentre {
    lat: f64,
    lng: f64,
}

/// The place a section name speaks of: the name without its last word, which
/// is the kind of ground ("climb", "loop"), or the whole name when it is one
/// word.
fn locality_of(name: &str) -> Option<&str> {
    let name = name.trim();
    let place = name
        .rsplit_once(char::is_whitespace)
        .map_or(name, |(head, _)| head.trim_end());
    (!place.is_empty()).then_some(place)
}

/// The locality at least two of `names` share, the most common first, then
/// the one spelled first.
fn shared_locality<'a>(names: impl Iterator<Item = &'a str>) -> Option<String> {
    let mut counts: HashMap<&str, u32> = HashMap::new();
    for place in names.filter_map(locality_of) {
        *counts.entry(place).or_insert(0) += 1;
    }
    counts
        .into_iter()
        .filter(|&(_, n)| n >= 2)
        .max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.cmp(a.0)))
        .map(|(place, _)| place.to_string())
}

/// The region of each point, as the lowest index of the points it is linked
/// to: two points share a region when a chain of points, each within `gap_m`
/// of the next, joins them.
pub(crate) fn linked_regions(points: &[(f64, f64)], gap_m: f64) -> Vec<usize> {
    let mut order: Vec<usize> = (0..points.len()).collect();
    order.sort_by(|&a, &b| points[a].0.total_cmp(&points[b].0));
    let gap_lat_deg = gap_m / 111_132.0;

    let mut parent: Vec<usize> = (0..points.len()).collect();
    fn root(parent: &mut [usize], mut i: usize) -> usize {
        while parent[i] != i {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        i
    }
    for (rank, &i) in order.iter().enumerate() {
        for &j in &order[rank + 1..] {
            if points[j].0 - points[i].0 > gap_lat_deg {
                break;
            }
            let (ri, rj) = (root(&mut parent, i), root(&mut parent, j));
            if ri == rj {
                continue;
            }
            if crate::persistence::haversine_distance_meters(
                points[i].0,
                points[i].1,
                points[j].0,
                points[j].1,
            ) <= gap_m
            {
                parent[rj.max(ri)] = rj.min(ri);
            }
        }
    }
    (0..points.len()).map(|i| root(&mut parent, i)).collect()
}

/// Group centres into riding regions by single linkage: two centres share a
/// region when a chain of centres, each within `gap_m` of the next, joins
/// them. A region is therefore the same however a grid would have cut it, and
/// no two regions returned are within `gap_m` of each other by any link.
///
/// The gap is the one the preview run clusters activities by, so an area a
/// chip names is the ground a run over it covers.
///
/// Each region reports the mean of its members' centres, summed in the order
/// given so the result does not depend on hash order. Ranked by visit total,
/// then by key.
pub(crate) fn riding_regions(
    members: &[CentreMember],
    routes: &[RouteCentre],
    gap_m: f64,
    count_sections: bool,
    source: &str,
) -> Vec<PreviewCentre> {
    let points: Vec<(f64, f64)> = members.iter().map(|m| (m.lat, m.lng)).collect();
    let region_of = linked_regions(&points, gap_m);

    struct Region {
        lat_sum: f64,
        lng_sum: f64,
        visit_total: u32,
        n: u32,
        routes: u32,
    }
    let mut regions: HashMap<usize, Region> = HashMap::new();
    for (i, m) in members.iter().enumerate() {
        let r = regions.entry(region_of[i]).or_insert(Region {
            lat_sum: 0.0,
            lng_sum: 0.0,
            visit_total: 0,
            n: 0,
            routes: 0,
        });
        r.lat_sum += m.lat;
        r.lng_sum += m.lng;
        r.visit_total += m.visits;
        r.n += 1;
    }

    for route in routes {
        let nearest = members
            .iter()
            .enumerate()
            .map(|(i, m)| {
                (
                    i,
                    crate::persistence::haversine_distance_meters(
                        route.lat, route.lng, m.lat, m.lng,
                    ),
                )
            })
            .filter(|&(_, d)| d <= gap_m)
            .min_by(|a, b| a.1.total_cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
        if let Some((i, _)) = nearest
            && let Some(r) = regions.get_mut(&region_of[i])
        {
            r.routes += 1;
        }
    }
    let mut names: HashMap<usize, Vec<&str>> = HashMap::new();
    for (i, m) in members.iter().enumerate() {
        if let Some(name) = m.name.as_deref() {
            names.entry(region_of[i]).or_default().push(name);
        }
    }

    let mut centres: Vec<PreviewCentre> = regions
        .into_iter()
        .map(|(key, r)| {
            let lat = r.lat_sum / f64::from(r.n);
            let lng = r.lng_sum / f64::from(r.n);
            PreviewCentre {
                bin_key: format!(
                    "{}:{}",
                    (lat / BIN_DEG).floor() as i64,
                    (lng / BIN_DEG).floor() as i64
                ),
                lat,
                lng,
                visit_total: r.visit_total,
                section_count: if count_sections { r.n } else { 0 },
                route_count: r.routes,
                name: names
                    .get(&key)
                    .and_then(|v| shared_locality(v.iter().copied())),
                source: source.to_string(),
            }
        })
        .collect();
    centres.sort_by(|a, b| {
        b.visit_total
            .cmp(&a.visit_total)
            .then_with(|| a.bin_key.cmp(&b.bin_key))
    });
    centres
}

/// The five caller-exposed detection knobs, overlaid onto the engine's live
/// config. Only these cross the boundary: trusting a whole caller-supplied
/// config would silently flip fields the panel never shows, `pool_sports`
/// first among them.
#[derive(Debug, Clone, Copy)]
pub struct PreviewOverlay {
    pub proximity_threshold: f64,
    pub min_section_length: f64,
    pub max_section_length: f64,
    pub min_activities: u32,
    pub divergence_threshold: f64,
}

/// Holds the attempt-store lease a preview run was started under, and frees it
/// however the run ends.
///
/// Released on drop, so a worker that panics, or a run nobody ever polls,
/// frees the key rather than leaving it claimed until the next launch mints a
/// generation. The default release is a failure: a run that reaches no
/// terminal path did not do its job, and the backoff is what stops a screen
/// asking again on every render.
struct PreviewLease {
    key: crate::persistence::attempts::JobKey,
    release: crate::persistence::attempts::Release,
    /// The library the run belongs to, captured before the worker started.
    /// A lease taken against one database is not a lease to free in another,
    /// and a restore mid-preview is what puts a different one under this drop.
    install: u64,
}

impl PreviewLease {
    fn taken(install: u64, key: crate::persistence::attempts::JobKey) -> Self {
        Self {
            key,
            install,
            release: crate::persistence::attempts::Release::failed(
                crate::persistence::start::FfiStartOutcome::Failed,
                Some("the preview did not return"),
            ),
        }
    }

    /// The run did what it was asked. A cancel counts: the athlete asked for
    /// it, so backing the key off would punish the next tap.
    fn done(&mut self) {
        self.release = crate::persistence::attempts::Release::Done;
    }
}

impl Drop for PreviewLease {
    fn drop(&mut self) {
        let release = std::mem::replace(
            &mut self.release,
            crate::persistence::attempts::Release::Done,
        );
        let at = crate::persistence::attempts::now_ms();
        crate::persistence::with_persistent_engine_for(self.install, |engine| {
            if let Err(e) = engine.release_job(&self.key, release, at) {
                log::warn!(
                    "veloqrs: [SectionPreview] could not release {}: {}",
                    self.key.as_str(),
                    e
                );
            }
        });
    }
}

/// Announces the end of a preview run to the observer, whatever the run's
/// outcome. Dropped last on the worker thread, so the sender is already gone
/// and a dead worker reads as disconnected rather than as still running.
struct PreviewFinished;

impl Drop for PreviewFinished {
    fn drop(&mut self) {
        crate::observer::notify(Announcement::PreviewFinished);
    }
}

/// How a finished preview run ended.
pub enum PreviewOutcome {
    /// The one payload.
    Complete(PreviewPayload),
    /// Cancelled cooperatively; nothing to take.
    Cancelled,
    /// The track pool could not be read.
    ReadFailed,
    /// Too much of the pool is unreadable for a real detect to cut over it.
    PoolUnusable { readable: usize, unreadable: u32 },
}

/// One poll of a preview handle.
pub enum PreviewPoll {
    Running,
    Complete,
    Cancelled,
    ReadFailed,
    /// The run refused the pool the real detect would also refuse.
    PoolUnusable,
    /// The worker died without sending (panic, failed open).
    Died,
}

/// Handle for one background preview run.
pub struct SectionPreviewHandle {
    receiver: mpsc::Receiver<PreviewOutcome>,
    pub progress: SectionDetectionProgress,
    cancel: Arc<AtomicBool>,
    outcome: Option<PreviewOutcome>,
}

impl SectionPreviewHandle {
    fn pump(&mut self) {
        if self.outcome.is_none()
            && let Ok(o) = self.receiver.try_recv()
        {
            self.outcome = Some(o);
        }
    }

    /// Non-blocking poll that also reports a dead worker thread.
    pub fn poll_status(&mut self) -> PreviewPoll {
        self.pump();
        match self.outcome {
            Some(PreviewOutcome::Complete(_)) => PreviewPoll::Complete,
            Some(PreviewOutcome::Cancelled) => PreviewPoll::Cancelled,
            Some(PreviewOutcome::ReadFailed) => PreviewPoll::ReadFailed,
            Some(PreviewOutcome::PoolUnusable { .. }) => PreviewPoll::PoolUnusable,
            None => match self.receiver.try_recv() {
                Ok(o) => {
                    self.outcome = Some(o);
                    match self.outcome {
                        Some(PreviewOutcome::Complete(_)) => PreviewPoll::Complete,
                        Some(PreviewOutcome::ReadFailed) => PreviewPoll::ReadFailed,
                        Some(PreviewOutcome::PoolUnusable { .. }) => PreviewPoll::PoolUnusable,
                        _ => PreviewPoll::Cancelled,
                    }
                }
                Err(mpsc::TryRecvError::Empty) => PreviewPoll::Running,
                Err(mpsc::TryRecvError::Disconnected) => PreviewPoll::Died,
            },
        }
    }

    /// Take the payload once. None while running, cancelled or already taken.
    pub fn take_payload(&mut self) -> Option<PreviewPayload> {
        self.pump();
        match self.outcome {
            Some(PreviewOutcome::Complete(_)) => match self.outcome.take() {
                Some(PreviewOutcome::Complete(payload)) => Some(payload),
                _ => None,
            },
            _ => None,
        }
    }

    /// Request cooperative cancellation; the worker checks between stages.
    pub fn request_cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    /// Block for the outcome (test path; production polls).
    pub fn recv(self) -> Option<PreviewOutcome> {
        if self.outcome.is_some() {
            return self.outcome;
        }
        self.receiver.recv().ok()
    }
}

/// The geographic component containing (lat, lng): connected components of
/// activity bounding boxes padded by half `gap_m`, the same construction the
/// detector's own geo clustering uses, so the preview pool is exactly the
/// pool the detector would place around that point. Returns the member ids
/// (sorted) and the union of their padded boxes, or None when no padded box
/// contains the point. Boxes at the (0, 0, 0, 0) sentinel carry no geometry
/// and are skipped.
///
/// **Chaining follows the detector's partition.** The detector clusters inside
/// one bucket: the single pooled bucket while `pool_sports` is set, which is
/// the default, and one sport's tracks otherwise. So with pooling on every
/// activity chains with every other whatever its sport, and a run that bridges
/// two riding areas pulls both in; chaining per sport instead left out the
/// activities the real detection reads, and the live sections they carry read
/// as removed. With pooling off the chain stays inside one sport.
///
/// The pool is still an area rather than one sport: a preview diffs every live
/// section on that ground, so each bucket whose own component holds the point
/// contributes it, and the union of those components is the pool.
pub(crate) fn cluster_for(
    boxes: &[(String, tracematch::Bounds)],
    lat: f64,
    lng: f64,
    sports: &HashMap<String, String>,
    gap_m: f64,
    pool_sports: bool,
) -> Option<(Vec<String>, DegreeBox)> {
    let pad_lat = gap_m * 0.5 / 111_132.0;
    let padded: Vec<Option<DegreeBox>> = boxes
        .iter()
        .map(|(_, b)| {
            if b.min_lat == 0.0 && b.max_lat == 0.0 && b.min_lng == 0.0 && b.max_lng == 0.0 {
                return None;
            }
            let mid = ((b.min_lat + b.max_lat) * 0.5).to_radians();
            let pad_lng = gap_m * 0.5 / (111_320.0 * mid.cos().abs().max(0.01));
            Some((
                b.min_lat - pad_lat,
                b.max_lat + pad_lat,
                b.min_lng - pad_lng,
                b.max_lng + pad_lng,
            ))
        })
        .collect();

    let mut uf: tracematch::UnionFind<usize> = tracematch::UnionFind::new();
    for i in 0..boxes.len() {
        uf.make_set(i);
    }
    let sport_of = |i: usize| {
        if pool_sports {
            ""
        } else {
            sports.get(&boxes[i].0).map(String::as_str).unwrap_or("")
        }
    };
    for (i, a) in padded.iter().enumerate() {
        let Some(a) = a else { continue };
        for (j, b) in padded.iter().enumerate().skip(i + 1) {
            let Some(b) = b else { continue };
            if sport_of(i) != sport_of(j) {
                continue;
            }
            if a.0 <= b.1 && b.0 <= a.1 && a.2 <= b.3 && b.2 <= a.3 {
                uf.union(&i, &j);
            }
        }
    }

    // One component per bucket that has ground at the point. Within a bucket the
    // component is unique, since two boxes both holding the point overlap at
    // it, so this is at most one root per bucket.
    let roots: HashSet<usize> = padded
        .iter()
        .enumerate()
        .filter(|(_, p)| p.is_some_and(|p| p.0 <= lat && lat <= p.1 && p.2 <= lng && lng <= p.3))
        .map(|(i, _)| uf.find(&i))
        .collect();
    if roots.is_empty() {
        return None;
    }

    let mut ids: Vec<String> = Vec::new();
    let mut bbox = (f64::MAX, f64::MIN, f64::MAX, f64::MIN);
    for (i, p) in padded.iter().enumerate() {
        let Some(p) = p else { continue };
        if roots.contains(&uf.find(&i)) {
            ids.push(boxes[i].0.clone());
            bbox.0 = bbox.0.min(p.0);
            bbox.1 = bbox.1.max(p.1);
            bbox.2 = bbox.2.min(p.2);
            bbox.3 = bbox.3.max(p.3);
        }
    }
    ids.sort();
    Some((ids, bbox))
}

// The payload crosses the FFI as a uniffi record rather than as JSON that the
// other side casts blind: a field renamed here used to compile, generate, pass
// the manifest check and reach the screen as `undefined`. The names are
// the records' own.
pub(crate) use crate::{
    FfiCatalogueCounts as PayloadCounts, FfiPreviewPool as PayloadPool,
    FfiPreviewResult as PreviewPayload, FfiPreviewSection as PayloadSection,
};

/// Does an auto section belong to a component: its ground inside the padded
/// box, and a pass by a pooled activity? The preview run and the catalogue the
/// screen opens on both scope by this, so the two can never disagree about
/// what belongs to the area, and ground the pool does not read can never show
/// as gone.
fn within_component(
    section: &FrequentSection,
    padded_bbox: DegreeBox,
    pool: &HashSet<&str>,
) -> bool {
    if !section
        .activity_ids
        .iter()
        .any(|id| pool.contains(id.as_str()))
    {
        return false;
    }
    let b = tracematch::geo_utils::compute_bounds(&section.polyline);
    b.min_lat <= padded_bbox.1
        && padded_bbox.0 <= b.max_lat
        && b.min_lng <= padded_bbox.3
        && padded_bbox.2 <= b.max_lng
}

/// The live auto sections a run diffs against: those the athlete can see,
/// inside the component. Superseded rows stay in memory as detection priors
/// but are hidden everywhere else, so the preview never draws or counts them.
fn scoped_live_catalogue(
    sections: &[Arc<FrequentSection>],
    superseded_ids: &HashSet<String>,
    padded_bbox: DegreeBox,
    pool: &HashSet<&str>,
    names: &std::collections::BTreeMap<String, String>,
) -> Vec<FrequentSection> {
    sections
        .iter()
        .filter(|s| !s.is_user_defined && !superseded_ids.contains(&s.id))
        .filter(|s| within_component(s, padded_bbox, pool))
        .map(|s| {
            let mut section = FrequentSection::clone(s);
            if let Some(name) = names.get(&s.id) {
                section.name = Some(name.clone());
            }
            section
        })
        .collect()
}

/// Diff two catalogues. `proposed` is the new state, `live` is the old.
/// Used by both the preview and the cutover.
pub(crate) fn diff_catalogues_public(
    proposed: &[&FrequentSection],
    live: &[FrequentSection],
) -> (PayloadCounts, Vec<PayloadSection>) {
    let proposed_owned: Vec<FrequentSection> = proposed.iter().map(|s| (*s).clone()).collect();
    let pinned = HashSet::new();
    diff_catalogues(&proposed_owned, live, &pinned)
}

fn encoded_polyline(points: &[tracematch::GpsPoint]) -> Vec<u8> {
    crate::persistence::codec::encode_polyline(points)
}

/// Diff the proposed catalogue against the scoped live one: greedy 1:1
/// pairing by descending mutual overlap among pairs sharing ground, then the
/// four-status classification. `RECUT_AGREEMENT` splits unchanged from
/// changed; unpaired rows are new or gone.
fn diff_catalogues(
    proposed: &[FrequentSection],
    live: &[FrequentSection],
    pinned: &HashSet<String>,
) -> (PayloadCounts, Vec<PayloadSection>) {
    let mut pairs: Vec<(usize, usize, f64)> = Vec::new();
    for (i, p) in proposed.iter().enumerate() {
        for (j, l) in live.iter().enumerate() {
            if shares_ground(&p.polyline, &l.polyline) {
                pairs.push((i, j, mutual_overlap(&p.polyline, &l.polyline)));
            }
        }
    }
    pairs.sort_by(|a, b| {
        b.2.total_cmp(&a.2)
            .then_with(|| (a.0, a.1).cmp(&(b.0, b.1)))
    });

    let mut proposed_match: Vec<Option<(usize, f64)>> = vec![None; proposed.len()];
    let mut live_taken: Vec<bool> = vec![false; live.len()];
    for (i, j, overlap) in pairs {
        if proposed_match[i].is_none() && !live_taken[j] {
            proposed_match[i] = Some((j, overlap));
            live_taken[j] = true;
        }
    }

    let mut counts = PayloadCounts {
        current: live.len() as u32,
        proposed: proposed.len() as u32,
        unchanged: 0,
        changed: 0,
        new: 0,
        gone: 0,
    };
    let mut rows: Vec<PayloadSection> = Vec::with_capacity(proposed.len() + live.len());

    for (i, p) in proposed.iter().enumerate() {
        let (status, live_ref) = match proposed_match[i] {
            Some((j, overlap)) if overlap >= RECUT_AGREEMENT => {
                counts.unchanged += 1;
                ("unchanged".to_string(), Some(&live[j]))
            }
            Some((j, _)) => {
                counts.changed += 1;
                ("changed".to_string(), Some(&live[j]))
            }
            None => {
                counts.new += 1;
                ("new".to_string(), None)
            }
        };
        rows.push(PayloadSection {
            id: p.id.clone(),
            live_id: live_ref.map(|l| l.id.clone()),
            status,
            name: live_ref.and_then(|l| l.name.clone()),
            polyline: encoded_polyline(&p.polyline),
            visits: p.visit_count,
            distance_m: p.distance_meters,
            elevation_gain_m: p.elevation_gain_m,
            avg_grade_percent: p.avg_grade_percent,
            pinned: live_ref.is_some_and(|l| pinned.contains(&l.id)),
        });
    }

    for (j, l) in live.iter().enumerate() {
        if live_taken[j] {
            continue;
        }
        counts.gone += 1;
        rows.push(PayloadSection {
            id: l.id.clone(),
            live_id: None,
            status: "gone".to_string(),
            name: l.name.clone(),
            polyline: encoded_polyline(&l.polyline),
            visits: l.visit_count,
            distance_m: l.distance_meters,
            elevation_gain_m: l.elevation_gain_m,
            avg_grade_percent: l.avg_grade_percent,
            pinned: pinned.contains(&l.id),
        });
    }

    (counts, rows)
}

impl PersistentEngine {
    /// Ranked riding areas, each a connected region of the library. The
    /// sections substrate (bounds cache + visit counts) speaks for the
    /// catalogue when any auto section outside the virtual sports carries
    /// bounds; otherwise activity boxes stand in, with the (0, 0, 0, 0)
    /// sentinel filtered. Ordered visit_total DESC then bin_key ASC.
    pub fn preview_centres(&self, limit: u32) -> Vec<PreviewCentre> {
        pooled::preview_centres(&self.db, limit)
    }

    /// Sport per activity id, as `cluster_for` and the detector both key on.
    fn sport_map(&self) -> HashMap<String, String> {
        self.activity_metadata
            .values()
            .map(|m| (m.id.clone(), m.sport_type.clone()))
            .collect()
    }

    /// The live auto catalogue for the riding area containing (lat, lng), in
    /// the preview's own section shape. Scoped by the same component and
    /// padded box a run uses, so what the screen shows on open is exactly the
    /// catalogue the next run will diff against.
    ///
    /// Reads only what is already persisted, so it costs one bounds sweep and
    /// a pin lookup rather than a detect. Returns None when no activity's
    /// padded box contains the point.
    pub fn preview_current(&self, lat: f64, lng: f64) -> Option<Vec<PayloadSection>> {
        pooled::preview_current(&self.db, lat, lng)
    }

    /// The activities in the geo component containing (lat, lng): the pool a
    /// preview would run over, and so the identity of the job.
    ///
    /// Read before the run rather than inside it, because the attempt store's
    /// key has to exist before anything is claimed. Two taps a metre apart
    /// resolve to one component and are therefore one job, which is the whole
    /// reason the key is not the raw coordinates.
    ///
    /// This walks the bounds a second time, since `preview_detect_background`
    /// resolves the component again for itself. Both walks are over memory,
    /// a bbox scan of the metadata map, and threading a resolved component
    /// into the function whose job is to resolve one is the worse trade.
    ///
    /// None when no activity's padded box contains the point.
    pub fn preview_component(&self, lat: f64, lng: f64) -> Option<Vec<String>> {
        pooled::preview_component(&self.db, lat, lng)
    }

    /// Start a preview run over the component containing (lat, lng).
    ///
    /// Snapshots everything the worker needs from memory under the engine `Mutex`,
    /// then spawns. The worker opens its own read-only connection, loads the
    /// component's pool, runs the pure batch detector and diffs against the
    /// live catalogue scoped to the component. A detection-suspension guard
    /// rides with the worker so no real detect can overlap the run.
    ///
    /// Returns None when no activity's padded box contains the point.
    ///
    /// `key` is the attempt-store lease the caller already took. It is released
    /// by the worker itself, on the thread that knows how the run ended, the
    /// same shape `spawn_once` uses: a run whose poller walks away still frees
    /// its key, and a panic in the worker counts as a failed attempt.
    pub fn preview_detect_background(
        &self,
        lat: f64,
        lng: f64,
        overlay: PreviewOverlay,
        key: crate::persistence::attempts::JobKey,
    ) -> Option<SectionPreviewHandle> {
        let boxes: Vec<(String, tracematch::Bounds)> = self
            .activity_metadata
            .values()
            .map(|m| (m.id.clone(), m.bounds))
            .collect();
        let sport_map = self.sport_map();
        let (component_ids, padded_bbox) = cluster_for(
            &boxes,
            lat,
            lng,
            &sport_map,
            Tunables::DEFAULT.cluster_gap_m,
            self.section_config.pool_sports,
        )?;

        let mut effective_config = self.section_config.clone();
        effective_config.proximity_threshold = overlay.proximity_threshold;
        effective_config.min_section_length = overlay.min_section_length;
        effective_config.max_section_length = overlay.max_section_length;
        effective_config.min_activities = overlay.min_activities;
        effective_config.divergence_threshold = overlay.divergence_threshold;

        // Live auto sections whose ground can intersect the component. The
        // diff omits everything outside, so far-away sections never surface
        // as gone.
        self.ensure_named_overlay();
        let names = self.named_overlay_cached_names();
        let live_scoped = {
            let pool: HashSet<&str> = component_ids.iter().map(String::as_str).collect();
            scoped_live_catalogue(
                &self.sections,
                &self.superseded_ids,
                padded_bbox,
                &pool,
                &names,
            )
        };

        let db_path = self.db_path.clone();
        let (tx, rx) = mpsc::channel();
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_worker = Arc::clone(&cancel);
        let progress = SectionDetectionProgress::new();
        progress.set_phase("loading", component_ids.len() as u32);
        let progress_worker = progress.clone();

        // Held for the whole run and dropped by the worker, so a real detect
        // refuses while a preview is in flight.
        let suspend = super::conditioning::suspend_detection();

        // Which library this preview belongs to, read here, on the thread that
        // holds the engine, rather than on the worker.
        let install_at_spawn = crate::persistence::engine_install();

        crate::threads::spawn_named("veloq-preview", move || {
            let _finish = PreviewFinished;
            let _suspend = suspend;
            // The lease is freed on the thread that knows how the run ended,
            // so a poller that walks away still frees it and a panic here is a
            // failed attempt rather than a key nothing can claim again. It
            // starts on failed and the terminal paths say otherwise, which is
            // `spawn_once`'s shape.
            let mut lease = PreviewLease::taken(install_at_spawn, key);
            // The caller set "loading" before the spawn, but under the engine
            // `Mutex` and the preview slot lock. The notice blocks on
            // JavaScript, so it is made here, off both.
            notify_phase("loading");
            // A capture outlives the body's locals, so the sender moves into one
            // and drops before the finish notice.
            let sender = tx;
            let started = Instant::now();

            let conn = match Connection::open_with_flags(
                &db_path,
                OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
            ) {
                Ok(c) => {
                    let _ = c.busy_timeout(std::time::Duration::from_secs(5));
                    c
                }
                Err(e) => {
                    log::error!("veloqrs: [SectionPreview] Failed to open read-only DB: {e:?}");
                    return;
                }
            };

            // Durable pin intent, read here so the snapshot never touches
            // SQLite under the engine `Mutex`.
            let pinned: HashSet<String> =
                crate::persistence::sections::pooled::pinned_section_ids(&conn)
                    .into_iter()
                    .collect();

            // Occasion floor input, same query and epoch floor as the real
            // detect. Dates before 2000 read as unknown.
            let mut start_epochs: HashMap<String, i64> = HashMap::new();
            if let Ok(mut stmt) =
                conn.prepare("SELECT id, start_date FROM activities WHERE start_date >= 946684800")
            {
                let rows = stmt.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
                });
                if let Ok(rows) = rows {
                    for (id, e) in rows.flatten() {
                        start_epochs.insert(id, e);
                    }
                }
            }

            let pool = match super::track_pool::load_tracks_chunked(
                &conn,
                &component_ids,
                &progress_worker,
                &cancel_worker,
            ) {
                Ok(pool) => pool,
                Err(error) => {
                    lease.done();
                    match error {
                        super::track_pool::TrackLoadError::Cancelled => {
                            sender.send(PreviewOutcome::Cancelled).ok();
                        }
                        super::track_pool::TrackLoadError::ReadFailed => {
                            announce_phase(&progress_worker, "aborted", 0);
                            sender.send(PreviewOutcome::ReadFailed).ok();
                        }
                    }
                    return;
                }
            };
            if cancel_worker.load(Ordering::SeqCst) {
                lease.done();
                sender.send(PreviewOutcome::Cancelled).ok();
                return;
            }

            log::info!(
                "veloqrs: [SectionPreview] Pool loaded: {} tracks ({} empty, {} unreadable) of {} component ids",
                pool.tracks.len(),
                pool.empty,
                pool.unreadable(),
                component_ids.len()
            );

            // Same gate as the real detect, so a preview never proposes
            // sections a Keep would refuse to cut. Read-only, so the refusal
            // is reported to the caller and nothing is recorded.
            if !super::detection::pool_is_usable(pool.readable, pool.unreadable()) {
                log::error!(
                    "veloqrs: [SectionPreview] Refusing the preview: {} of {} stored tracks in the component are unreadable",
                    pool.unreadable(),
                    pool.readable + pool.unreadable()
                );
                announce_phase(&progress_worker, "aborted", 0);
                sender
                    .send(PreviewOutcome::PoolUnusable {
                        readable: pool.readable,
                        unreadable: pool.unreadable() as u32,
                    })
                    .ok();
                return;
            }

            announce_phase(&progress_worker, "analyzing", pool.tracks.len() as u32);

            // The same seconds the real detect reads, loaded the same way.
            // A preview that judged the lift veto on geometry alone would
            // propose ground a Keep then refuses, or hide ground it cuts.
            let Ok(seconds) = super::track_pool::load_seconds_chunked(&conn, &pool.tracks) else {
                lease.done();
                sender.send(PreviewOutcome::Cancelled).ok();
                return;
            };
            let seconds_view = super::track_pool::seconds_view(&seconds);

            let detection = tracematch::detect_batch(
                &tracematch::DetectInput::new(&pool.tracks, &sport_map)
                    .with_seconds(&seconds_view)
                    .with_start_epochs(&start_epochs),
                &effective_config,
                &Tunables::DEFAULT,
            );

            // Past this point the detect has already run to completion; a
            // cancel now discards the result rather than aborting work.
            if cancel_worker.load(Ordering::SeqCst) {
                lease.done();
                sender.send(PreviewOutcome::Cancelled).ok();
                return;
            }

            announce_phase(&progress_worker, "diffing", 1);
            let (counts, sections) = diff_catalogues(&detection.sections, &live_scoped, &pinned);

            let payload = PreviewPayload {
                pool: PayloadPool {
                    activities: pool.tracks.len() as u32,
                    empty: pool.empty,
                    unreadable: pool.unreadable() as u32,
                },
                elapsed_ms: started.elapsed().as_millis() as f64,
                config: crate::FfiSectionConfig::from(&effective_config),
                counts,
                sections,
            };

            announce_phase(&progress_worker, "complete", 1);
            progress_worker.increment();
            lease.done();
            sender.send(PreviewOutcome::Complete(payload)).ok();
        });

        Some(SectionPreviewHandle {
            receiver: rx,
            progress,
            cancel,
            outcome: None,
        })
    }
}

/// The component resolve over a pooled connection.
///
/// The engine held this because it walks `activity_metadata`,
/// which is memory. Every field it reads, the id, the sport and the bounding
/// box, is a column on `activities` that the memory tier is loaded from at
/// init, so the query answers the same thing and nothing needs a shared borrow
/// of the engine to start a preview.
pub(crate) mod pooled {
    use rusqlite::Connection;
    use std::collections::HashMap;
    use tracematch::Bounds;

    use super::{
        CentreMember, PayloadSection, PreviewCentre, RouteCentre, Tunables, cluster_for,
        encoded_polyline, riding_regions, within_component,
    };
    use std::collections::HashSet;

    /// Whether detection pools every sport into one cluster, read from the
    /// stored config the way the engine loads it.
    fn pools_sports(conn: &Connection) -> bool {
        crate::persistence::settings::section_config_from(conn)
            .map(|c| c.pool_sports)
            .unwrap_or_else(|_| tracematch::SectionConfig::default().pool_sports)
    }

    /// [`PersistentEngine::preview_current`](crate::persistence::PersistentEngine::preview_current)
    /// on a connection: bounds and sports from `activities`, pins from
    /// `section_pins`, the auto catalogue from `sections`, names from the
    /// overlay. The engine method calls this too, so the scoping rule lives
    /// once.
    pub(crate) fn preview_current(
        conn: &Connection,
        lat: f64,
        lng: f64,
    ) -> Option<Vec<PayloadSection>> {
        let mut boxes: Vec<(String, Bounds)> = Vec::new();
        let mut sports: HashMap<String, String> = HashMap::new();
        let sport = crate::persistence::records::activity_sport_sql();
        if let Ok(mut stmt) = conn.prepare_cached(&format!(
            "SELECT a.id, {sport},
                    a.min_lat, a.max_lat, a.min_lng, a.max_lng
             FROM activities a LEFT JOIN activity_metrics am ON am.activity_id = a.id"
        )) {
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    Bounds {
                        min_lat: row.get(2)?,
                        max_lat: row.get(3)?,
                        min_lng: row.get(4)?,
                        max_lng: row.get(5)?,
                    },
                ))
            });
            if let Ok(rows) = rows {
                for (id, sport, bounds) in rows.flatten() {
                    sports.insert(id.clone(), sport);
                    boxes.push((id, bounds));
                }
            }
        }
        let (component_ids, padded_bbox) = cluster_for(
            &boxes,
            lat,
            lng,
            &sports,
            Tunables::DEFAULT.cluster_gap_m,
            pools_sports(conn),
        )?;
        let pool: HashSet<&str> = component_ids.iter().map(String::as_str).collect();

        let names = crate::persistence::sections::named::pooled::overlay_names(conn);
        let pinned: HashSet<String> =
            crate::persistence::sections::pooled::pinned_section_ids(conn)
                .into_iter()
                .collect();

        let rows = crate::persistence::sections::pooled::catalogue_sections(conn, None, None)
            .into_iter()
            .filter(|s| !s.is_user_defined)
            .filter(|s| within_component(s, padded_bbox, &pool))
            .map(|s| PayloadSection {
                live_id: Some(s.id.clone()),
                status: "unchanged".to_string(),
                name: names.get(&s.id).cloned().or_else(|| s.name.clone()),
                polyline: encoded_polyline(&s.polyline),
                visits: s.visit_count,
                distance_m: s.distance_meters,
                elevation_gain_m: s.elevation_gain_m,
                avg_grade_percent: s.avg_grade_percent,
                pinned: pinned.contains(&s.id),
                id: s.id,
            })
            .collect();
        Some(rows)
    }

    /// The centre of every route group with a recorded box, outdoor sports only.
    fn route_centres(conn: &Connection) -> Vec<RouteCentre> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng, sport_type
             FROM route_groups WHERE bounds_min_lat IS NOT NULL ORDER BY id",
        ) else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map([], |row| {
            Ok((
                row.get::<_, f64>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
                row.get::<_, f64>(3)?,
                row.get::<_, String>(4)?,
            ))
        }) else {
            return Vec::new();
        };
        rows.flatten()
            .filter(|(.., sport)| !crate::sport::is_virtual(sport))
            .map(|(min_lat, max_lat, min_lng, max_lng, _)| RouteCentre {
                lat: (min_lat + max_lat) * 0.5,
                lng: (min_lng + max_lng) * 0.5,
            })
            .collect()
    }

    /// Ranked riding regions, off committed rows.
    pub(crate) fn preview_centres(conn: &Connection, limit: u32) -> Vec<PreviewCentre> {
        let mut members: Vec<CentreMember> = Vec::new();
        let mut source = "sections";
        let names = crate::persistence::sections::named::pooled::overlay_names(conn);

        // The same members the run's catalogue offers: visible rows, not the
        // athlete's accepted sections (the run drops those from its list).
        if let Ok(mut stmt) = conn.prepare(&format!(
            "SELECT id, bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng, visit_count,
                    sport_type
             FROM sections
             WHERE section_type = 'auto' AND bounds_min_lat IS NOT NULL
               AND {} AND is_user_defined = 0
             ORDER BY id",
            crate::persistence::sections::queries::pooled::VISIBLE_FILTER,
        )) {
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, f64>(1)?,
                    row.get::<_, f64>(2)?,
                    row.get::<_, f64>(3)?,
                    row.get::<_, f64>(4)?,
                    row.get::<_, u32>(5)?,
                    row.get::<_, String>(6)?,
                ))
            });
            if let Ok(rows) = rows {
                for (id, min_lat, max_lat, min_lng, max_lng, visits, sport) in rows.flatten() {
                    if crate::sport::is_virtual(&sport) {
                        continue;
                    }
                    members.push(CentreMember {
                        lat: (min_lat + max_lat) * 0.5,
                        lng: (min_lng + max_lng) * 0.5,
                        visits,
                        name: names
                            .get(&id)
                            .filter(|n| !crate::persistence::sections::named::is_section_handle(n))
                            .cloned(),
                    });
                }
            }
        }

        if members.is_empty() {
            source = "activities";
            let sport = crate::persistence::records::activity_sport_sql();
            if let Ok(mut stmt) = conn.prepare(&format!(
                "SELECT a.min_lat, a.max_lat, a.min_lng, a.max_lng, {sport}
                 FROM activities a LEFT JOIN activity_metrics am ON am.activity_id = a.id
                 ORDER BY a.id"
            )) {
                let rows = stmt.query_map([], |row| {
                    Ok((
                        row.get::<_, f64>(0)?,
                        row.get::<_, f64>(1)?,
                        row.get::<_, f64>(2)?,
                        row.get::<_, f64>(3)?,
                        row.get::<_, Option<String>>(4)?,
                    ))
                });
                if let Ok(rows) = rows {
                    for (min_lat, max_lat, min_lng, max_lng, sport) in rows.flatten() {
                        if min_lat == 0.0 && max_lat == 0.0 && min_lng == 0.0 && max_lng == 0.0 {
                            continue;
                        }
                        if sport.as_deref().is_some_and(crate::sport::is_virtual) {
                            continue;
                        }
                        members.push(CentreMember {
                            lat: (min_lat + max_lat) * 0.5,
                            lng: (min_lng + max_lng) * 0.5,
                            visits: 1,
                            name: None,
                        });
                    }
                }
            }
        }

        let routes = route_centres(conn);
        let mut centres = riding_regions(
            &members,
            &routes,
            Tunables::DEFAULT.cluster_gap_m,
            source == "sections",
            source,
        );
        centres.truncate(limit as usize);
        centres
    }

    pub(crate) fn preview_component(conn: &Connection, lat: f64, lng: f64) -> Option<Vec<String>> {
        let sport = crate::persistence::records::activity_sport_sql();
        let Ok(mut stmt) = conn.prepare(&format!(
            "SELECT a.id, {sport},
                    a.min_lat, a.max_lat, a.min_lng, a.max_lng
             FROM activities a LEFT JOIN activity_metrics am ON am.activity_id = a.id
             WHERE a.min_lat IS NOT NULL"
        )) else {
            return None;
        };
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    Bounds {
                        min_lat: row.get(2)?,
                        max_lat: row.get(3)?,
                        min_lng: row.get(4)?,
                        max_lng: row.get(5)?,
                    },
                ))
            })
            .ok()?;

        let mut boxes: Vec<(String, Bounds)> = Vec::new();
        let mut sport_map: HashMap<String, String> = HashMap::new();
        for (id, sport_type, bounds) in rows.flatten() {
            sport_map.insert(id.clone(), sport_type);
            boxes.push((id, bounds));
        }

        cluster_for(
            &boxes,
            lat,
            lng,
            &sport_map,
            Tunables::DEFAULT.cluster_gap_m,
            pools_sports(conn),
        )
        .map(|(ids, _)| ids)
    }
}
