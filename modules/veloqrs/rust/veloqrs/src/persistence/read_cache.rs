//! What a pooled read is allowed to remember between calls.
//!
//! A pooled read reaches SQLite and nothing else, so the LRUs the engine keeps
//! are not available to it: they belong to `PersistentEngine`, they are
//! mutated by the write path, and reaching them from a reader would put the
//! engine lock back in front of the read this whole path exists to take out
//! from behind it.
//!
//! So a read that is worth remembering is remembered here instead, beside the
//! pool and under its own lock. What makes that safe is the stamp: SQLite's
//! `PRAGMA data_version` changes whenever any **other** connection commits, so
//! a cached value is served only while the database has not moved since it was
//! filled, and the whole cache is dropped the moment it has. A reader cannot
//! serve a stale row that way, only a slightly older one it would have read
//! anyway.
//!
//! The stamp is read on a connection of this module's own, not on the caller's
//! pooled one. Two connections' `data_version` values are unrelated, so a
//! stamp taken on whichever reader happened to serve the call would compare
//! against a number from a different counter and either miss every time or,
//! worse, hit when the database had moved.

use crate::poison::Recover;
use std::cell::Cell;
use std::num::NonZeroUsize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

use lru::LruCache;
use rusqlite::{Connection, OpenFlags};
use tracematch::RouteSignature;

struct ReadCache {
    generation: AtomicU64,
    /// The database, and the connection the stamp is read on. Opened on the
    /// first cached read after a bind.
    stamp: Mutex<Stamp>,
    /// The sports the map tab's filter chips offer: a `DISTINCT` over every
    /// metrics row, asked on every map read, and answered from four or five
    /// values that change only when a sync lands.
    sport_types: Mutex<Option<Vec<String>>>,
    /// The ranges the route filters are drawn over, with the minimum they were
    /// worked out for. Each is an aggregate over every route's attempts, asked
    /// on the head read of the routes screen, and it moves only when a commit
    /// does.
    route_bounds: Mutex<Option<(u32, super::routes_screen::RouteBounds)>>,
    /// What each section's wellness card can say, by section. Worked out over
    /// every section's attempts, so it is held until a commit moves the
    /// database rather than rebuilt for each page of the list.
    wellness_links: Mutex<Option<Arc<std::collections::HashMap<String, &'static str>>>>,
    /// Route signatures, by activity. The feed asks for one per card it draws
    /// and asks again on every scroll back, and a signature is a blob to
    /// decode rather than a row to read, so this is the one read where the
    /// saving is the parse and not the query.
    signatures: Mutex<LruCache<String, Arc<RouteSignature>>>,
    /// Section performances, by section and sport filter. The section detail
    /// screen asks for one and the insights batch asks for many in a row, and
    /// the answer is built from every traversal of the section, so this is the
    /// engine's `perf_cache` on the reader's side of the lock.
    performances: Mutex<LruCache<String, Arc<crate::SectionPerformanceResult>>>,
    /// Section lap delta curves, keyed as `performances` is and built from
    /// them. Each lap costs a track and a stream decode, and the section
    /// screen asks again on every time chip, which only filters this set.
    /// Weighed by curve bytes, since one long route's curves outweigh a
    /// screenful of performance results.
    lap_curves: Mutex<LapCurveSlot>,
    /// The streams of chosen laps on a section's or route's grid, by the
    /// section or route, sport, laps and series asked. The page asks again
    /// whenever it redraws the same choice, and each answer costs a track and
    /// streams decoded for every lap, so a handful are held.
    lap_series: Mutex<LruCache<String, Arc<Result<crate::FfiLapSeriesRead, String>>>>,
    /// The corridors an athlete named, resolved onto the catalogue: the name
    /// per section and the corridor listing. One value for the whole library,
    /// and every pooled read that names a section or lists corridors wants
    /// it, so it is a slot rather than an LRU.
    named_overlay: Mutex<Option<Arc<crate::persistence::sections::named::NamedOverlay>>>,
    /// Each live split child's parent and part. Every pooled name read in a
    /// library holding an unnamed split child composes from it, and building
    /// it walks the whole ledger, so it is a slot like the overlay.
    split_lineage: Mutex<Option<Arc<crate::persistence::sections::numbers::SplitLineage>>>,
    /// The map's section overlay, every line encoded. Building it decodes and
    /// re-encodes the whole catalogue, and the map asks again each time the
    /// layer is shown, so a slot holds it until something commits.
    map_sections: Mutex<Option<Arc<Vec<crate::FfiMapSection>>>>,
    /// The old-versus-new sections map: retired and current lines and the pairs
    /// between them. Building it decodes every retired and catalogue line and
    /// compares the ones that meet, and a selection on the map asks again.
    retired_map: Mutex<Option<Arc<crate::FfiRetiredMapData>>>,
}

/// How many signatures to keep. The feed draws a screenful and the athlete
/// scrolls back over the same cards, so a couple of hundred covers a session's
/// worth without holding a library of blobs in memory.
const SIGNATURE_CAPACITY: usize = 200;

/// How many section performance results to keep. The insights batch asks for
/// a screenful of sections at once, and each result carries every traversal,
/// so this is a screenful and not a library.
const PERFORMANCE_CAPACITY: usize = 32;

/// How many lap series answers to keep. Each is at most ten laps of four
/// streams, so a screenful of choices is a few hundred kilobytes.
const LAP_SERIES_CAPACITY: usize = 16;

/// How many bytes of lap curves to keep. One long route ridden fifty times
/// carries about 0.9 MB of curves, so this holds the open screen and the few
/// before it rather than a session's browsing.
const LAP_CURVE_BUDGET: usize = 4 * 1024 * 1024;

/// The curve data an entry holds: four bytes for each point of every lap's
/// delta, split delta and split time, of a direction's typical lap, and for
/// each split of a direction's summary, which is all that grows with the
/// route. The previous record shares its lap's arrays and adds nothing.
fn lap_curve_bytes(curves: &Option<crate::FfiSectionLapCurves>) -> usize {
    let Some(curves) = curves else { return 0 };
    let directions = || [&curves.forward, &curves.reverse].into_iter().flatten();
    let laps: usize = directions()
        .flat_map(|direction| &direction.laps)
        .map(|lap| {
            (lap.delta_secs.len() + lap.split_delta_secs.len() + lap.split_secs.len())
                * size_of::<f32>()
        })
        .sum();
    let typical: usize = directions()
        .filter_map(|direction| direction.typical_delta_secs.as_ref())
        .map(|curve| curve.len() * size_of::<f32>())
        .sum();
    let summaries: usize = directions()
        .filter_map(|direction| direction.split_summary.as_ref())
        .map(|summary| {
            (summary.median_secs.len()
                + summary.lower_quartile_secs.len()
                + summary.upper_quartile_secs.len())
                * size_of::<f32>()
                + summary.laps.len() * size_of::<u32>()
        })
        .sum();
    laps + typical + summaries
}

type LapCurves = Arc<Option<crate::FfiSectionLapCurves>>;

/// Lap curves by key, least recent evicted first until what is held fits
/// [`LAP_CURVE_BUDGET`]. The entry just put is never evicted, so a screen
/// whose curves alone outweigh the budget is still served, held by itself.
struct LapCurveSlot {
    entries: LruCache<String, (LapCurves, usize)>,
    bytes: usize,
}

impl LapCurveSlot {
    fn new() -> Self {
        Self {
            entries: LruCache::unbounded(),
            bytes: 0,
        }
    }
}

/// A keyed slot [`cached_by_key`] can serve from.
trait KeyedSlot<V> {
    fn get(&mut self, key: &str) -> Option<&Arc<V>>;
    fn put(&mut self, key: String, value: Arc<V>);
    fn clear(&mut self);
}

impl<V> KeyedSlot<V> for LruCache<String, Arc<V>> {
    fn get(&mut self, key: &str) -> Option<&Arc<V>> {
        LruCache::get(self, key)
    }
    fn put(&mut self, key: String, value: Arc<V>) {
        LruCache::put(self, key, value);
    }
    fn clear(&mut self) {
        LruCache::clear(self);
    }
}

impl KeyedSlot<Option<crate::FfiSectionLapCurves>> for LapCurveSlot {
    fn get(&mut self, key: &str) -> Option<&LapCurves> {
        self.entries.get(key).map(|(value, _)| value)
    }
    fn put(&mut self, key: String, value: LapCurves) {
        let weight = lap_curve_bytes(&value);
        if let Some((_, old)) = self.entries.put(key, (value, weight)) {
            self.bytes -= old;
        }
        self.bytes += weight;
        while self.bytes > LAP_CURVE_BUDGET && self.entries.len() > 1 {
            let Some((_, (_, evicted))) = self.entries.pop_lru() else {
                break;
            };
            self.bytes -= evicted;
        }
    }
    fn clear(&mut self) {
        self.entries.clear();
        self.bytes = 0;
    }
}

#[derive(Default)]
struct Stamp {
    path: Option<String>,
    conn: Option<Connection>,
    seen: Option<i64>,
}

static READ_CACHE: LazyLock<ReadCache> = LazyLock::new(|| ReadCache {
    generation: AtomicU64::new(0),
    stamp: Mutex::new(Stamp::default()),
    sport_types: Mutex::new(None),
    route_bounds: Mutex::new(None),
    wellness_links: Mutex::new(None),
    signatures: Mutex::new(LruCache::new(
        NonZeroUsize::new(SIGNATURE_CAPACITY).expect("a cache with no room is a bug"),
    )),
    performances: Mutex::new(LruCache::new(
        NonZeroUsize::new(PERFORMANCE_CAPACITY).expect("a cache with no room is a bug"),
    )),
    lap_curves: Mutex::new(LapCurveSlot::new()),
    lap_series: Mutex::new(LruCache::new(
        NonZeroUsize::new(LAP_SERIES_CAPACITY).expect("a cache with no room is a bug"),
    )),
    named_overlay: Mutex::new(None),
    split_lineage: Mutex::new(None),
    map_sections: Mutex::new(None),
    retired_map: Mutex::new(None),
});

/// Point the cache at the database the pool has just been bound to, and drop
/// everything held for the last one.
pub(crate) fn bind(db_path: &str) {
    clear();
    let mut stamp = READ_CACHE.stamp.lock_recover();
    stamp.path = Some(db_path.to_string());
    stamp.conn = None;
    stamp.seen = None;
}

/// Drop every cached value. The stamp connection stays: it is the thing that
/// says whether the next fill is still current.
pub(crate) fn clear() {
    #[cfg(test)]
    hold_clear();
    READ_CACHE.generation.fetch_add(1, Ordering::AcqRel);
    *READ_CACHE.sport_types.lock_recover() = None;
    *READ_CACHE.route_bounds.lock_recover() = None;
    *READ_CACHE.wellness_links.lock_recover() = None;
    READ_CACHE.signatures.lock_recover().clear();
    READ_CACHE.performances.lock_recover().clear();
    READ_CACHE.lap_curves.lock_recover().clear();
    READ_CACHE.lap_series.lock_recover().clear();
    *READ_CACHE.named_overlay.lock_recover() = None;
    *READ_CACHE.split_lineage.lock_recover() = None;
    *READ_CACHE.map_sections.lock_recover() = None;
    *READ_CACHE.retired_map.lock_recover() = None;
}

/// A clear on one thread, held before it empties anything, so a test can read
/// from another thread inside that window.
#[cfg(test)]
type ClearHold = (
    std::thread::ThreadId,
    std::sync::mpsc::Sender<()>,
    std::sync::mpsc::Receiver<()>,
);

#[cfg(test)]
static CLEAR_HOLD: Mutex<Option<ClearHold>> = Mutex::new(None);

/// Hold this thread's next clear until the receiver it returns is answered.
/// Scoped to the calling thread, so a clear any other test runs passes.
#[cfg(test)]
fn pause_next_clear_on_this_thread() -> (std::sync::mpsc::Receiver<()>, std::sync::mpsc::Sender<()>)
{
    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (resume_tx, resume_rx) = std::sync::mpsc::channel();
    *CLEAR_HOLD.lock_recover() = Some((std::thread::current().id(), entered_tx, resume_rx));
    (entered_rx, resume_tx)
}

#[cfg(test)]
fn hold_clear() {
    let hold = {
        let mut slot = CLEAR_HOLD.lock_recover();
        if slot
            .as_ref()
            .is_some_and(|(thread, _, _)| *thread == std::thread::current().id())
        {
            slot.take()
        } else {
            None
        }
    };
    if let Some((_, entered, resume)) = hold {
        let _ = entered.send(());
        let _ = resume.recv();
    }
}

thread_local! {
    /// The cache generation a reader on this thread took before its snapshot
    /// began. `None` outside a pooled read.
    static PINNED_GENERATION: Cell<Option<u64>> = const { Cell::new(None) };
}

/// Restores the enclosing read's pinned generation when a pooled read ends.
pub(crate) struct PinnedReader(Option<u64>);

impl Drop for PinnedReader {
    fn drop(&mut self) {
        PINNED_GENERATION.with(|slot| slot.set(self.0));
    }
}

/// Check the stamp and record the cache generation before a pooled reader
/// begins its snapshot. The snapshot is at least as new as that check, so a
/// commit the reader's snapshot predates always moves the generation past the
/// one recorded here, and the reader then neither stores a fill nor is handed
/// a stamp. Without it the first check would run inside the snapshot, after
/// the commit, and file the pre-commit rows under the post-commit generation.
pub(crate) fn pin_reader() -> PinnedReader {
    {
        let mut stamp = READ_CACHE.stamp.lock_recover();
        if stamp.path.is_some() {
            database_moved_under(&mut stamp);
        }
    }
    let generation = READ_CACHE.generation.load(Ordering::Acquire);
    PinnedReader(PINNED_GENERATION.with(|slot| slot.replace(Some(generation))))
}

/// The generation a fill may be stored under, or `None` when the reader's
/// snapshot can no longer be vouched for.
fn cache_generation() -> Option<u64> {
    if !super::read_pool::reader_current() {
        return None;
    }
    let current = READ_CACHE.generation.load(Ordering::Acquire);
    match PINNED_GENERATION.with(Cell::get) {
        Some(pinned) => (pinned == current).then_some(pinned),
        None => Some(current),
    }
}

fn generation_current(generation: u64) -> bool {
    super::read_pool::reader_current()
        && READ_CACHE.generation.load(Ordering::Acquire) == generation
}

/// Give memory back when the OS asks for it: the stamp connection's page
/// cache always, and every cached value at the hard level, where a recompute on
/// the next read is worth the memory.
pub(crate) fn release_memory(hard: bool) {
    if let Some(conn) = READ_CACHE.stamp.lock_recover().conn.as_ref() {
        super::release_connection_memory(conn, "ReadCache");
    }
    if hard {
        clear();
    }
}

/// Forget the database and everything held for it when the engine closes.
pub(crate) fn close() {
    clear();
    *READ_CACHE.stamp.lock_recover() = Stamp::default();
}

/// The database state a read on `conn` is answered in, as a number that moves
/// whenever anything commits and never repeats while the process lives.
///
/// A caller that read a layer under one stamp and is handed the same stamp
/// again holds that layer still: no commit has landed in between, and a bind
/// to another database moves it too. `None` when the cache cannot vouch for
/// `conn`, so no read on it can be skipped.
///
/// Take it before the rows it stamps. A commit after it then moves the next
/// stamp, so the rows are never older than the stamp they are held under.
pub fn stamp(conn: &Connection) -> Option<u64> {
    if !serves(conn) {
        return None;
    }
    cache_generation()
}

/// The map's section overlay, cached until the database moves.
pub fn map_sections(
    conn: &Connection,
    fill: impl FnOnce() -> Vec<crate::FfiMapSection>,
) -> Arc<Vec<crate::FfiMapSection>> {
    cached(conn, &READ_CACHE.map_sections, || Arc::new(fill()))
}

/// The old-versus-new sections map, cached until the database moves.
pub fn retired_map(
    conn: &Connection,
    fill: impl FnOnce() -> crate::FfiRetiredMapData,
) -> Arc<crate::FfiRetiredMapData> {
    cached(conn, &READ_CACHE.retired_map, || Arc::new(fill()))
}

/// The sports the map filter offers, cached until the database moves.
pub fn sport_types(conn: &Connection, fill: impl FnOnce() -> Vec<String>) -> Vec<String> {
    cached(conn, &READ_CACHE.sport_types, fill)
}

/// The route filters' ranges for a minimum activity count, cached until the
/// database moves. A read for another minimum than the held one is answered
/// from the database and held nowhere.
pub(super) fn route_bounds(
    conn: &Connection,
    minimum: u32,
    fill: impl Fn() -> super::routes_screen::RouteBounds,
) -> super::routes_screen::RouteBounds {
    let (held, bounds) = cached(conn, &READ_CACHE.route_bounds, || (minimum, fill()));
    if held == minimum { bounds } else { fill() }
}

/// The wellness link mark of every section that has one, cached until the
/// database moves, so a new traversal or wellness day refreshes it.
pub fn wellness_links(
    conn: &Connection,
    fill: impl FnOnce() -> std::collections::HashMap<String, &'static str>,
) -> Arc<std::collections::HashMap<String, &'static str>> {
    cached(conn, &READ_CACHE.wellness_links, || Arc::new(fill()))
}

/// One section's performances under one sport filter, cached until the
/// database moves.
///
/// An empty result is cached like any other: a section with no traversals is a
/// real answer, and the next detect that gives it one moves the stamp.
pub fn performances(
    conn: &Connection,
    key: &str,
    fill: impl FnOnce() -> crate::SectionPerformanceResult,
) -> Arc<crate::SectionPerformanceResult> {
    cached_by_key(conn, &READ_CACHE.performances, key, fill)
}

/// One section's lap delta curves under one sport filter, cached until the
/// database moves. `None` is an answer like any other: a section with no lap
/// to compare stays so until a write moves the stamp.
pub fn lap_curves(
    conn: &Connection,
    key: &str,
    fill: impl FnOnce() -> Option<crate::FfiSectionLapCurves>,
) -> Arc<Option<crate::FfiSectionLapCurves>> {
    cached_by_key(conn, &READ_CACHE.lap_curves, key, fill)
}

/// The streams of chosen laps on one section's or route's grid, cached until
/// the database moves. A refusal is an answer like any other.
pub fn lap_series(
    conn: &Connection,
    key: &str,
    fill: impl FnOnce() -> Result<crate::FfiLapSeriesRead, String>,
) -> Arc<Result<crate::FfiLapSeriesRead, String>> {
    cached_by_key(conn, &READ_CACHE.lap_series, key, fill)
}

/// One route's or section's lap delta curves if they are held for the
/// database as it stands, without computing them. `None` when they are not
/// held, or when the cache cannot vouch for `conn`.
pub fn held_lap_curves(
    conn: &Connection,
    key: &str,
) -> Option<Arc<Option<crate::FfiSectionLapCurves>>> {
    if !serves(conn) {
        return None;
    }
    let generation = cache_generation()?;
    let mut cache = READ_CACHE.lap_curves.lock_recover();
    if !generation_current(generation) {
        return None;
    }
    cache.get(key).map(Arc::clone)
}

/// The bytes of curve data the lap-curve slot holds.
#[cfg(test)]
fn held_bytes() -> usize {
    READ_CACHE.lap_curves.lock_recover().bytes
}

/// Serve one keyed entry, filling it on a miss, under the same rules as
/// [`cached`].
fn cached_by_key<V>(
    conn: &Connection,
    slot: &Mutex<impl KeyedSlot<V>>,
    key: &str,
    fill: impl FnOnce() -> V,
) -> Arc<V> {
    if !serves(conn) {
        return Arc::new(fill());
    }
    let Some(generation) = cache_generation() else {
        return Arc::new(fill());
    };
    {
        let mut cache = slot.lock_recover();
        if generation_current(generation)
            && let Some(hit) = cache.get(key)
        {
            return Arc::clone(hit);
        }
    }
    let value = Arc::new(fill());
    let mut cache = slot.lock_recover();
    if generation_current(generation) {
        cache.put(key.to_string(), Arc::clone(&value));
    }
    value
}

/// The resolved corridor overlay, cached until the database moves.
///
/// An empty overlay is cached like any other answer: a library with no named
/// intents is the common one, and the fill short-circuits it with a single
/// `EXISTS` probe rather than resolving a catalogue nobody has named.
pub fn named_overlay(
    conn: &Connection,
    fill: impl FnOnce() -> crate::persistence::sections::named::NamedOverlay,
) -> Arc<crate::persistence::sections::named::NamedOverlay> {
    if !serves(conn) {
        return Arc::new(fill());
    }
    let Some(generation) = cache_generation() else {
        return Arc::new(fill());
    };
    {
        let cache = READ_CACHE.named_overlay.lock_recover();
        if generation_current(generation)
            && let Some(hit) = cache.as_ref()
        {
            return Arc::clone(hit);
        }
    }
    let value = Arc::new(fill());
    let mut cache = READ_CACHE.named_overlay.lock_recover();
    if generation_current(generation) {
        *cache = Some(Arc::clone(&value));
    }
    value
}

/// Each live split child's parent and part, cached until the database moves.
pub fn split_lineage(
    conn: &Connection,
    fill: impl FnOnce() -> crate::persistence::sections::numbers::SplitLineage,
) -> Arc<crate::persistence::sections::numbers::SplitLineage> {
    if !serves(conn) {
        return Arc::new(fill());
    }
    let Some(generation) = cache_generation() else {
        return Arc::new(fill());
    };
    {
        let cache = READ_CACHE.split_lineage.lock_recover();
        if generation_current(generation)
            && let Some(hit) = cache.as_ref()
        {
            return Arc::clone(hit);
        }
    }
    let value = Arc::new(fill());
    let mut cache = READ_CACHE.split_lineage.lock_recover();
    if generation_current(generation) {
        *cache = Some(Arc::clone(&value));
    }
    value
}

/// One activity's signature, cached until the database moves.
///
/// `None` is not cached: an activity with no signature yet gets one when
/// detection catches up, and that write moves the stamp anyway, so the only
/// thing caching the absence would buy is a stale empty card.
pub fn signature(
    conn: &Connection,
    activity_id: &str,
    fill: impl FnOnce() -> Option<RouteSignature>,
) -> Option<Arc<RouteSignature>> {
    if !serves(conn) {
        return fill().map(Arc::new);
    }
    let Some(generation) = cache_generation() else {
        return fill().map(Arc::new);
    };
    {
        let mut cache = READ_CACHE.signatures.lock_recover();
        if generation_current(generation)
            && let Some(hit) = cache.get(activity_id)
        {
            return Some(Arc::clone(hit));
        }
    }
    let value = Arc::new(fill()?);
    let mut cache = READ_CACHE.signatures.lock_recover();
    if generation_current(generation) {
        cache.put(activity_id.to_string(), Arc::clone(&value));
    }
    Some(value)
}

/// Serve one slot, filling it on a miss.
///
/// The value is cloned out rather than lent, so the guard is dropped before
/// the caller touches it and a slow caller never holds the cache shut. The
/// fill runs outside the guard for the same reason: it queries SQLite, and
/// holding the slot across that would serialise every reader behind the first
/// miss.
fn cached<T: Clone>(conn: &Connection, slot: &Mutex<Option<T>>, fill: impl FnOnce() -> T) -> T {
    if !serves(conn) {
        return fill();
    }
    let Some(generation) = cache_generation() else {
        return fill();
    };
    {
        let cache = slot.lock_recover();
        if generation_current(generation)
            && let Some(value) = cache.clone()
        {
            return value;
        }
    }
    let value = fill();
    let mut cache = slot.lock_recover();
    if generation_current(generation) {
        *cache = Some(value.clone());
    }
    value
}

/// Whether this cache may answer a read on `conn`, after dropping what it
/// holds if the bound database has moved.
///
/// Only a connection to the bound database is served. Everything here was
/// filled from that database's rows and is keyed by ids alone, so a read on
/// any other database, an engine opened apart from the pool or one held in
/// memory, would be answered with another library's rows. Such a read goes
/// to its own database. The paths compared are the ones SQLite resolved for
/// each connection, which an in-memory database leaves empty.
fn serves(conn: &Connection) -> bool {
    if !super::read_pool::reader_current() {
        return false;
    }
    let mut stamp = READ_CACHE.stamp.lock_recover();
    let on_bound = stamp_connection(&mut stamp)
        .and_then(Connection::path)
        .is_some_and(|bound| !bound.is_empty() && conn.path() == Some(bound));
    if on_bound {
        database_moved_under(&mut stamp);
    }
    on_bound
}

/// The connection the stamp is read on, opened on first use after a bind.
fn stamp_connection(stamp: &mut Stamp) -> Option<&Connection> {
    if stamp.conn.is_none() {
        let path = stamp.path.clone()?;
        match Connection::open_with_flags(
            &path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        ) {
            Ok(conn) => stamp.conn = Some(conn),
            Err(e) => {
                log::warn!("veloqrs: [ReadCache] stamp connection to '{path}': {e:?}");
                return None;
            }
        }
    }
    stamp.conn.as_ref()
}

#[cfg(test)]
fn database_moved() -> bool {
    database_moved_under(&mut READ_CACHE.stamp.lock_recover())
}

/// Clear cached values before publishing a new database stamp.
///
/// A stamp that cannot be read is reported as moved: the honest answer to "is
/// this still current" with no way to ask is no, and the cost of that is one
/// query nobody saved.
fn database_moved_under(stamp: &mut Stamp) -> bool {
    let current: Option<i64> = stamp_connection(stamp).and_then(|conn| {
        conn.query_row("PRAGMA data_version", [], |row| row.get(0))
            .ok()
    });
    let Some(current) = current else {
        clear();
        return true;
    };

    let moved = stamp.seen != Some(current);
    if moved {
        clear();
    }
    stamp.seen = Some(current);
    moved
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::read_pool;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tempfile::TempDir;

    /// Scenario: the map tab is read twice with nothing written in between,
    /// then read again after a sync commits.
    ///
    /// Expected behaviour: the second read is served from the cache without
    /// asking SQLite, and the commit drops it, so the third read sees what was
    /// written rather than what was remembered.
    #[test]
    fn a_cached_read_is_filled_once_and_dropped_by_a_commit() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().expect("tempdir");
        let path = dir.path().join("read_cache.db");
        let path = path.to_str().expect("utf-8").to_string();
        let writer = Connection::open(&path).expect("write connection");
        writer
            .pragma_update_and_check(None, "journal_mode", "WAL", |_| Ok(()))
            .expect("wal");
        writer
            .execute("CREATE TABLE sports (name TEXT)", [])
            .expect("create");
        writer
            .execute("INSERT INTO sports (name) VALUES ('Ride')", [])
            .expect("seed");
        bind(&path);

        let fills = AtomicUsize::new(0);
        let read = || {
            sport_types(&writer, || {
                fills.fetch_add(1, Ordering::SeqCst);
                let mut stmt = writer
                    .prepare("SELECT name FROM sports ORDER BY name")
                    .expect("prepare");
                let rows = stmt.query_map([], |row| row.get(0)).expect("query");
                rows.flatten().collect()
            })
        };

        assert_eq!(read(), vec!["Ride".to_string()]);
        assert_eq!(fills.load(Ordering::SeqCst), 1);

        assert_eq!(read(), vec!["Ride".to_string()]);
        assert_eq!(
            fills.load(Ordering::SeqCst),
            1,
            "nothing committed, so the second read must not ask SQLite again"
        );

        writer
            .execute("INSERT INTO sports (name) VALUES ('Run')", [])
            .expect("write");

        assert_eq!(read(), vec!["Ride".to_string(), "Run".to_string()]);
        assert_eq!(
            fills.load(Ordering::SeqCst),
            2,
            "a commit must drop what was cached before it"
        );

        close();
    }

    /// A bind points the cache at a different database, so nothing the last
    /// one filled may be served for it.
    #[test]
    fn a_bind_drops_what_the_last_database_filled() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().expect("tempdir");
        let first = dir.path().join("first.db");
        let first = first.to_str().expect("utf-8").to_string();
        let first_conn = Connection::open(&first).expect("first");
        bind(&first);
        assert_eq!(
            sport_types(&first_conn, || vec!["Ride".to_string()]),
            vec!["Ride"]
        );

        let second = dir.path().join("second.db");
        let second = second.to_str().expect("utf-8").to_string();
        let second_conn = Connection::open(&second).expect("second");
        bind(&second);

        assert_eq!(
            sport_types(&second_conn, Vec::new),
            Vec::<String>::new(),
            "the new database has to be asked, not the old one's answer served"
        );

        close();
    }

    #[test]
    fn an_old_reader_cannot_repopulate_the_cache_after_rebind() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let old_path = dir.path().join("old.db");
        let new_path = dir.path().join("new.db");
        let old = Connection::open(&old_path).unwrap();
        let new = Connection::open(&new_path).unwrap();
        for (conn, name) in [(&old, "old"), (&new, "new")] {
            conn.execute("CREATE TABLE sports (name TEXT)", []).unwrap();
            conn.execute("INSERT INTO sports VALUES (?1)", [name])
                .unwrap();
        }
        let old_path = old_path.to_str().unwrap().to_string();
        let new_path = new_path.to_str().unwrap().to_string();
        read_pool::bind(&old_path);

        let (entered, held) = std::sync::mpsc::channel();
        let (release, resume) = std::sync::mpsc::channel();
        let reader = std::thread::spawn(move || {
            read_pool::with_read_conn(|conn| {
                sport_types(conn, || {
                    let name: String = conn
                        .query_row("SELECT name FROM sports", [], |row| row.get(0))
                        .unwrap();
                    entered.send(()).unwrap();
                    resume.recv().unwrap();
                    vec![name]
                })
            })
            .unwrap()
        });
        held.recv().unwrap();
        read_pool::close();
        read_pool::bind(&new_path);
        let read_new = || {
            read_pool::with_read_conn(|conn| {
                sport_types(conn, || {
                    vec![
                        conn.query_row("SELECT name FROM sports", [], |row| row.get(0))
                            .unwrap(),
                    ]
                })
            })
            .unwrap()
        };
        assert_eq!(read_new(), vec!["new"]);
        release.send(()).unwrap();
        assert_eq!(reader.join().unwrap(), vec!["old"]);
        assert_eq!(read_new(), vec!["new"], "old fill entered the new cache");
        read_pool::close();
    }

    #[test]
    fn a_fill_started_before_a_commit_cannot_replace_the_new_value() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("read_cache.db");
        let writer = Connection::open(&path).unwrap();
        writer
            .execute_batch("PRAGMA journal_mode = WAL; CREATE TABLE sports (name TEXT); INSERT INTO sports VALUES ('Ride')")
            .unwrap();
        let path = path.to_str().unwrap().to_string();
        read_pool::bind(&path);

        let (entered, held) = std::sync::mpsc::channel();
        let (release, resume) = std::sync::mpsc::channel();
        let old = std::thread::spawn(move || {
            read_pool::with_read_conn(|conn| {
                sport_types(conn, || {
                    let name = conn
                        .query_row("SELECT name FROM sports", [], |row| row.get(0))
                        .unwrap();
                    entered.send(()).unwrap();
                    resume.recv().unwrap();
                    vec![name]
                })
            })
            .unwrap()
        });
        held.recv().unwrap();
        writer
            .execute("INSERT INTO sports VALUES ('Run')", [])
            .unwrap();
        let read = || {
            read_pool::with_read_conn(|conn| {
                sport_types(conn, || {
                    conn.prepare("SELECT name FROM sports ORDER BY name")
                        .unwrap()
                        .query_map([], |row| row.get(0))
                        .unwrap()
                        .map(Result::unwrap)
                        .collect()
                })
            })
            .unwrap()
        };
        assert_eq!(read(), vec!["Ride", "Run"]);
        release.send(()).unwrap();
        assert_eq!(old.join().unwrap(), vec!["Ride"]);
        assert_eq!(read(), vec!["Ride", "Run"]);
        read_pool::close();
    }

    #[test]
    fn a_new_stamp_is_never_visible_with_a_precommit_cached_value() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("read_cache.db");
        let writer = Connection::open(&path).unwrap();
        writer
            .execute_batch("CREATE TABLE sports (name TEXT); INSERT INTO sports VALUES ('Ride')")
            .unwrap();
        let path = path.to_str().unwrap().to_string();
        read_pool::bind(&path);
        let read = || {
            read_pool::with_read_conn(|conn| {
                sport_types(conn, || {
                    conn.prepare("SELECT name FROM sports ORDER BY name")
                        .unwrap()
                        .query_map([], |row| row.get(0))
                        .unwrap()
                        .map(Result::unwrap)
                        .collect()
                })
            })
            .unwrap()
        };
        assert_eq!(read(), vec!["Ride"]);
        writer
            .execute("INSERT INTO sports VALUES ('Run')", [])
            .unwrap();

        assert!(database_moved());

        assert_eq!(read(), vec!["Ride", "Run"]);
        read_pool::close();
    }

    /// Scenario: a reader pins its snapshot with a first statement, a commit
    /// lands on another connection, and the reader then asks for the cached
    /// sports and for the stamp.
    ///
    /// Expected behaviour: the pinned reader's fill is not stored, so a fresh
    /// reader sees the new sport, and the pinned reader is handed no stamp
    /// that a fresh reader could share.
    #[test]
    fn a_fill_made_in_a_snapshot_older_than_a_commit_is_not_stored_or_stamped() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("read_cache.db");
        let writer = Connection::open(&path).unwrap();
        writer
            .pragma_update_and_check(None, "journal_mode", "WAL", |_| Ok(()))
            .unwrap();
        writer
            .execute_batch("CREATE TABLE sports (name TEXT); INSERT INTO sports VALUES ('Ride')")
            .unwrap();
        let path = path.to_str().unwrap().to_string();
        read_pool::bind(&path);
        let names = |conn: &Connection| -> Vec<String> {
            sport_types(conn, || {
                conn.prepare("SELECT name FROM sports ORDER BY name")
                    .unwrap()
                    .query_map([], |row| row.get(0))
                    .unwrap()
                    .map(Result::unwrap)
                    .collect()
            })
        };

        let pinned = read_pool::with_read_conn(|conn| {
            conn.query_row("SELECT COUNT(*) FROM sports", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap();
            writer
                .execute("INSERT INTO sports VALUES ('Run')", [])
                .unwrap();
            let stamped = stamp(conn);
            (names(conn), stamped)
        })
        .unwrap();
        assert_eq!(pinned.0, vec!["Ride"], "the snapshot predates the commit");

        let fresh = read_pool::with_read_conn(|conn| (names(conn), stamp(conn))).unwrap();
        assert_eq!(fresh.0, vec!["Ride", "Run"], "the stale fill was stored");
        assert!(fresh.1.is_some());
        assert_ne!(pinned.1, fresh.1, "a stale reader holds a fresh stamp");
        read_pool::close();
    }

    /// Scenario: a commit lands, and one thread's read notices the move and
    /// starts dropping the cache while another thread reads.
    ///
    /// Expected behaviour: the second reader never sees the new stamp beside
    /// the value cached before the commit. The clear runs before the stamp is
    /// published, both under the stamp lock, so the second reader either
    /// waits for the clear or sees the move itself.
    #[test]
    fn a_reader_racing_the_clear_never_gets_the_precommit_value() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("read_cache.db");
        let writer = Connection::open(&path).unwrap();
        writer
            .execute_batch("CREATE TABLE sports (name TEXT); INSERT INTO sports VALUES ('Ride')")
            .unwrap();
        let path = path.to_str().unwrap().to_string();
        read_pool::bind(&path);
        fn read() -> Vec<String> {
            read_pool::with_read_conn(|conn| {
                sport_types(conn, || {
                    conn.prepare("SELECT name FROM sports ORDER BY name")
                        .unwrap()
                        .query_map([], |row| row.get(0))
                        .unwrap()
                        .map(Result::unwrap)
                        .collect()
                })
            })
            .unwrap()
        }
        assert_eq!(read(), vec!["Ride"]);
        writer
            .execute("INSERT INTO sports VALUES ('Run')", [])
            .unwrap();

        let (armed_tx, armed_rx) = std::sync::mpsc::channel();
        let noticing = std::thread::spawn(move || {
            armed_tx.send(pause_next_clear_on_this_thread()).unwrap();
            read()
        });
        let (entered, resume) = armed_rx.recv().unwrap();
        entered
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("the noticing read reached its clear");

        let (racing_tx, racing_rx) = std::sync::mpsc::channel();
        let racing = std::thread::spawn(move || racing_tx.send(read()).unwrap());
        // A reader that is correctly held waits on the stamp lock until the
        // clear finishes, so this times out. One that is not answers at once.
        let early = racing_rx
            .recv_timeout(std::time::Duration::from_millis(500))
            .ok();
        resume.send(()).unwrap();
        let racing_read = early.unwrap_or_else(|| racing_rx.recv().unwrap());
        racing.join().unwrap();

        assert_eq!(
            racing_read,
            vec!["Ride", "Run"],
            "a read during the clear served the value cached before the commit"
        );
        assert_eq!(noticing.join().unwrap(), vec!["Ride", "Run"]);
        read_pool::close();
    }

    #[test]
    fn test_sport_types_rejects_old_reader_starting_after_rebind() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let old_path = dir.path().join("old.db");
        let new_path = dir.path().join("new.db");
        for (path, name) in [(&old_path, "old"), (&new_path, "new")] {
            let writer = Connection::open(path).unwrap();
            writer
                .execute("CREATE TABLE sports (name TEXT)", [])
                .unwrap();
            writer
                .execute("INSERT INTO sports VALUES (?1)", [name])
                .unwrap();
        }
        read_pool::bind(old_path.to_str().unwrap());

        let (entered, held) = std::sync::mpsc::channel();
        let (release, resume) = std::sync::mpsc::channel();
        let reader = std::thread::spawn(move || {
            read_pool::with_read_conn(|conn| {
                entered.send(()).unwrap();
                resume.recv().unwrap();
                sport_types(conn, || {
                    vec![
                        conn.query_row("SELECT name FROM sports", [], |row| row.get(0))
                            .unwrap(),
                    ]
                })
            })
            .unwrap()
        });
        held.recv().unwrap();
        read_pool::close();
        read_pool::bind(new_path.to_str().unwrap());
        release.send(()).unwrap();
        assert_eq!(reader.join().unwrap(), vec!["old"]);

        let current = read_pool::with_read_conn(|conn| {
            sport_types(conn, || {
                vec![
                    conn.query_row("SELECT name FROM sports", [], |row| row.get(0))
                        .unwrap(),
                ]
            })
        });
        assert_eq!(current.unwrap(), vec!["new"], "old reader filled new cache");
        read_pool::close();
    }

    fn long_route_curves(laps: usize, points: usize) -> crate::FfiSectionLapCurves {
        crate::FfiSectionLapCurves {
            grid_step_m: 10.0,
            split_step_m: 1000.0,
            section_length_m: points as f64 * 10.0,
            forward: Some(crate::FfiDirectionDeltas {
                reference_activity_id: "lap-0".to_string(),
                reference_source: crate::FfiReferenceSource::Record,
                laps: (0..laps)
                    .map(|i| crate::FfiLapDelta {
                        activity_id: format!("lap-{i}"),
                        start_index: 0,
                        activity_date: i as f64,
                        delta_secs: vec![0.0; points].into(),
                        split_delta_secs: vec![0.0; points / 100].into(),
                        split_secs: vec![0.0; points / 100].into(),
                        end_delta_secs: Some(0.0),
                    })
                    .collect(),
                missing: Vec::new(),
                peak_delta_secs: 0.0,
                split_summary: None,
                typical_delta_secs: None,
                previous_record: None,
                default_reference: crate::FfiReferenceSource::Record,
            }),
            reverse: None,
        }
    }

    /// Scenario: a long route's curves carry each direction's split summary,
    /// typical lap and previous record.
    ///
    /// Expected behaviour: the byte budget weighs the summary's three float
    /// arrays and its lap counts, and the typical lap, beside the laps' curves
    /// and split times.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_lap_curve_weight_counts_the_split_summary() {
        let mut curves = long_route_curves(10, 4_000);
        let bare = lap_curve_bytes(&Some(curves.clone()));
        assert_eq!(bare, 10 * (4_000 + 40 + 40) * 4);
        curves.forward.as_mut().unwrap().split_summary = Some(crate::FfiSplitSummary {
            median_secs: vec![0.0; 40].into(),
            lower_quartile_secs: vec![0.0; 40].into(),
            upper_quartile_secs: vec![0.0; 40].into(),
            laps: vec![10; 40],
        });
        let summarised = lap_curve_bytes(&Some(curves.clone()));
        assert_eq!(summarised, bare + 40 * 4 * 4);
        let forward = curves.forward.as_mut().unwrap();
        forward.typical_delta_secs = Some(vec![0.0; 4_000].into());
        forward.previous_record = Some(forward.laps[1].clone());
        assert_eq!(
            lap_curve_bytes(&Some(curves)),
            summarised + 4_000 * 4,
            "the typical lap counts and the previous record shares its lap's arrays"
        );
    }

    /// Scenario: one session opens 33 long, often-ridden routes in turn, each
    /// carrying about 0.8 MB of lap curves, with nothing written between.
    ///
    /// Expected behaviour: the slot holds no more curve data than its budget,
    /// and the route opened last is still served without recomputing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn lap_curves_are_held_within_a_byte_budget() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("read_cache.db");
        Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE t (x INTEGER)")
            .unwrap();
        read_pool::bind(path.to_str().unwrap());

        let one = lap_curve_bytes(&Some(long_route_curves(50, 4_000)));
        assert!(one > 780_000, "each entry is about 0.8 MB, got {one}");
        for i in 0..33 {
            read_pool::with_read_conn(|conn| {
                lap_curves(conn, &format!("route:trail-{i}"), || {
                    Some(long_route_curves(50, 4_000))
                })
            })
            .unwrap();
            assert!(
                held_bytes() <= LAP_CURVE_BUDGET,
                "after {} routes the slot holds {} bytes",
                i + 1,
                held_bytes()
            );
        }
        let newest =
            read_pool::with_read_conn(|conn| held_lap_curves(conn, "route:trail-32")).unwrap();
        assert!(newest.is_some(), "the route just opened must stay held");
        let oldest =
            read_pool::with_read_conn(|conn| held_lap_curves(conn, "route:trail-0")).unwrap();
        assert!(oldest.is_none(), "the first route must have been evicted");
        read_pool::close();
    }

    /// Scenario: a single route's curves outweigh the whole budget.
    ///
    /// Expected behaviour: they are still held, alone, so the screen that
    /// asked keeps being served; anything held before them is evicted.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_entry_over_the_budget_is_held_alone() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("read_cache.db");
        Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE t (x INTEGER)")
            .unwrap();
        read_pool::bind(path.to_str().unwrap());

        let read = |key: &str, laps: usize| {
            read_pool::with_read_conn(|conn| {
                lap_curves(conn, key, || Some(long_route_curves(laps, 4_000)))
            })
            .unwrap()
        };
        read("route:short", 2);
        read("route:none", 0);
        read("route:huge", 400);
        let held = |key: &str| {
            read_pool::with_read_conn(|conn| held_lap_curves(conn, key))
                .unwrap()
                .is_some()
        };
        assert!(held("route:huge"));
        assert!(!held("route:short"));
        assert!(!held("route:none"));
        read("route:short", 2);
        assert!(held("route:short"));
        assert!(
            !held("route:huge"),
            "the oversize entry gives way to the next"
        );
        read_pool::close();
    }
}
