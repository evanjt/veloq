//! How often a follower holding a few chosen section lines starts, finishes
//! and times them as the engine does, replayed one fix a second.
//!
//! Each corpus is folded cold. Every pass is timed by the engine's own
//! `time_pass`, which is the figure the follower is judged against. An
//! activity is then replayed at 1 Hz against 8, 16, 24, 40 and all of the
//! lines it passes over that an earlier activity had passed in the same
//! direction, most recent first, beside the same number of lines it only goes
//! near. A line is what a small device would hold: at
//! most `LINE_POINTS` points, with the best other pass's elapsed time at each.
//!
//! Nothing here prints a coordinate, an activity id, a section name or a
//! corpus directory name.
//!
//! Copied into the engine crate by `run.sh` beside it.

use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use tracematch::sections::FrequentSection;
use tracematch::{
    DetectInput, GpsPoint, SectionConfig, SectionEvidenceCache, SectionUpdatePolicy, detect_fold,
};

use super::pass_timing_measure::geolife;
use crate::persistence::sections::lap_timing::{PassSpan, SectionTiming, is_estimated, time_pass};

const METRES_PER_DEGREE: f64 = 111_319.490_793;

/// The most points a line carries on the device.
const LINE_POINTS: usize = 64;

/// The ground a sent gate heading is read over, the engine's own arm.
const GATE_ARM_M: f64 = 5.0;

// ---------------------------------------------------------------------------
// Corpora
// ---------------------------------------------------------------------------

struct Corpus {
    label: String,
    tracks: Vec<(String, Vec<GpsPoint>)>,
    sports: HashMap<String, String>,
    starts: HashMap<String, i64>,
    seconds: HashMap<String, Vec<f64>>,
}

fn corpus_root() -> PathBuf {
    match std::env::var("TRACEMATCH_CORPUS") {
        Ok(p) if !p.trim().is_empty() => PathBuf::from(p),
        _ => PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tracematch")
            .canonicalize()
            .unwrap_or_else(|_| PathBuf::from(".")),
    }
}

fn gpx_paths(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|x| x == "gpx"))
                .collect()
        })
        .unwrap_or_default();
    out.sort();
    out
}

fn epoch_of(date: &str) -> Option<i64> {
    let (y, rest) = date.split_once('-')?;
    let (m, rest) = rest.split_once('-')?;
    let d = rest.get(0..2)?;
    let (y, m, d): (i64, i64, i64) = (y.parse().ok()?, m.parse().ok()?, d.parse().ok()?);
    let a = (14 - m) / 12;
    let y2 = y + 4800 - a;
    let m2 = m + 12 * a - 3;
    let jdn = d + (153 * m2 + 2) / 5 + 365 * y2 + y2 / 4 - y2 / 100 + y2 / 400 - 32045;
    Some((jdn - 2_440_588) * 86_400)
}

fn instant_of(stamp: &str) -> Option<f64> {
    let day = epoch_of(stamp)?;
    let field = |at: usize| -> Option<i64> { stamp.get(at..at + 2)?.parse().ok() };
    let (h, m, s) = (field(11)?, field(14)?, field(17)?);
    Some((day + h * 3600 + m * 60 + s) as f64)
}

fn load_gpx(path: &Path) -> (Vec<GpsPoint>, Vec<f64>) {
    let Ok(content) = std::fs::read_to_string(path) else {
        return (Vec::new(), Vec::new());
    };
    let mut points = Vec::new();
    let mut times: Vec<Option<f64>> = Vec::new();
    let mut from = 0usize;
    while let Some(hit) = content[from..].find("<trkpt") {
        let start = from + hit;
        let next = content[start + 6..]
            .find("<trkpt")
            .map(|o| start + 6 + o)
            .unwrap_or(content.len());
        let block = &content[start..next];
        from = start + 6;
        let attr = |key: &str| -> Option<f64> {
            let at = block.find(key)? + key.len();
            let close = block[at..].find('"')?;
            block[at..at + close].parse().ok()
        };
        let tag = |key: &str, close: &str| -> Option<&str> {
            let at = block.find(key)? + key.len();
            let end = block[at..].find(close)?;
            Some(&block[at..at + end])
        };
        let (Some(lat), Some(lon)) = (attr("lat=\""), attr("lon=\"")) else {
            continue;
        };
        points.push(GpsPoint::new(lat, lon));
        times.push(tag("<time>", "</time>").and_then(instant_of));
    }
    let seconds = match times.first().copied().flatten() {
        Some(first) if times.iter().all(Option::is_some) => {
            times.into_iter().flatten().map(|t| t - first).collect()
        }
        _ => Vec::new(),
    };
    (points, seconds)
}

/// The private library, each activity under the sport its metadata gives.
fn load_private(name: &str) -> Option<Corpus> {
    let dir = corpus_root().join(name);
    if !dir.is_dir() {
        return None;
    }
    let meta: serde_json::Value = std::fs::read_to_string(dir.join("_meta.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(serde_json::Value::Null);
    let mut c = Corpus {
        label: "library".to_string(),
        tracks: Vec::new(),
        sports: HashMap::new(),
        starts: HashMap::new(),
        seconds: HashMap::new(),
    };
    for path in gpx_paths(&dir) {
        let id = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .split('_')
            .next()
            .unwrap_or_default()
            .to_string();
        let (pts, secs) = load_gpx(&path);
        if pts.len() < 2 {
            continue;
        }
        if secs.len() == pts.len() {
            c.seconds.insert(id.clone(), secs);
        }
        let m = &meta[&id];
        c.sports.insert(
            id.clone(),
            m["type"].as_str().unwrap_or("Unknown").to_string(),
        );
        if let Some(e) = m["date"].as_str().and_then(epoch_of) {
            c.starts.insert(id.clone(), e);
        }
        c.tracks.push((id, pts));
    }
    Some(c)
}

/// The busiest `people` GeoLife loggers, each as one library.
fn load_public(people: usize) -> Vec<Corpus> {
    let root = std::env::var("LAB_GEOLIFE_DIR")
        .ok()
        .filter(|p| !p.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| corpus_root().join("geolife/Geolife Trajectories 1.3/Data"));
    if !root.is_dir() {
        return Vec::new();
    }
    let (trajectories, _) = geolife::load_geolife(&root, 200, 400);
    let user_of = |id: &str| {
        id.split_once('_')
            .map(|(u, _)| u.to_string())
            .unwrap_or_default()
    };
    let mut by_user: BTreeMap<String, Vec<geolife::GeoTrajectory>> = BTreeMap::new();
    for t in trajectories {
        by_user.entry(user_of(&t.id)).or_default().push(t);
    }
    let mut users: Vec<(String, Vec<geolife::GeoTrajectory>)> = by_user.into_iter().collect();
    users.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.0.cmp(&b.0)));
    users
        .into_iter()
        .take(people)
        .enumerate()
        .map(|(n, (_, mut mine))| {
            mine.sort_by(|a, b| a.date.cmp(&b.date).then(a.id.cmp(&b.id)));
            let mut c = Corpus {
                label: format!("public {}", n + 1),
                tracks: Vec::new(),
                sports: HashMap::new(),
                starts: HashMap::new(),
                seconds: HashMap::new(),
            };
            for t in mine {
                c.sports.insert(t.id.clone(), t.sport.clone());
                if let Some(e) = epoch_of(&t.date) {
                    c.starts.insert(t.id.clone(), e);
                }
                if t.seconds.len() == t.points.len() {
                    c.seconds.insert(
                        t.id.clone(),
                        t.seconds.iter().map(|s| f64::from(*s)).collect(),
                    );
                }
                c.tracks.push((t.id, t.points));
            }
            c
        })
        .collect()
}

fn fold(c: &Corpus) -> Vec<FrequentSection> {
    let cache = std::env::var("LIVE_FOLLOW_CACHE")
        .ok()
        .map(|d| PathBuf::from(d).join(format!("{}.json", c.label.replace(' ', "_"))));
    if let Some(path) = &cache
        && let Ok(text) = std::fs::read_to_string(path)
        && let Ok(sections) = serde_json::from_str::<Vec<FrequentSection>>(&text)
    {
        return sections;
    }
    let ids: Vec<&str> = c.tracks.iter().map(|(id, _)| id.as_str()).collect();
    let whole: Vec<Vec<u32>> = c
        .tracks
        .iter()
        .map(|(id, _)| {
            c.seconds
                .get(id)
                .map_or_else(Vec::new, |s| s.iter().map(|x| x.round() as u32).collect())
        })
        .collect();
    let seconds: Vec<&[u32]> = whole.iter().map(Vec::as_slice).collect();
    let catalogue = detect_fold(
        &mut SectionEvidenceCache::new(),
        &[],
        &DetectInput::new(&c.tracks, &c.sports)
            .with_seconds(&seconds)
            .with_start_epochs(&c.starts),
        &ids,
        &SectionConfig::default(),
        &SectionUpdatePolicy::default(),
        None,
    )
    .expect("a fold with no observer is never stopped")
    .catalogue;
    if let Some(path) = &cache
        && let Ok(text) = serde_json::to_string(&catalogue)
    {
        let _ = std::fs::write(path, text);
    }
    catalogue
}

// ---------------------------------------------------------------------------
// Geometry on a local plane
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}

impl P {
    fn sub(self, o: P) -> P {
        P {
            x: self.x - o.x,
            y: self.y - o.y,
        }
    }
    fn dot(self, o: P) -> f64 {
        self.x * o.x + self.y * o.y
    }
    fn len(self) -> f64 {
        self.x.hypot(self.y)
    }
    fn unit(self) -> Option<P> {
        let l = self.len();
        (l > 0.0).then(|| P {
            x: self.x / l,
            y: self.y / l,
        })
    }
}

#[derive(Clone, Copy)]
struct Frame {
    lat0: f64,
    lon0: f64,
    kx: f64,
}

impl Frame {
    fn at(origin: &GpsPoint) -> Self {
        Self {
            lat0: origin.latitude,
            lon0: origin.longitude,
            kx: METRES_PER_DEGREE * origin.latitude.to_radians().cos(),
        }
    }
    fn to(&self, p: &GpsPoint) -> P {
        P {
            x: (p.longitude - self.lon0) * self.kx,
            y: (p.latitude - self.lat0) * METRES_PER_DEGREE,
        }
    }
}

fn nearest_on_segment(p: P, a: P, b: P) -> (f64, f64) {
    let d = b.sub(a);
    let l2 = d.dot(d);
    let t = if l2 > 0.0 {
        (p.sub(a).dot(d) / l2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let q = P {
        x: a.x + t * d.x,
        y: a.y + t * d.y,
    };
    (p.sub(q).len(), t)
}

/// How a line is cut down to the device's point cap.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Thin {
    /// Every k-th vertex, the engine's present cap for a nearby line.
    Stride,
    /// The vertices furthest from the line kept so far.
    Shape,
    /// Every vertex, as a bound on what any cap can reach.
    Whole,
}

/// Where a gate's heading comes from.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum GateFrom {
    /// The first and last segments of the capped line.
    Line,
    /// Sent with the line, read over the engine's own arm of the whole line.
    Sent,
}

fn stride_indices(count: usize, cap: usize) -> Vec<usize> {
    if count <= cap {
        return (0..count).collect();
    }
    let stride = count.div_ceil(cap - 1).max(1);
    let mut out: Vec<usize> = (0..count).step_by(stride).collect();
    if out.last() != Some(&(count - 1)) {
        out.push(count - 1);
    }
    out
}

fn shape_indices(points: &[P], cap: usize) -> Vec<usize> {
    if points.len() <= cap {
        return (0..points.len()).collect();
    }
    #[derive(PartialEq)]
    struct Range(f64, usize, usize, usize);
    impl Eq for Range {}
    impl PartialOrd for Range {
        fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> {
            Some(self.cmp(o))
        }
    }
    impl Ord for Range {
        fn cmp(&self, o: &Self) -> std::cmp::Ordering {
            self.0.total_cmp(&o.0).then(o.1.cmp(&self.1))
        }
    }
    let farthest = |from: usize, to: usize| -> Option<Range> {
        let mut best = (0.0f64, from);
        for i in from + 1..to {
            let (away, _) = nearest_on_segment(points[i], points[from], points[to]);
            if away > best.0 {
                best = (away, i);
            }
        }
        (best.1 != from).then_some(Range(best.0, from, to, best.1))
    };
    let mut keep = vec![0usize, points.len() - 1];
    let mut heap = BinaryHeap::new();
    heap.extend(farthest(0, points.len() - 1));
    while keep.len() < cap
        && let Some(Range(_, from, to, at)) = heap.pop()
    {
        keep.push(at);
        heap.extend(farthest(from, at));
        heap.extend(farthest(at, to));
    }
    keep.sort_unstable();
    keep
}

/// A section line as the device holds it, in one direction.
struct FieldLine {
    frame: Frame,
    v: Vec<P>,
    cum: Vec<f64>,
    len: f64,
    start_heading: P,
    end_heading: P,
}

impl FieldLine {
    fn new(oriented: &[GpsPoint], thin: Thin, gate: GateFrom) -> Option<Self> {
        let frame = Frame::at(oriented.first()?);
        let whole: Vec<P> = oriented.iter().map(|p| frame.to(p)).collect();
        let keep = match thin {
            Thin::Stride => stride_indices(whole.len(), LINE_POINTS),
            Thin::Shape => shape_indices(&whole, LINE_POINTS),
            Thin::Whole => (0..whole.len()).collect(),
        };
        let mut v: Vec<P> = Vec::with_capacity(keep.len());
        for i in keep {
            if v.last().is_none_or(|l: &P| whole[i].sub(*l).len() > 0.0) {
                v.push(whole[i]);
            }
        }
        if v.len() < 2 {
            return None;
        }
        let mut cum = vec![0.0];
        for w in v.windows(2) {
            cum.push(cum[cum.len() - 1] + w[1].sub(w[0]).len());
        }
        let len = *cum.last()?;
        let (start_heading, end_heading) = match gate {
            GateFrom::Line => (
                v[1].sub(v[0]).unit()?,
                v[v.len() - 1].sub(v[v.len() - 2]).unit()?,
            ),
            GateFrom::Sent => {
                let first = whole[0];
                let last = whole[whole.len() - 1];
                let toward_start = whole.iter().find(|p| p.sub(first).len() >= GATE_ARM_M)?;
                let toward_end = whole
                    .iter()
                    .rev()
                    .find(|p| p.sub(last).len() >= GATE_ARM_M)?;
                (
                    toward_start.sub(first).unit()?,
                    last.sub(*toward_end).unit()?,
                )
            }
        };
        Some(Self {
            frame,
            v,
            cum,
            len,
            start_heading,
            end_heading,
        })
    }

    /// The nearest place on the line to `p`, searched from a little behind
    /// `progress` to a window ahead of it: metres off the line, metres along
    /// it, and the segment.
    fn locate(&self, p: P, seg: usize, progress: f64, cfg: &Rules) -> (f64, f64, usize) {
        self.locate_within(p, seg, progress, cfg.back_window_m, cfg.forward_window_m)
    }

    fn locate_within(
        &self,
        p: P,
        seg: usize,
        progress: f64,
        back_m: f64,
        forward_m: f64,
    ) -> (f64, f64, usize) {
        let last_seg = self.v.len() - 2;
        let mut lo = seg.min(last_seg);
        while lo > 0 && self.cum[lo] > progress - back_m {
            lo -= 1;
        }
        let mut hi = (seg + 1).min(last_seg);
        while hi < last_seg && self.cum[hi + 1] <= progress + forward_m {
            hi += 1;
        }
        let mut best = (f64::MAX, progress, seg.min(last_seg));
        for i in lo..=hi {
            let (away, t) = nearest_on_segment(p, self.v[i], self.v[i + 1]);
            let along = self.cum[i] + t * (self.cum[i + 1] - self.cum[i]);
            if along > progress + forward_m.max(self.cum[i + 1] - self.cum[i]) {
                continue;
            }
            if away < best.0 {
                best = (away, along, i);
            }
        }
        best
    }

    fn time_at(&self, times: &[f64], along: f64) -> f64 {
        let i = self
            .cum
            .partition_point(|d| *d <= along)
            .clamp(1, self.cum.len() - 1);
        let span = self.cum[i] - self.cum[i - 1];
        let f = if span > 0.0 {
            ((along - self.cum[i - 1]) / span).clamp(0.0, 1.0)
        } else {
            0.0
        };
        times[i - 1] + f * (times[i] - times[i - 1])
    }
}

// ---------------------------------------------------------------------------
// The follower: the rules a device would run, one state per line
// ---------------------------------------------------------------------------

#[derive(Clone, Copy)]
struct Rules {
    /// How far along the line a fix may first be met and still start it.
    join_m: f64,
    /// How far off the line a starting fix may sit.
    entry_across_m: f64,
    /// The cosine of the widest angle between the movement and the line at a start.
    entry_cos: f64,
    /// How far off the line a fix may sit while the line is followed.
    corridor_m: f64,
    /// Consecutive fixes off the corridor that end the following.
    off_fixes: u32,
    /// Metres moved with no new progress that end the following.
    stall_m: f64,
    /// The share of the line that must be covered before the end gate counts.
    min_progress: f64,
    /// How far from the line's last point a finishing fix may sit.
    exit_across_m: f64,
    /// How far short of the end a following that ends still counts, projected.
    short_m: f64,
    back_window_m: f64,
    forward_window_m: f64,
    /// Progress along the line before a start is shown; a following that ends
    /// sooner was never shown. Half the line when the line is shorter.
    confirm_m: f64,
    /// How far back the fix the movement is measured from must lie.
    heading_base_m: f64,
    /// How far ahead the search reaches for each metre moved with no progress.
    reach_factor: f64,
    /// Seconds a following that has gone off the line is hidden and kept,
    /// waiting for the run to come back to it. Zero abandons it at once.
    keep_s: f64,
    /// How far before the place it left a returning fix may sit and still resume.
    return_back_m: f64,
    /// How far ahead a return is searched for each metre covered while hidden.
    return_reach: f64,
}

impl Rules {
    const DEFAULT: Self = Self {
        join_m: 50.0,
        entry_across_m: 50.0,
        entry_cos: 0.5,
        corridor_m: 50.0,
        off_fixes: 10,
        stall_m: 150.0,
        min_progress: 0.9,
        exit_across_m: 50.0,
        short_m: 50.0,
        back_window_m: 50.0,
        forward_window_m: 250.0,
        confirm_m: 100.0,
        heading_base_m: 0.0,
        reach_factor: 0.0,
        keep_s: 0.0,
        return_back_m: 50.0,
        return_reach: 1.5,
    };

    /// The rules a device would run: a following that leaves the line is hidden
    /// and kept for five minutes, and a stall is 300 m.
    const DEVICE: Self = Self {
        stall_m: 300.0,
        keep_s: 300.0,
        ..Self::DEFAULT
    };
}

#[derive(Clone, Copy)]
struct On {
    enter_t: f64,
    progress: f64,
    seg: usize,
    off: u32,
    last_progress_t: f64,
    speed: f64,
    since_progress_m: f64,
    mid_gap: Option<f64>,
    shown: bool,
    /// When the following went off the line and is being kept.
    hidden_since: Option<f64>,
    /// The ground returns have skipped, which may not pass a tenth of the line.
    skipped: f64,
}

#[derive(Clone, Copy, Debug)]
enum Event {
    Finish {
        enter_t: f64,
        exit_t: f64,
        mid_gap: Option<f64>,
    },
    Abandon {
        enter_t: f64,
        t: f64,
        stalled: bool,
        shown: bool,
    },
}

#[derive(Default)]
struct Follower {
    on: Option<On>,
    prev: Option<(P, f64)>,
    /// The last fix at least the heading base behind the newest one.
    anchor: Option<P>,
    trail: Option<P>,
}

impl Follower {
    fn push(
        &mut self,
        line: &FieldLine,
        cfg: &Rules,
        p: P,
        t: f64,
        best: Option<&[f64]>,
    ) -> Option<Event> {
        let Some((pp, pt)) = self.prev.replace((p, t)) else {
            return None;
        };
        let step = p.sub(pp).len();
        let dt = (t - pt).max(1e-3);
        // The movement is read from a fix far enough back that noise does not turn it.
        let trail = *self.trail.get_or_insert(pp);
        if p.sub(trail).len() >= cfg.heading_base_m {
            self.anchor = Some(trail);
            self.trail = Some(p);
        }
        let from = match self.anchor {
            Some(anchor) if cfg.heading_base_m > 0.0 => anchor,
            _ => pp,
        };
        match self.on {
            None => {
                if step < 0.5 {
                    return None;
                }
                let first = line.v[0];
                let side = p.sub(first).dot(line.start_heading);
                if side < 0.0 {
                    return None;
                }
                let (away, along, seg) = line.locate(p, 0, 0.0, cfg);
                if away > cfg.entry_across_m || along > cfg.join_m {
                    return None;
                }
                let direction = line.v[seg + 1].sub(line.v[seg]).unit()?;
                let movement = p.sub(from).unit()?;
                if direction.dot(movement) < cfg.entry_cos {
                    return None;
                }
                let side_prev = pp.sub(first).dot(line.start_heading);
                let speed = step / dt;
                let enter_t = if side_prev < 0.0 {
                    pt + dt * (-side_prev) / (side - side_prev)
                } else {
                    t - along / speed
                };
                self.on = Some(On {
                    enter_t,
                    progress: along,
                    seg,
                    off: 0,
                    last_progress_t: t,
                    speed,
                    since_progress_m: 0.0,
                    mid_gap: None,
                    shown: along >= cfg.confirm_m.min(line.len / 2.0),
                    hidden_since: None,
                    skipped: 0.0,
                });
                None
            }
            Some(mut on) => {
                on.since_progress_m += step;
                if let Some(since) = on.hidden_since {
                    // Kept while hidden: the search ahead widens with the ground
                    // covered, and a fix back on the line, not far behind where it
                    // left, brings the following back.
                    if t - since > cfg.keep_s {
                        self.on = None;
                        return Some(Event::Abandon {
                            enter_t: on.enter_t,
                            t,
                            stalled: false,
                            shown: on.shown,
                        });
                    }
                    let forward = cfg
                        .forward_window_m
                        .max(cfg.return_reach * on.since_progress_m);
                    let (away, along, seg) =
                        line.locate_within(p, on.seg, on.progress, cfg.return_back_m, forward);
                    if away <= cfg.corridor_m && along >= on.progress - cfg.return_back_m {
                        let skip = (along - on.progress).max(0.0);
                        // Past a tenth of the line in all, the return is not the line.
                        if on.skipped + skip <= (1.0 - cfg.min_progress) * line.len {
                            on.skipped += skip;
                            on.hidden_since = None;
                            on.off = 0;
                            if along > on.progress {
                                on.progress = along;
                                on.seg = seg;
                                on.since_progress_m = 0.0;
                                on.last_progress_t = t;
                            }
                        }
                    }
                } else {
                    // Ground covered off the line widens the search ahead by as much again.
                    let forward = cfg
                        .forward_window_m
                        .max(cfg.reach_factor * on.since_progress_m);
                    let (away, along, seg) =
                        line.locate_within(p, on.seg, on.progress, cfg.back_window_m, forward);
                    if away > cfg.corridor_m {
                        on.off += 1;
                    } else {
                        on.off = 0;
                        if along > on.progress {
                            on.progress = along;
                            on.seg = seg;
                            on.since_progress_m = 0.0;
                            on.last_progress_t = t;
                            on.speed = 0.7 * on.speed + 0.3 * (step / dt);
                            on.shown |= on.progress >= cfg.confirm_m.min(line.len / 2.0);
                            if on.mid_gap.is_none()
                                && on.progress >= line.len / 2.0
                                && let Some(best) = best
                            {
                                on.mid_gap =
                                    Some((t - on.enter_t) - line.time_at(best, on.progress));
                            }
                        }
                    }
                }
                let last = line.v[line.v.len() - 1];
                let side = p.sub(last).dot(line.end_heading);
                if on.progress >= cfg.min_progress * line.len
                    && side >= 0.0
                    && p.sub(last).len() <= cfg.exit_across_m
                {
                    let side_prev = pp.sub(last).dot(line.end_heading);
                    let exit_t = if side_prev < 0.0 {
                        pt + dt * (-side_prev) / (side - side_prev)
                    } else {
                        t
                    };
                    self.on = None;
                    return Some(Event::Finish {
                        enter_t: on.enter_t,
                        exit_t,
                        mid_gap: on.mid_gap,
                    });
                }
                let hiding = on.hidden_since.is_some();
                let leaves = on.off >= cfg.off_fixes || (!hiding && on.since_progress_m > cfg.stall_m);
                if leaves && !hiding && cfg.keep_s > 0.0 && on.off >= cfg.off_fixes {
                    let short = line.len - on.progress;
                    let finished = short <= cfg.short_m
                        && on.progress >= cfg.min_progress * line.len
                        && on.speed >= 0.5;
                    if !finished {
                        on.hidden_since = Some(t);
                        self.on = Some(on);
                        return None;
                    }
                }
                if leaves && !hiding {
                    self.on = None;
                    let short = line.len - on.progress;
                    if short <= cfg.short_m
                        && on.progress >= cfg.min_progress * line.len
                        && on.speed >= 0.5
                    {
                        return Some(Event::Finish {
                            enter_t: on.enter_t,
                            exit_t: on.last_progress_t + short / on.speed,
                            mid_gap: on.mid_gap,
                        });
                    }
                    return Some(Event::Abandon {
                        enter_t: on.enter_t,
                        t,
                        stalled: on.off < cfg.off_fixes,
                        shown: on.shown,
                    });
                }
                self.on = Some(on);
                None
            }
        }
    }
}

// ---------------------------------------------------------------------------
// The measurement
// ---------------------------------------------------------------------------

struct Pass {
    activity: usize,
    reverse: bool,
    start_index: usize,
    end_index: usize,
    time: Option<f64>,
    estimated: bool,
}

struct Section {
    polyline: Vec<GpsPoint>,
    passes: Vec<Pass>,
    /// Activities with any portion on it, partial ones included.
    touched: HashSet<usize>,
    /// The partial portions: the activity and its first and last sample.
    partials: Vec<(usize, usize, usize)>,
    cells: HashSet<(i64, i64)>,
}

static DEBUG_LEFT: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

const CELL_M: f64 = 200.0;

/// The lines a run may be offered: those a different, earlier run passed in
/// the same direction. A section first passed by a later run is not offered to
/// an earlier one, since nobody held it then. Most recent earlier pass first,
/// then the more often passed.
fn lines_known_before(
    sections: &[Section],
    order: &[Option<i64>],
    a: usize,
) -> Vec<(usize, bool)> {
    let Some(now) = order[a] else {
        return Vec::new();
    };
    let mut known: Vec<((i64, usize), (usize, bool))> = Vec::new();
    for (si, s) in sections.iter().enumerate() {
        for reverse in [false, true] {
            let earlier: Vec<i64> = s
                .passes
                .iter()
                .filter(|p| p.reverse == reverse && p.activity != a)
                .filter_map(|p| order[p.activity])
                .filter(|d| *d < now)
                .collect();
            if let Some(latest) = earlier.iter().max() {
                known.push(((*latest, earlier.len()), (si, reverse)));
            }
        }
    }
    known.sort_by(|x, y| y.0.cmp(&x.0).then(x.1.cmp(&y.1)));
    known.into_iter().map(|(_, line)| line).collect()
}

fn cell_of(p: &GpsPoint) -> (i64, i64) {
    let lat_step = CELL_M / METRES_PER_DEGREE;
    let lng_step = CELL_M / (METRES_PER_DEGREE * p.latitude.to_radians().cos().max(0.1));
    (
        (p.latitude / lat_step).floor() as i64,
        (p.longitude / lng_step).floor() as i64,
    )
}

/// One fix a second, each placed between the two samples either side of it.
fn fixes_1hz(points: &[GpsPoint], seconds: &[f64]) -> Vec<(GpsPoint, f64)> {
    let end = seconds[seconds.len() - 1];
    if !(end > 0.0) || end > 2.0 * 86_400.0 {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(end as usize + 1);
    let mut i = 0usize;
    let mut t = 0.0;
    while t <= end {
        while i + 2 < seconds.len() && seconds[i + 1] <= t {
            i += 1;
        }
        let span = seconds[i + 1] - seconds[i];
        let f = if span > 0.0 {
            ((t - seconds[i]) / span).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let (a, b) = (&points[i], &points[i + 1]);
        out.push((
            GpsPoint::new(
                a.latitude + f * (b.latitude - a.latitude),
                a.longitude + f * (b.longitude - a.longitude),
            ),
            t,
        ));
        t += 1.0;
    }
    out
}

/// The elapsed time of a pass at each vertex of `line`, zero at the first and
/// `total` at the last, from the pass's own samples laid along the line.
fn profile(
    line: &FieldLine,
    cfg: &Rules,
    track: &[GpsPoint],
    seconds: &[f64],
    from: usize,
    to: usize,
    total: Option<f64>,
) -> Option<Vec<f64>> {
    let mut samples: Vec<(f64, f64)> = Vec::with_capacity(to - from);
    let (mut seg, mut progress) = (0usize, 0.0f64);
    for i in from..to {
        let p = line.frame.to(&track[i]);
        let (away, along, at) = line.locate(p, seg, progress, cfg);
        if away <= 2.0 * cfg.corridor_m && along > progress {
            progress = along;
            seg = at;
        }
        samples.push((progress, seconds[i]));
    }
    let first = samples.first()?.1;
    let mut raw = Vec::with_capacity(line.cum.len());
    let mut k = 0usize;
    for d in &line.cum {
        while k + 1 < samples.len() && samples[k + 1].0 < *d {
            k += 1;
        }
        let (d0, t0) = samples[k];
        let (d1, t1) = samples[(k + 1).min(samples.len() - 1)];
        let t = if d1 > d0 && *d >= d0 {
            t0 + ((d - d0) / (d1 - d0)).clamp(0.0, 1.0) * (t1 - t0)
        } else {
            t0
        };
        raw.push(t - first);
    }
    let last = *raw.last()?;
    if last <= 0.0 {
        return None;
    }
    let scale = total.map_or(1.0, |t| t / last);
    Some(raw.into_iter().map(|t| t * scale).collect())
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
struct Variant {
    thin: u8,
    gate: u8,
}

fn variant_parts(v: Variant) -> (Thin, GateFrom, &'static str) {
    match (v.thin, v.gate) {
        (0, 0) => (Thin::Stride, GateFrom::Line, "stride, own gates"),
        (1, 0) => (Thin::Shape, GateFrom::Line, "shape, own gates"),
        (1, 1) => (Thin::Shape, GateFrom::Sent, "shape, sent gates"),
        _ => (Thin::Whole, GateFrom::Sent, "whole line"),
    }
}

const VARIANTS: [Variant; 4] = [
    Variant { thin: 0, gate: 0 },
    Variant { thin: 1, gate: 0 },
    Variant { thin: 1, gate: 1 },
    Variant { thin: 2, gate: 1 },
];

#[derive(Default, Clone)]
struct Tally {
    trials: usize,
    lines: usize,
    decoys: usize,
    passes: usize,
    found: usize,
    entries: usize,
    false_abandoned_chosen: usize,
    false_abandoned_decoy: usize,
    false_finish_chosen: usize,
    false_finish_decoy: usize,
    open_at_end: usize,
    missed_never_entered: usize,
    missed_abandoned: usize,
    missed_other: usize,
    time_err: Vec<f64>,
    time_err_plain: Vec<f64>,
    time_err_estimated: Vec<f64>,
    mid_gap_err: Vec<f64>,
    untimed_found: usize,
    missed_stalled: usize,
    finished_at_stop: usize,
    left_on_partial: usize,
    left_on_pass: usize,
    ns_untimed: usize,
    ns_estimated: usize,
    ns_plain: usize,
    ns_heading: usize,
    ns_close: usize,
    ns_near_start: usize,
    ns_far: usize,
}

impl Tally {
    fn add(&mut self, o: &Tally) {
        self.trials += o.trials;
        self.lines += o.lines;
        self.decoys += o.decoys;
        self.passes += o.passes;
        self.found += o.found;
        self.entries += o.entries;
        self.false_abandoned_chosen += o.false_abandoned_chosen;
        self.false_abandoned_decoy += o.false_abandoned_decoy;
        self.false_finish_chosen += o.false_finish_chosen;
        self.false_finish_decoy += o.false_finish_decoy;
        self.open_at_end += o.open_at_end;
        self.missed_never_entered += o.missed_never_entered;
        self.missed_abandoned += o.missed_abandoned;
        self.missed_other += o.missed_other;
        self.time_err.extend(&o.time_err);
        self.time_err_plain.extend(&o.time_err_plain);
        self.time_err_estimated.extend(&o.time_err_estimated);
        self.mid_gap_err.extend(&o.mid_gap_err);
        self.untimed_found += o.untimed_found;
        self.missed_stalled += o.missed_stalled;
        self.finished_at_stop += o.finished_at_stop;
        self.left_on_partial += o.left_on_partial;
        self.left_on_pass += o.left_on_pass;
        self.ns_untimed += o.ns_untimed;
        self.ns_estimated += o.ns_estimated;
        self.ns_plain += o.ns_plain;
        self.ns_heading += o.ns_heading;
        self.ns_close += o.ns_close;
        self.ns_near_start += o.ns_near_start;
        self.ns_far += o.ns_far;
    }
    fn false_entries(&self) -> usize {
        self.false_abandoned_chosen
            + self.false_abandoned_decoy
            + self.false_finish_chosen
            + self.false_finish_decoy
            + self.open_at_end
    }
}

fn quantile_abs(v: &[f64], q: f64) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    let mut a: Vec<f64> = v.iter().map(|x| x.abs()).collect();
    a.sort_by(f64::total_cmp);
    a[((a.len() - 1) as f64 * q).round() as usize]
}

fn share_within(v: &[f64], limit: f64) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    v.iter().filter(|x| x.abs() <= limit).count() as f64 * 100.0 / v.len() as f64
}

fn pct(n: usize, d: usize) -> f64 {
    if d == 0 {
        f64::NAN
    } else {
        n as f64 * 100.0 / d as f64
    }
}

fn overlap(a: (f64, f64), b: (f64, f64)) -> f64 {
    (a.1.min(b.1) - a.0.max(b.0)).max(0.0)
}

fn measure(c: &Corpus, cfg: &Rules) -> BTreeMap<(usize, Variant), Tally> {
    let started = std::time::Instant::now();
    let catalogue = fold(c);
    let index: HashMap<&str, usize> = c
        .tracks
        .iter()
        .enumerate()
        .map(|(i, (id, _))| (id.as_str(), i))
        .collect();
    let times_u32: Vec<Option<Vec<u32>>> = c
        .tracks
        .iter()
        .map(|(id, _)| {
            c.seconds
                .get(id)
                .map(|s| s.iter().map(|x| x.round() as u32).collect())
        })
        .collect();

    let mut sections: Vec<Section> = Vec::new();
    let (mut all_passes, mut timed_passes) = (0usize, 0usize);
    for s in &catalogue {
        let timing = SectionTiming::from_line(&s.polyline, s.distance_meters);
        let mut section = Section {
            polyline: s.polyline.clone(),
            passes: Vec::new(),
            touched: HashSet::new(),
            partials: Vec::new(),
            cells: s.polyline.iter().map(cell_of).collect(),
        };
        for p in &s.activity_portions {
            let Some(&a) = index.get(p.activity_id.as_str()) else {
                continue;
            };
            section.touched.insert(a);
            let direction = p.direction.as_str();
            let track = &c.tracks[a].1;
            let (first, end) = (p.start_index as usize, p.end_index as usize);
            if end == 0 || end > track.len() || first + 1 >= end {
                continue;
            }
            if direction == "partial" {
                section.partials.push((a, first, end));
                continue;
            }
            let timed = time_pass(
                times_u32[a].as_deref(),
                Some(track),
                timing.as_ref(),
                &PassSpan {
                    direction,
                    start_index: p.start_index,
                    end_index: p.end_index,
                    distance_meters: p.distance_meters,
                },
            );
            all_passes += 1;
            timed_passes += usize::from(timed.time.is_some());
            section.passes.push(Pass {
                activity: a,
                reverse: direction == "reverse",
                start_index: first,
                end_index: end,
                time: timed.time,
                estimated: is_estimated(timed.projected_m),
            });
        }
        sections.push(section);
    }
    println!(
        "\n== {}: {} activities, {} with a clock, {} sections, {} passes, {} timed by the engine ({} s)",
        c.label,
        c.tracks.len(),
        c.seconds.len(),
        sections.len(),
        all_passes,
        timed_passes,
        started.elapsed().as_secs()
    );

    // Lines and best-pass profiles are built once per section, direction and variant.
    let mut lines: HashMap<(usize, bool, Variant), Option<FieldLine>> = HashMap::new();
    let mut whole_lines: HashMap<(usize, bool), Option<FieldLine>> = HashMap::new();
    let mut by_activity: Vec<Vec<(usize, bool)>> = vec![Vec::new(); c.tracks.len()];
    for (si, s) in sections.iter().enumerate() {
        for p in &s.passes {
            if !by_activity[p.activity].contains(&(si, p.reverse)) {
                by_activity[p.activity].push((si, p.reverse));
            }
        }
    }

    let order: Vec<Option<i64>> = c
        .tracks
        .iter()
        .map(|(id, _)| c.starts.get(id).copied())
        .collect();
    let mut out: BTreeMap<(usize, Variant), Tally> = BTreeMap::new();
    for (a, (id, track)) in c.tracks.iter().enumerate() {
        let Some(seconds) = c.seconds.get(id) else {
            continue;
        };
        if by_activity[a].is_empty() || seconds.len() < 2 {
            continue;
        }
        let fixes = fixes_1hz(track, seconds);
        if fixes.is_empty() {
            continue;
        }
        let cells: HashSet<(i64, i64)> = track.iter().map(cell_of).collect();
        // Lines the activity only goes near: no portion of its own on them,
        // ranked by how much of the line lies in or beside a cell it visits.
        let mut near: Vec<(usize, usize)> = sections
            .iter()
            .enumerate()
            .filter(|(_, s)| !s.touched.contains(&a))
            .filter_map(|(si, s)| {
                let shared = s
                    .cells
                    .iter()
                    .filter(|(x, y)| {
                        (-1..=1).any(|dx| (-1..=1).any(|dy| cells.contains(&(x + dx, y + dy))))
                    })
                    .count();
                (shared > 0).then_some((shared * 1000 / s.cells.len().max(1), si))
            })
            .collect();
        near.sort_by(|x, y| y.cmp(x));

        // Lines this run passes and an earlier run passed before it, ranked.
        let held: Vec<(usize, bool)> = lines_known_before(&sections, &order, a)
            .into_iter()
            .filter(|line| by_activity[a].contains(line))
            .collect();
        // 100_000 is every held line.
        for want in [8usize, 16, 24, 40, 100_000] {
            let mut chosen = held.clone();
            chosen.truncate(want);
            let decoys: Vec<(usize, bool)> = near
                .iter()
                .take(chosen.len())
                .map(|(_, si)| (*si, false))
                .collect();

            for variant in VARIANTS {
                let (thin, gate, _) = variant_parts(variant);
                let mut tally = Tally {
                    trials: 1,
                    lines: chosen.len(),
                    decoys: decoys.len(),
                    ..Tally::default()
                };
                for (slot, (si, reverse)) in chosen.iter().chain(decoys.iter()).enumerate() {
                    let is_decoy = slot >= chosen.len();
                    let section = &sections[*si];
                    let oriented = |section: &Section| -> Vec<GpsPoint> {
                        if *reverse {
                            section.polyline.iter().rev().copied().collect()
                        } else {
                            section.polyline.clone()
                        }
                    };
                    let line = lines
                        .entry((*si, *reverse, variant))
                        .or_insert_with(|| FieldLine::new(&oriented(section), thin, gate));
                    let Some(line) = line.as_ref() else {
                        continue;
                    };
                    // The best timed pass in this direction from an earlier activity.
                    let best_pass = section
                        .passes
                        .iter()
                        .filter(|p| {
                            p.activity != a
                                && p.reverse == *reverse
                                && p.time.is_some()
                                && order[p.activity].zip(order[a]).is_some_and(|(b, n)| b < n)
                        })
                        .min_by(|x, y| x.time.unwrap().total_cmp(&y.time.unwrap()));
                    let best = best_pass.and_then(|p| {
                        let (bid, btrack) = &c.tracks[p.activity];
                        profile(
                            line,
                            cfg,
                            btrack,
                            c.seconds.get(bid)?,
                            p.start_index,
                            p.end_index,
                            p.time,
                        )
                    });

                    let mut follower = Follower::default();
                    let mut events: Vec<Event> = Vec::new();
                    for (point, t) in &fixes {
                        let was_shown = follower.on.is_some_and(|on| on.shown);
                        let event =
                            follower.push(line, cfg, line.frame.to(point), *t, best.as_deref());
                        let shown_now = follower.on.is_some_and(|on| on.shown)
                            || matches!(event, Some(Event::Finish { .. }));
                        if !was_shown && shown_now {
                            tally.entries += 1;
                        }
                        events.extend(event);
                    }
                    // The timer stops: a following within reach of the end is finished
                    // there, projected at its own speed, and any other is dropped.
                    if let Some(on) = follower.on.take() {
                        let short = line.len - on.progress;
                        if short <= cfg.short_m
                            && on.progress >= cfg.min_progress * line.len
                            && on.speed >= 0.5
                        {
                            if !on.shown {
                                tally.entries += 1;
                            }
                            tally.finished_at_stop += 1;
                            events.push(Event::Finish {
                                enter_t: on.enter_t,
                                exit_t: on.last_progress_t + short / on.speed,
                                mid_gap: on.mid_gap,
                            });
                        } else if on.shown {
                            tally.open_at_end += 1;
                        }
                    }

                    let truth: Vec<&Pass> = if is_decoy {
                        Vec::new()
                    } else {
                        section
                            .passes
                            .iter()
                            .filter(|p| p.activity == a && p.reverse == *reverse)
                            .collect()
                    };
                    let mut used = vec![false; events.len()];
                    for pass in &truth {
                        tally.passes += 1;
                        let window = (seconds[pass.start_index], seconds[pass.end_index - 1]);
                        let span = (window.1 - window.0).max(1.0);
                        let mut hit = None;
                        let mut abandoned_here = false;
                        let mut abandoned_stalled = false;
                        for (e, event) in events.iter().enumerate() {
                            match event {
                                Event::Finish {
                                    enter_t, exit_t, ..
                                } if !used[e] => {
                                    let live = (*enter_t, *exit_t);
                                    let shared = overlap(window, live);
                                    if shared >= 0.5 * span
                                        && shared >= 0.5 * (live.1 - live.0).max(1.0)
                                    {
                                        hit = Some(e);
                                        break;
                                    }
                                }
                                Event::Abandon {
                                    enter_t,
                                    t,
                                    stalled,
                                    ..
                                } => {
                                    if overlap(window, (*enter_t, *t)) > 0.0 {
                                        abandoned_here = true;
                                        abandoned_stalled = *stalled;
                                    }
                                }
                                _ => {}
                            }
                        }
                        let Some(e) = hit else {
                            if abandoned_here {
                                tally.missed_abandoned += 1;
                                tally.missed_stalled += usize::from(abandoned_stalled);
                            } else if events.iter().any(|event| match event {
                                Event::Finish {
                                    enter_t, exit_t, ..
                                } => overlap(window, (*enter_t, *exit_t)) > 0.0,
                                Event::Abandon { .. } => false,
                            }) {
                                tally.missed_other += 1;
                            } else {
                                tally.missed_never_entered += 1;
                                match (pass.time, pass.estimated) {
                                    (None, _) => tally.ns_untimed += 1,
                                    (Some(_), true) => tally.ns_estimated += 1,
                                    (Some(_), false) => tally.ns_plain += 1,
                                }
                                // What the start looked like within a minute of the pass's first sample.
                                let first = line.v[0];
                                let (mut geometry, mut close, mut nearest) =
                                    (false, false, f64::MAX);
                                for (point, t) in &fixes {
                                    if (*t - window.0).abs() > 60.0 {
                                        continue;
                                    }
                                    let p = line.frame.to(point);
                                    nearest = nearest.min(p.sub(first).len());
                                    let side = p.sub(first).dot(line.start_heading);
                                    let (away, along, _) = line.locate(p, 0, 0.0, cfg);
                                    if side >= 0.0
                                        && away <= cfg.entry_across_m
                                        && along <= cfg.join_m
                                    {
                                        geometry = true;
                                    }
                                    if away <= 2.0 * cfg.entry_across_m && along <= 3.0 * cfg.join_m
                                    {
                                        close = true;
                                    }
                                }
                                if geometry
                                    && want == 8
                                    && variant == VARIANTS[2]
                                    && DEBUG_LEFT.fetch_sub(1, std::sync::atomic::Ordering::Relaxed) > 0
                                {
                                    println!(
                                        "-- never started: line {:.0} m, pass {:.0} s, engine {:?}, estimated {}, reverse {}",
                                        line.len,
                                        window.1 - window.0,
                                        pass.time,
                                        pass.estimated,
                                        reverse
                                    );
                                    println!(
                                        "   window {:.0}..{:.0}, open at end {}, events {:?}",
                                        window.0,
                                        window.1,
                                        false,
                                        events
                                    );
                                }
                                if geometry {
                                    tally.ns_heading += 1;
                                } else if close {
                                    tally.ns_close += 1;
                                } else if nearest <= 150.0 {
                                    tally.ns_near_start += 1;
                                } else {
                                    tally.ns_far += 1;
                                }
                            }
                            continue;
                        };
                        used[e] = true;
                        tally.found += 1;
                        let Event::Finish {
                            enter_t,
                            exit_t,
                            mid_gap,
                        } = events[e]
                        else {
                            continue;
                        };
                        let Some(engine) = pass.time else {
                            tally.untimed_found += 1;
                            continue;
                        };
                        let err = (exit_t - enter_t) - engine;
                        tally.time_err.push(err);
                        if pass.estimated {
                            tally.time_err_estimated.push(err);
                        } else {
                            tally.time_err_plain.push(err);
                        }
                        // The gap half way, against both passes laid on the whole line.
                        if let (Some(live_gap), Some(best_pass)) = (mid_gap, best_pass) {
                            let whole = whole_lines.entry((*si, *reverse)).or_insert_with(|| {
                                FieldLine::new(&oriented(section), Thin::Whole, GateFrom::Sent)
                            });
                            if let Some(whole) = whole.as_ref() {
                                let (bid, btrack) = &c.tracks[best_pass.activity];
                                let mine = profile(
                                    whole,
                                    cfg,
                                    track,
                                    seconds,
                                    pass.start_index,
                                    pass.end_index,
                                    pass.time,
                                );
                                let theirs = c.seconds.get(bid).and_then(|bs| {
                                    profile(
                                        whole,
                                        cfg,
                                        btrack,
                                        bs,
                                        best_pass.start_index,
                                        best_pass.end_index,
                                        best_pass.time,
                                    )
                                });
                                if let (Some(mine), Some(theirs)) = (mine, theirs) {
                                    let half = whole.len / 2.0;
                                    let reference =
                                        whole.time_at(&mine, half) - whole.time_at(&theirs, half);
                                    tally.mid_gap_err.push(live_gap - reference);
                                }
                            }
                        }
                    }
                    for (e, event) in events.iter().enumerate() {
                        match event {
                            Event::Finish { .. } if !used[e] => {
                                if is_decoy {
                                    tally.false_finish_decoy += 1;
                                } else {
                                    tally.false_finish_chosen += 1;
                                }
                            }
                            Event::Abandon {
                                shown: true,
                                enter_t,
                                t,
                                ..
                            } => {
                                if is_decoy {
                                    tally.false_abandoned_decoy += 1;
                                } else {
                                    tally.false_abandoned_chosen += 1;
                                    let live = (*enter_t, *t);
                                    if section.partials.iter().any(|(pa, from, to)| {
                                        *pa == a
                                            && overlap(live, (seconds[*from], seconds[*to - 1]))
                                                > 0.0
                                    }) {
                                        tally.left_on_partial += 1;
                                    } else if truth.iter().any(|pass| {
                                        overlap(
                                            live,
                                            (
                                                seconds[pass.start_index],
                                                seconds[pass.end_index - 1],
                                            ),
                                        ) > 0.0
                                    }) {
                                        tally.left_on_pass += 1;
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                }
                out.entry((want, variant)).or_default().add(&tally);
            }
        }
    }
    out
}

fn print_table(label: &str, table: &BTreeMap<(usize, Variant), Tally>) {
    println!("\n### {label}\n");
    println!(
        "| Chosen | Line | Trials | Lines a trial | Passes | Found | Entries | False | False: left chosen / left near / finished chosen / finished near / open | Missed: never started / left / other | Timed | Median err s | p90 err s | Within 2 s | Within 5 s | Mean err s | Median, plain | Median, estimated | Mid gap n | Mid gap median s | Mid gap p90 s |"
    );
    println!("|--:|---|--:|--:|--:|--:|--:|--:|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|");
    for ((want, variant), t) in table {
        let (_, _, name) = variant_parts(*variant);
        let mean = if t.time_err.is_empty() {
            f64::NAN
        } else {
            t.time_err.iter().sum::<f64>() / t.time_err.len() as f64
        };
        println!(
            "| {want} | {name} | {} | {:.2} | {} | {} ({:.1} %) | {} | {} ({:.1} %) | {} / {} / {} / {} / {} | {} / {} / {} | {} | {:.1} | {:.1} | {:.1} % | {:.1} % | {:+.2} | {:.1} | {:.1} | {} | {:.1} | {:.1} |",
            t.trials,
            t.lines as f64 / t.trials.max(1) as f64,
            t.passes,
            t.found,
            pct(t.found, t.passes),
            t.entries,
            t.false_entries(),
            pct(t.false_entries(), t.entries),
            t.false_abandoned_chosen,
            t.false_abandoned_decoy,
            t.false_finish_chosen,
            t.false_finish_decoy,
            t.open_at_end,
            t.missed_never_entered,
            t.missed_abandoned,
            t.missed_other,
            t.time_err.len(),
            quantile_abs(&t.time_err, 0.5),
            quantile_abs(&t.time_err, 0.9),
            share_within(&t.time_err, 2.0),
            share_within(&t.time_err, 5.0),
            mean,
            quantile_abs(&t.time_err_plain, 0.5),
            quantile_abs(&t.time_err_estimated, 0.5),
            t.mid_gap_err.len(),
            quantile_abs(&t.mid_gap_err, 0.5),
            quantile_abs(&t.mid_gap_err, 0.9),
        );
    }
}

fn print_misses(table: &BTreeMap<(usize, Variant), Tally>) {
    println!(
        "\n| Chosen | Line | Never started | Engine: untimed / estimated / plain | At the start: only the movement failed / just outside / near the first point / nowhere near | Left | Of those, stalled | Finished at timer stop | Left chosen: on a partial pass / on a whole pass |"
    );
    println!("|--:|---|--:|---|---|--:|--:|--:|---|");
    for ((want, variant), t) in table {
        let (_, _, name) = variant_parts(*variant);
        println!(
            "| {want} | {name} | {} | {} / {} / {} | {} / {} / {} / {} | {} | {} | {} | {} / {} |",
            t.missed_never_entered,
            t.ns_untimed,
            t.ns_estimated,
            t.ns_plain,
            t.ns_heading,
            t.ns_close,
            t.ns_near_start,
            t.ns_far,
            t.missed_abandoned,
            t.missed_stalled,
            t.finished_at_stop,
            t.left_on_partial,
            t.left_on_pass,
        );
    }
}

fn env_f64(key: &str, default: f64) -> f64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

#[test]
#[ignore = "a measurement over the corpora, minutes long"]
fn live_follow_measure() {
    let d = if std::env::var("LF_DEVICE").is_ok_and(|v| v == "1") {
        Rules::DEVICE
    } else {
        Rules::DEFAULT
    };
    let cfg = Rules {
        join_m: env_f64("LF_JOIN_M", d.join_m),
        entry_across_m: env_f64("LF_ENTRY_ACROSS_M", d.entry_across_m),
        entry_cos: env_f64("LF_ENTRY_COS", d.entry_cos),
        corridor_m: env_f64("LF_CORRIDOR_M", d.corridor_m),
        off_fixes: env_f64("LF_OFF_FIXES", f64::from(d.off_fixes)) as u32,
        stall_m: env_f64("LF_STALL_M", d.stall_m),
        min_progress: env_f64("LF_MIN_PROGRESS", d.min_progress),
        exit_across_m: env_f64("LF_EXIT_ACROSS_M", d.exit_across_m),
        short_m: env_f64("LF_SHORT_M", d.short_m),
        back_window_m: env_f64("LF_BACK_WINDOW_M", d.back_window_m),
        forward_window_m: env_f64("LF_FORWARD_WINDOW_M", d.forward_window_m),
        confirm_m: env_f64("LF_CONFIRM_M", d.confirm_m),
        heading_base_m: env_f64("LF_HEADING_BASE_M", d.heading_base_m),
        reach_factor: env_f64("LF_REACH_FACTOR", d.reach_factor),
        keep_s: env_f64("LF_KEEP_S", d.keep_s),
        return_back_m: env_f64("LF_RETURN_BACK_M", d.return_back_m),
        return_reach: env_f64("LF_RETURN_REACH", d.return_reach),
    };
    DEBUG_LEFT.store(
        env_f64("LF_DEBUG", 0.0) as i64,
        std::sync::atomic::Ordering::Relaxed,
    );
    let which = std::env::var("LF_CORPORA").unwrap_or_else(|_| "library,public".to_string());

    if which.contains("library") {
        match load_private("fullcorpus") {
            Some(c) => {
                let table = measure(&c, &cfg);
                print_table("One real library", &table);
                print_misses(&table);
            }
            None => println!("no private library on this machine"),
        }
    }
    if which.contains("public") {
        let mut total: BTreeMap<(usize, Variant), Tally> = BTreeMap::new();
        let people = env_f64("LF_PUBLIC_PEOPLE", 8.0) as usize;
        for c in load_public(people) {
            for (key, tally) in measure(&c, &cfg) {
                total.entry(key).or_default().add(&tally);
            }
        }
        print_table("Public corpus, the busiest loggers pooled", &total);
        print_misses(&total);
    }
}

// ---------------------------------------------------------------------------
// The shipped replay: what the watch stores and loads, followed by its rules
// ---------------------------------------------------------------------------
//
// `live_follow_shipped` holds what the watch holds. For each activity of a
// sport family, the candidates are the sections with a timed pass in the
// family before it. They are ranked by the engine's own `rank`, the stored set
// is picked from them, and a load rule chooses which of the stored the
// follower holds, at the first fix and again when the rule says so. The
// follower is a port of the watch's, one fix a second, in double precision.
// Truth is the engine's own timed passes of that activity.

use std::rc::Rc;

use crate::persistence::haversine_distance_meters;
use crate::persistence::line_simplify::{distance as metres_between, nearest_on_segment as nearest_metres};
use crate::persistence::nearby_routes::{
    GUIDE_MAX_POINTS, GUIDE_MIN_POINTS, GUIDE_SHAPE_TOLERANCE_M, GUIDE_TIME_TOLERANCE_S,
};
use crate::persistence::sections::lap_curves::pass_clock_at;
use crate::persistence::sections::preview::linked_regions;
use crate::persistence::watch_sections::{
    AREA_SHARE, AREA_SHARES_MOST, Candidate, Placed, WATCH_SECTION_CAP, pick_by_area, rank,
};

/// The composer's weight of a second against a metre, which it keeps private.
const GUIDE_SECONDS_WEIGHT: f64 = 3.0;

/// The watch follower's constants, as its source names them.
mod watch {
    pub const CORRIDOR_M: f64 = 50.0;
    pub const START_WINDOW_M: f64 = 50.0;
    pub const MOVING_M: f64 = 0.5;
    pub const START_COSINE: f64 = 0.5;
    pub const BEHIND_M: f64 = 50.0;
    pub const AHEAD_M: f64 = 250.0;
    pub const OFF_FIXES: u32 = 10;
    pub const STALL_M: f64 = 150.0;
    pub const REJOIN_S: f64 = 300.0;
    pub const FINISH_SHARE: f64 = 0.9;
    pub const END_M: f64 = 50.0;
    pub const SHOW_M: f64 = 100.0;
    pub const SLOWEST_MPS: f64 = 0.5;
}

/// One section as the watch holds it: the thinned line in metres from its first point, its gate
/// headings, and the directions with a time.
struct Guide {
    section: usize,
    lat0: f64,
    lon0: f64,
    east_per_degree: f64,
    xs: Vec<f64>,
    ys: Vec<f64>,
    along: Vec<f64>,
    length: f64,
    heads: [f64; 4],
    /// Whether a forward and a reverse pass may be followed.
    runs: [bool; 2],
}

impl Guide {
    fn local(&self, lat: f64, lon: f64) -> (f64, f64) {
        (
            (lon - self.lon0) * self.east_per_degree,
            (lat - self.lat0) * METRES_PER_DEGREE,
        )
    }
    fn count(&self) -> usize {
        self.xs.len()
    }
    fn at(&self, reverse: bool, k: usize) -> usize {
        if reverse { self.xs.len() - 1 - k } else { k }
    }
    fn x(&self, reverse: bool, k: usize) -> f64 {
        self.xs[self.at(reverse, k)]
    }
    fn y(&self, reverse: bool, k: usize) -> f64 {
        self.ys[self.at(reverse, k)]
    }
    fn along_at(&self, reverse: bool, k: usize) -> f64 {
        if reverse {
            self.length - self.along[self.at(reverse, k)]
        } else {
            self.along[k]
        }
    }
    fn start_gate(&self, reverse: bool) -> [f64; 4] {
        let h = self.heads;
        if reverse {
            [self.x(true, 0), self.y(true, 0), -h[2], -h[3]]
        } else {
            [self.x(false, 0), self.y(false, 0), h[0], h[1]]
        }
    }
    fn end_gate(&self, reverse: bool) -> [f64; 4] {
        let h = self.heads;
        let n = self.count() - 1;
        if reverse {
            [self.x(true, n), self.y(true, n), -h[0], -h[1]]
        } else {
            [self.x(false, n), self.y(false, n), h[2], h[3]]
        }
    }
    /// The nearest place between `low` and `high` metres along: metres along, metres away, segment.
    fn nearest(&self, reverse: bool, px: f64, py: f64, low_m: f64, high_m: f64) -> (f64, f64, usize) {
        let (mut best_distance, mut best_along, mut best_segment) = (-1.0, low_m, 0usize);
        let n = self.count();
        for k in 0..n.saturating_sub(1) {
            let (a0, a1) = (self.along_at(reverse, k), self.along_at(reverse, k + 1));
            if a1 < low_m {
                continue;
            }
            if a0 > high_m {
                break;
            }
            let (ax, ay) = (self.x(reverse, k), self.y(reverse, k));
            let (vx, vy) = (self.x(reverse, k + 1) - ax, self.y(reverse, k + 1) - ay);
            let span = a1 - a0;
            let length2 = vx * vx + vy * vy;
            let mut u = if length2 > 0.0 {
                ((px - ax) * vx + (py - ay) * vy) / length2
            } else {
                0.0
            };
            let low = if span > 0.0 && a0 < low_m { (low_m - a0) / span } else { 0.0 };
            let high = if span > 0.0 && a1 > high_m { (high_m - a0) / span } else { 1.0 };
            if u < low {
                u = low;
            }
            if u > high {
                u = high;
            }
            let d = (px - (ax + u * vx)).hypot(py - (ay + u * vy));
            if best_distance < 0.0 || d < best_distance {
                best_distance = d;
                best_along = a0 + u * span;
                best_segment = k;
            }
        }
        (
            best_along,
            if best_distance < 0.0 { 1.0e9 } else { best_distance },
            best_segment,
        )
    }
}

/// A guide over `line`, thinned as the engine's composer thins it: the point worst for shape in
/// metres, or for time in seconds times three, is added until the line is within tolerance and
/// has the points it owes. `clocks` holds a clock at every vertex for each direction followed.
fn thin_guide(
    section: usize,
    line: &[GpsPoint],
    heads: [f64; 4],
    clocks: &[Vec<f64>],
    runs: [bool; 2],
) -> Option<Guide> {
    let first = line.first()?;
    if line.len() < 2 {
        return None;
    }
    let east = METRES_PER_DEGREE * first.latitude.to_radians().cos();
    let metres: Vec<[f64; 2]> = line
        .iter()
        .map(|p| {
            [
                (p.longitude - first.longitude) * east,
                (p.latitude - first.latitude) * METRES_PER_DEGREE,
            ]
        })
        .collect();
    let mut along = vec![0.0; metres.len()];
    for i in 1..metres.len() {
        along[i] = along[i - 1] + metres_between(metres[i - 1], metres[i]);
    }
    let errors = |kept: &std::collections::BTreeSet<usize>| -> (Option<usize>, f64, f64) {
        let (mut worst, mut worst_score) = (None, -1.0_f64);
        let (mut max_shape, mut max_time) = (0.0_f64, 0.0_f64);
        let ordered: Vec<usize> = kept.iter().copied().collect();
        for pair in ordered.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            let span = along[b] - along[a];
            for i in a + 1..b {
                let (nearest, _) = nearest_metres(metres[i], metres[a], metres[b]);
                let shape = metres_between(metres[i], nearest);
                let fraction = if span > 0.0 { (along[i] - along[a]) / span } else { 0.0 };
                let time = clocks
                    .iter()
                    .map(|c| (c[i] - (c[a] + fraction * (c[b] - c[a]))).abs())
                    .fold(0.0_f64, f64::max);
                max_shape = max_shape.max(shape);
                max_time = max_time.max(time);
                let score = shape.max(time * GUIDE_SECONDS_WEIGHT);
                if score > worst_score {
                    worst_score = score;
                    worst = Some(i);
                }
            }
        }
        (worst, max_shape, max_time)
    };
    let mut kept: std::collections::BTreeSet<usize> = [0, line.len() - 1].into();
    loop {
        let (worst, shape, time) = errors(&kept);
        let satisfied = shape <= GUIDE_SHAPE_TOLERANCE_M && time <= GUIDE_TIME_TOLERANCE_S;
        let owed = kept.len() < GUIDE_MIN_POINTS || !satisfied;
        match worst {
            Some(i) if owed && kept.len() < GUIDE_MAX_POINTS => {
                kept.insert(i);
            }
            _ => break,
        }
    }
    let xs: Vec<f64> = kept.iter().map(|&i| metres[i][0]).collect();
    let ys: Vec<f64> = kept.iter().map(|&i| metres[i][1]).collect();
    let mut thinned = vec![0.0; xs.len()];
    for i in 1..xs.len() {
        thinned[i] = thinned[i - 1] + (xs[i] - xs[i - 1]).hypot(ys[i] - ys[i - 1]);
    }
    let length = *thinned.last()?;
    if length <= 0.0 {
        return None;
    }
    Some(Guide {
        section,
        lat0: first.latitude,
        lon0: first.longitude,
        east_per_degree: east,
        xs,
        ys,
        along: thinned,
        length,
        heads,
        runs,
    })
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum State {
    Idle,
    On,
    Off,
}

/// How one following ended.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Outcome {
    /// Finished, with the gate crossing's time on the activity clock.
    Finish(f64),
    /// Let go after waiting off the line.
    Drop,
    /// Still followed when the activity ended, out of reach of the end.
    Open,
}

/// One following from its start to its end.
#[derive(Clone, Copy, Debug)]
struct Episode {
    /// The place of the guide among the stored.
    guide: usize,
    reverse: bool,
    /// The section clock's start.
    start_at: f64,
    /// The fix that ended it.
    end_t: f64,
    outcome: Outcome,
    shown: bool,
}

struct Following {
    guide: usize,
    reverse: bool,
    state: State,
    start_at: f64,
    progress: f64,
    progress_at: f64,
    off_fixes: u32,
    stalled: f64,
    off_at: f64,
    left_at: f64,
    skipped: f64,
    shown: bool,
}

/// The watch's follower over the stored guides, of which only the loaded are followed.
struct WatchFollower<'a> {
    guides: &'a [Rc<Guide>],
    loaded: Vec<bool>,
    followings: Vec<Following>,
    prev: Option<(f64, f64, f64)>,
    episodes: Vec<Episode>,
}

fn slowest(speed: f64) -> f64 {
    speed.max(watch::SLOWEST_MPS)
}

impl<'a> WatchFollower<'a> {
    fn new(guides: &'a [Rc<Guide>]) -> Self {
        let mut followings = Vec::new();
        for (g, guide) in guides.iter().enumerate() {
            for reverse in [false, true] {
                if guide.runs[usize::from(reverse)] {
                    followings.push(Following {
                        guide: g,
                        reverse,
                        state: State::Idle,
                        start_at: 0.0,
                        progress: 0.0,
                        progress_at: 0.0,
                        off_fixes: 0,
                        stalled: 0.0,
                        off_at: 0.0,
                        left_at: 0.0,
                        skipped: 0.0,
                        shown: false,
                    });
                }
            }
        }
        Self {
            guides,
            loaded: vec![false; guides.len()],
            followings,
            prev: None,
            episodes: Vec::new(),
        }
    }

    /// A section is being followed, so the loaded sections are not swapped.
    fn busy(&self) -> bool {
        self.followings.iter().any(|f| f.state != State::Idle)
    }

    fn fix(&mut self, t: f64, lat: f64, lon: f64) {
        let (mut moved, mut dt) = (0.0, 0.0);
        if let Some((at, plat, plon)) = self.prev {
            dt = t - at;
            let east = METRES_PER_DEGREE * lat.to_radians().cos();
            moved = ((lon - plon) * east).hypot((lat - plat) * METRES_PER_DEGREE);
        }
        for i in 0..self.followings.len() {
            match self.followings[i].state {
                State::Idle => {
                    if self.loaded[self.followings[i].guide] {
                        self.try_start(i, t, lat, lon, moved, dt);
                    }
                }
                State::Off => self.rejoin(i, t, lat, lon, dt),
                State::On => self.advance(i, t, lat, lon, moved, dt),
            }
        }
        self.prev = Some((t, lat, lon));
    }

    /// The activity ended: a section within reach of its end finishes there, the rest are open.
    fn end(&mut self, t: f64) {
        for i in 0..self.followings.len() {
            if self.followings[i].state == State::Idle {
                continue;
            }
            if self.near_end(i) {
                let at = self.projected_end(i);
                self.close(i, Outcome::Finish(at), t);
            } else {
                self.close(i, Outcome::Open, t);
            }
        }
        self.prev = None;
    }

    fn try_start(&mut self, i: usize, t: f64, lat: f64, lon: f64, moved: f64, dt: f64) {
        let Some((prev_at, plat, plon)) = self.prev else {
            return;
        };
        if moved < watch::MOVING_M || dt <= 0.0 {
            return;
        }
        let guide = &self.guides[self.followings[i].guide];
        let reverse = self.followings[i].reverse;
        let gate = guide.start_gate(reverse);
        let here = guide.local(lat, lon);
        let (dx, dy) = (here.0 - gate[0], here.1 - gate[1]);
        let reach = watch::START_WINDOW_M + watch::CORRIDOR_M;
        if dx * dx + dy * dy > reach * reach {
            return;
        }
        let side = dx * gate[2] + dy * gate[3];
        if side <= 0.0 {
            return;
        }
        let near = guide.nearest(reverse, here.0, here.1, 0.0, watch::START_WINDOW_M);
        if near.1 > watch::CORRIDOR_M {
            return;
        }
        let before = guide.local(plat, plon);
        let (mx, my) = (here.0 - before.0, here.1 - before.1);
        let k = near.2;
        let (vx, vy) = (
            guide.x(reverse, k + 1) - guide.x(reverse, k),
            guide.y(reverse, k + 1) - guide.y(reverse, k),
        );
        let norms = mx.hypot(my) * vx.hypot(vy);
        if norms <= 0.0 || (mx * vx + my * vy) / norms < watch::START_COSINE {
            return;
        }
        let side_before = (before.0 - gate[0]) * gate[2] + (before.1 - gate[1]) * gate[3];
        let start_at = if side_before <= 0.0 {
            prev_at + dt * (-side_before / (side - side_before))
        } else {
            t - near.0 / slowest(moved / dt)
        };
        let f = &mut self.followings[i];
        f.state = State::On;
        f.start_at = start_at;
        f.progress = near.0;
        f.progress_at = t;
        f.off_fixes = 0;
        f.stalled = 0.0;
        f.skipped = 0.0;
        f.shown = false;
        self.seen(i);
    }

    fn advance(&mut self, i: usize, t: f64, lat: f64, lon: f64, moved: f64, dt: f64) {
        let guide = Rc::clone(&self.guides[self.followings[i].guide]);
        let reverse = self.followings[i].reverse;
        let here = guide.local(lat, lon);
        {
            let f = &mut self.followings[i];
            let behind = (f.progress - watch::BEHIND_M).max(0.0);
            let near = guide.nearest(reverse, here.0, here.1, behind, f.progress + watch::AHEAD_M);
            if near.1 > watch::CORRIDOR_M {
                f.off_fixes += 1;
            } else {
                f.off_fixes = 0;
            }
            if near.1 <= watch::CORRIDOR_M && near.0 > f.progress {
                f.progress = near.0;
                f.progress_at = t;
                f.stalled = 0.0;
            } else {
                f.stalled += moved;
            }
        }
        self.seen(i);
        if self.followings[i].progress >= watch::FINISH_SHARE * guide.length {
            let gate = guide.end_gate(reverse);
            let (dx, dy) = (here.0 - gate[0], here.1 - gate[1]);
            let side = dx * gate[2] + dy * gate[3];
            if side > 0.0 && dx.hypot(dy) <= watch::END_M {
                let mut finish_at = t;
                if let Some((prev_at, plat, plon)) = self.prev
                    && dt > 0.0
                {
                    let before = guide.local(plat, plon);
                    let side_before =
                        (before.0 - gate[0]) * gate[2] + (before.1 - gate[1]) * gate[3];
                    finish_at = if side_before <= 0.0 {
                        prev_at + dt * (-side_before / (side - side_before))
                    } else {
                        t - side / slowest(moved / dt)
                    };
                }
                self.close(i, Outcome::Finish(finish_at), t);
                return;
            }
        }
        if self.followings[i].off_fixes >= watch::OFF_FIXES
            || self.followings[i].stalled >= watch::STALL_M
        {
            if self.near_end(i) {
                let at = self.projected_end(i);
                self.close(i, Outcome::Finish(at), t);
                return;
            }
            let f = &mut self.followings[i];
            f.state = State::Off;
            f.off_at = t;
            f.left_at = f.progress;
        }
    }

    fn rejoin(&mut self, i: usize, t: f64, lat: f64, lon: f64, dt: f64) {
        if t - self.followings[i].off_at > watch::REJOIN_S {
            self.close(i, Outcome::Drop, t);
            return;
        }
        let guide = Rc::clone(&self.guides[self.followings[i].guide]);
        let f = &mut self.followings[i];
        let here = guide.local(lat, lon);
        let near = guide.nearest(f.reverse, here.0, here.1, f.left_at, guide.length);
        if near.1 > watch::CORRIDOR_M {
            return;
        }
        let skip = near.0 - f.progress;
        if skip > 0.0 {
            if f.skipped + skip > (1.0 - watch::FINISH_SHARE) * guide.length {
                return;
            }
            f.skipped += skip;
        }
        f.state = State::On;
        f.off_fixes = 0;
        f.stalled = 0.0;
        if near.0 > f.progress {
            f.progress = near.0;
        }
        f.progress_at = t;
        self.advance(i, t, lat, lon, 0.0, dt);
    }

    fn near_end(&self, i: usize) -> bool {
        let f = &self.followings[i];
        let length = self.guides[f.guide].length;
        f.progress >= watch::FINISH_SHARE * length && length - f.progress <= watch::END_M
    }

    fn projected_end(&self, i: usize) -> f64 {
        let f = &self.followings[i];
        let span = f.progress_at - f.start_at;
        let speed = if span > 0.0 { f.progress / span } else { watch::SLOWEST_MPS };
        f.progress_at + (self.guides[f.guide].length - f.progress) / slowest(speed)
    }

    fn close(&mut self, i: usize, outcome: Outcome, t: f64) {
        let f = &mut self.followings[i];
        self.episodes.push(Episode {
            guide: f.guide,
            reverse: f.reverse,
            start_at: f.start_at,
            end_t: t,
            outcome,
            shown: f.shown,
        });
        f.state = State::Idle;
        f.shown = false;
    }

    fn seen(&mut self, i: usize) {
        let f = &mut self.followings[i];
        let length = self.guides[f.guide].length;
        let owed = if length < 2.0 * watch::SHOW_M { length / 2.0 } else { watch::SHOW_M };
        if !f.shown && f.progress >= owed {
            f.shown = true;
        }
    }
}

/// How the watch chooses which of the stored sections it follows.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Load {
    /// The first of the stored in rank order: no place in it.
    Rank,
    /// The stored whose starts lie nearest.
    Nearest,
    /// The stored starting within this many metres, by rank, then the nearest of the rest.
    RankWithin(f64),
}

/// Which of the stored the watch loads at `here`. `stored` is in rank order.
fn choose_loaded(stored: &[Rc<Guide>], load: Load, most: usize, here: (f64, f64)) -> Vec<bool> {
    let away: Vec<f64> = stored
        .iter()
        .map(|g| haversine_distance_meters(here.0, here.1, g.lat0, g.lon0))
        .collect();
    let mut order: Vec<usize> = (0..stored.len()).collect();
    match load {
        Load::Rank => {}
        Load::Nearest => order.sort_by(|&a, &b| away[a].total_cmp(&away[b]).then(a.cmp(&b))),
        Load::RankWithin(reach) => order.sort_by(|&a, &b| {
            let (far_a, far_b) = (away[a] > reach, away[b] > reach);
            far_a.cmp(&far_b).then_with(|| {
                if far_a {
                    away[a].total_cmp(&away[b]).then(a.cmp(&b))
                } else {
                    a.cmp(&b)
                }
            })
        }),
    }
    let mut loaded = vec![false; stored.len()];
    for &g in order.iter().take(most) {
        loaded[g] = true;
    }
    loaded
}

/// What one replay gives: every following, and when each stored guide was loaded.
struct Replayed {
    episodes: Vec<Episode>,
    /// For each stored guide, the spans of the activity clock it was loaded for.
    loaded: Vec<Vec<(f64, f64)>>,
    reloads: usize,
}

/// Replays the fixes against the stored guides. The watch loads at its first fix, and with
/// `reload_m` again whenever it follows nothing and lies further than that from every loaded
/// start.
fn replay_watch(
    stored: &[Rc<Guide>],
    load: Load,
    most: usize,
    reload_m: Option<f64>,
    fixes: &[(GpsPoint, f64)],
) -> Replayed {
    let mut follower = WatchFollower::new(stored);
    let mut spans: Vec<Vec<(f64, f64)>> = vec![Vec::new(); stored.len()];
    let mut since = 0.0;
    let mut reloads = 0;
    let end = fixes.last().map_or(0.0, |(_, t)| *t);
    for (n, (p, t)) in fixes.iter().enumerate() {
        let here = (p.latitude, p.longitude);
        let swap = if n == 0 {
            true
        } else if let Some(reach) = reload_m {
            !follower.busy()
                && stored.iter().zip(&follower.loaded).all(|(g, held)| {
                    !held || haversine_distance_meters(here.0, here.1, g.lat0, g.lon0) > reach
                })
        } else {
            false
        };
        if swap {
            let next = choose_loaded(stored, load, most, here);
            if next != follower.loaded {
                for (g, held) in follower.loaded.iter().enumerate() {
                    if *held {
                        spans[g].push((since, *t));
                    }
                }
                reloads += usize::from(n > 0);
                follower.loaded = next;
                since = *t;
            }
        }
        follower.fix(*t, p.latitude, p.longitude);
    }
    follower.end(end);
    for (g, held) in follower.loaded.iter().enumerate() {
        if *held {
            spans[g].push((since, end + 1.0));
        }
    }
    Replayed {
        episodes: follower.episodes,
        loaded: spans,
        reloads,
    }
}

/// The sections of `ranked` the watch stores, as their places in it, in rank order: the tree's
/// area pick with its shares scaled to `cap`. At the shipped cap it is the tree's own pick.
fn pick_stored(ranked: &[Placed], areas: &[usize], cap: usize, made: &[bool]) -> Vec<usize> {
    let share = AREA_SHARE * cap / WATCH_SECTION_CAP;
    let shares_most = AREA_SHARES_MOST * cap / WATCH_SECTION_CAP;
    let mut taken = vec![false; ranked.len()];
    let mut held = 0;
    let take = |i: usize, taken: &mut Vec<bool>, held: &mut usize| -> bool {
        if taken[i] || !made[i] || *held >= cap {
            return false;
        }
        taken[i] = true;
        *held += 1;
        true
    };
    for (i, placed) in ranked.iter().enumerate() {
        if placed.always {
            take(i, &mut taken, &mut held);
        }
    }
    let mut shares = 0;
    for &area in areas.iter().skip(1) {
        let mut got = 0;
        for (i, placed) in ranked.iter().enumerate() {
            if got == share.min(shares_most - shares) {
                break;
            }
            if placed.area == Some(area) && take(i, &mut taken, &mut held) {
                got += 1;
            }
        }
        shares += got;
    }
    let first = areas.first().copied();
    for (i, placed) in ranked.iter().enumerate() {
        if first.is_some() && placed.area == first {
            take(i, &mut taken, &mut held);
        }
    }
    for i in 0..ranked.len() {
        take(i, &mut taken, &mut held);
    }
    (0..ranked.len()).filter(|&i| taken[i]).collect()
}

/// What the watch stores, before any load rule.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Stored {
    /// The first so many by rank, with no place in it: the rule before the area pick.
    Top(usize),
    /// The tree's area pick at this cap.
    Areas(usize),
    /// Every candidate.
    Every,
}

#[derive(Clone, Copy)]
struct Rule {
    label: &'static str,
    stored: Stored,
    load: Load,
    reload_m: Option<f64>,
}

const RULES: [Rule; 13] = [
    Rule { label: "rank only, no place (base line)", stored: Stored::Top(0), load: Load::Rank, reload_m: None },
    Rule { label: "the tree's area pick, all loaded", stored: Stored::Areas(0), load: Load::Rank, reload_m: None },
    Rule { label: "120 stored, nearest at first fix", stored: Stored::Areas(120), load: Load::Nearest, reload_m: None },
    Rule { label: "120 stored, nearest, again past 2 km", stored: Stored::Areas(120), load: Load::Nearest, reload_m: Some(2_000.0) },
    Rule { label: "120 stored, nearest, again past 5 km", stored: Stored::Areas(120), load: Load::Nearest, reload_m: Some(5_000.0) },
    Rule { label: "120 stored, rank within 10 km", stored: Stored::Areas(120), load: Load::RankWithin(10_000.0), reload_m: None },
    Rule { label: "120 stored, rank within 10 km, again past 5 km", stored: Stored::Areas(120), load: Load::RankWithin(10_000.0), reload_m: Some(5_000.0) },
    Rule { label: "120 stored, rank within 10 km, again past 2 km", stored: Stored::Areas(120), load: Load::RankWithin(10_000.0), reload_m: Some(2_000.0) },
    Rule { label: "120 stored, rank within 5 km", stored: Stored::Areas(120), load: Load::RankWithin(5_000.0), reload_m: None },
    Rule { label: "120 stored, rank within 5 km, again past 2 km", stored: Stored::Areas(120), load: Load::RankWithin(5_000.0), reload_m: Some(2_000.0) },
    Rule { label: "120 stored, rank only", stored: Stored::Areas(120), load: Load::Rank, reload_m: None },
    Rule { label: "every candidate stored, nearest at first fix", stored: Stored::Every, load: Load::Nearest, reload_m: None },
    Rule { label: "every candidate stored, rank within 10 km", stored: Stored::Every, load: Load::RankWithin(10_000.0), reload_m: None },
];

/// The numbers of sections loaded that every rule is run at.
const LOADS: [usize; 4] = [24, 40, 48, 64];

#[derive(Default, Clone)]
struct Held {
    trials: usize,
    candidates: usize,
    stored: usize,
    reloads: usize,
    known: usize,
    held: usize,
    found: usize,
    entries: usize,
    left_on_pass: usize,
    finish_uncovered: usize,
    finish_covered: usize,
    finish_untimed: usize,
    turned_off: usize,
    open: usize,
    open_on_pass: usize,
    time_err: Vec<f64>,
}

impl Held {
    fn add(&mut self, o: &Held) {
        self.trials += o.trials;
        self.candidates += o.candidates;
        self.stored += o.stored;
        self.reloads += o.reloads;
        self.known += o.known;
        self.held += o.held;
        self.found += o.found;
        self.entries += o.entries;
        self.left_on_pass += o.left_on_pass;
        self.finish_uncovered += o.finish_uncovered;
        self.finish_covered += o.finish_covered;
        self.finish_untimed += o.finish_untimed;
        self.turned_off += o.turned_off;
        self.open += o.open;
        self.open_on_pass += o.open_on_pass;
        self.time_err.extend(&o.time_err);
    }
    fn bar(&self) -> usize {
        self.left_on_pass + self.finish_uncovered
    }
}

/// One truth pass of the activity replayed: its section, direction, span on the clock and time.
struct Truth {
    section: usize,
    reverse: bool,
    window: (f64, f64),
    time: Option<f64>,
    /// An earlier pass in the family ran this direction, so a watch could hold it.
    known: bool,
}

/// Scores one replay against the engine's passes of the activity.
fn score(
    replayed: &Replayed,
    stored: &[Rc<Guide>],
    truth: &[Truth],
    covered: &mut dyn FnMut(usize, (f64, f64)) -> f64,
) -> Held {
    let mut out = Held::default();
    let mut used = vec![false; replayed.episodes.len()];
    let place: HashMap<usize, usize> = stored.iter().enumerate().map(|(g, s)| (s.section, g)).collect();
    for pass in truth.iter().filter(|p| p.known && p.time.is_some()) {
        out.known += 1;
        let Some(&g) = place.get(&pass.section) else {
            continue;
        };
        let held = stored[g].runs[usize::from(pass.reverse)]
            && replayed.loaded[g]
                .iter()
                .any(|span| span.0 <= pass.window.0 && pass.window.0 < span.1);
        if !held {
            continue;
        }
        out.held += 1;
        let span = (pass.window.1 - pass.window.0).max(1.0);
        for (e, episode) in replayed.episodes.iter().enumerate() {
            let Outcome::Finish(at) = episode.outcome else {
                continue;
            };
            if used[e] || episode.guide != g || episode.reverse != pass.reverse {
                continue;
            }
            let live = (episode.start_at, at);
            let shared = overlap(pass.window, live);
            if shared >= 0.5 * span && shared >= 0.5 * (live.1 - live.0).max(1.0) {
                used[e] = true;
                out.found += 1;
                if let Some(time) = pass.time {
                    out.time_err.push(at - episode.start_at - time);
                }
                break;
            }
        }
    }
    for (e, episode) in replayed.episodes.iter().enumerate() {
        if !episode.shown {
            continue;
        }
        out.entries += 1;
        if used[e] {
            continue;
        }
        let section = stored[episode.guide].section;
        let live = (
            episode.start_at,
            match episode.outcome {
                Outcome::Finish(at) => at,
                Outcome::Drop | Outcome::Open => episode.end_t,
            },
        );
        let on = |timed: bool| {
            truth.iter().any(|p| {
                p.section == section
                    && p.reverse == episode.reverse
                    && p.time.is_some() == timed
                    && overlap(p.window, live) > 0.0
            })
        };
        match episode.outcome {
            Outcome::Finish(_) => {
                if on(false) {
                    out.finish_untimed += 1;
                } else if covered(episode.guide, live) >= watch::FINISH_SHARE {
                    out.finish_covered += 1;
                } else {
                    out.finish_uncovered += 1;
                }
            }
            Outcome::Drop => {
                if on(true) {
                    out.left_on_pass += 1;
                } else {
                    out.turned_off += 1;
                }
            }
            Outcome::Open => {
                out.open += 1;
                out.open_on_pass += usize::from(on(true));
            }
        }
    }
    out
}

/// The catalogue as the replay reads it: each section's passes, and its gate headings.
struct Known {
    sections: Vec<Section>,
    heads: Vec<Option<[f64; 4]>>,
    times: Vec<Option<Vec<u32>>>,
}

fn load_known(c: &Corpus) -> Known {
    let catalogue = fold(c);
    let index: HashMap<&str, usize> =
        c.tracks.iter().enumerate().map(|(i, (id, _))| (id.as_str(), i)).collect();
    let times: Vec<Option<Vec<u32>>> = c
        .tracks
        .iter()
        .map(|(id, _)| c.seconds.get(id).map(|s| s.iter().map(|x| x.round() as u32).collect()))
        .collect();
    let mut sections = Vec::new();
    let mut heads = Vec::new();
    let (mut all, mut timed_count) = (0usize, 0usize);
    for s in &catalogue {
        let timing = SectionTiming::from_line(&s.polyline, s.distance_meters);
        let mut section = Section {
            polyline: s.polyline.clone(),
            passes: Vec::new(),
            touched: HashSet::new(),
            partials: Vec::new(),
            cells: HashSet::new(),
        };
        for p in &s.activity_portions {
            let Some(&a) = index.get(p.activity_id.as_str()) else {
                continue;
            };
            let direction = p.direction.as_str();
            let track = &c.tracks[a].1;
            let (first, end) = (p.start_index as usize, p.end_index as usize);
            if end == 0 || end > track.len() || first + 1 >= end || direction == "partial" {
                continue;
            }
            let timed = time_pass(
                times[a].as_deref(),
                Some(track),
                timing.as_ref(),
                &PassSpan {
                    direction,
                    start_index: p.start_index,
                    end_index: p.end_index,
                    distance_meters: p.distance_meters,
                },
            );
            all += 1;
            timed_count += usize::from(timed.time.is_some());
            section.passes.push(Pass {
                activity: a,
                reverse: direction == "reverse",
                start_index: first,
                end_index: end,
                time: timed.time,
                estimated: is_estimated(timed.projected_m),
            });
        }
        heads.push(timing.map(|t| t.headings()));
        sections.push(section);
    }
    println!(
        "\n== {}: {} activities, {} with a clock, {} sections, {} passes, {} timed by the engine",
        c.label,
        c.tracks.len(),
        c.seconds.len(),
        sections.len(),
        all,
        timed_count
    );
    Known { sections, heads, times }
}

/// The rows of one sport family: all its trials, those with over 50 candidates, and those
/// starting over 10 km from the family's activity before.
const GROUPS: [&str; 3] = ["all", "over 50 candidates", "start over 10 km from the one before"];

type ShippedTable = BTreeMap<(usize, usize, usize), Held>;

/// Replays every activity of the family against each rule at each load.
fn measure_shipped(c: &Corpus, known: &Known, sport: &str) -> ShippedTable {
    let family = crate::sport::family_of(sport);
    let in_family: Vec<bool> = c
        .tracks
        .iter()
        .map(|(id, _)| c.sports.get(id).is_some_and(|s| family.contains(&s.as_str())))
        .collect();
    let order: Vec<Option<i64>> = c.tracks.iter().map(|(id, _)| c.starts.get(id).copied()).collect();
    let mut dated: Vec<(i64, usize)> =
        order.iter().enumerate().filter_map(|(a, d)| d.map(|d| (d, a))).collect();
    dated.sort();
    let gap = tracematch::sections::Tunables::DEFAULT.cluster_gap_m;
    let mut clocks: HashMap<(usize, usize), Option<Rc<Vec<f64>>>> = HashMap::new();
    let mut guides: HashMap<(usize, Option<usize>, Option<usize>), Option<Rc<Guide>>> = HashMap::new();
    let mut out = ShippedTable::new();
    let mut disagreed = 0usize;

    for (a, (id, track)) in c.tracks.iter().enumerate() {
        let (Some(seconds), Some(now)) = (c.seconds.get(id), order[a]) else {
            continue;
        };
        if !in_family[a] || seconds.len() < 2 || seconds.len() != track.len() {
            continue;
        }
        // The candidates: sections with a timed pass in the family before this activity.
        let mut candidates = Vec::new();
        let mut best_of: HashMap<usize, [Option<usize>; 2]> = HashMap::new();
        for (si, s) in known.sections.iter().enumerate() {
            let earlier: Vec<(usize, &Pass)> = s
                .passes
                .iter()
                .enumerate()
                .filter(|(_, p)| {
                    p.activity != a
                        && in_family[p.activity]
                        && p.time.is_some()
                        && order[p.activity].is_some_and(|d| d < now)
                })
                .collect();
            let Some(last) = earlier.iter().filter_map(|(_, p)| order[p.activity]).max() else {
                continue;
            };
            let mut best = [None, None];
            for reverse in [false, true] {
                best[usize::from(reverse)] = earlier
                    .iter()
                    .filter(|(_, p)| p.reverse == reverse)
                    .min_by(|x, y| x.1.time.unwrap_or(f64::MAX).total_cmp(&y.1.time.unwrap_or(f64::MAX)))
                    .map(|(k, _)| *k);
            }
            best_of.insert(si, best);
            candidates.push(Candidate {
                id: format!("{si:06}"),
                runs: earlier.len() as u32,
                last_date: last,
            });
        }
        if candidates.is_empty() {
            continue;
        }
        let fixes = fixes_1hz(track, seconds);
        if fixes.is_empty() {
            continue;
        }
        let count = candidates.len();
        let ranked: Vec<usize> = rank(candidates, &HashMap::new(), now)
            .iter()
            .filter_map(|id| id.parse().ok())
            .collect();

        // Each candidate's guide, with the best earlier pass's clock in each direction run.
        let composed: Vec<Option<Rc<Guide>>> = ranked
            .iter()
            .map(|&si| {
                let best = best_of[&si];
                guides
                    .entry((si, best[0], best[1]))
                    .or_insert_with(|| {
                        let s = &known.sections[si];
                        let heads = known.heads[si]?;
                        let every: Vec<usize> = (0..s.polyline.len()).collect();
                        let mut runs = [false, false];
                        let mut held = Vec::new();
                        for reverse in [false, true] {
                            let Some(k) = best[usize::from(reverse)] else {
                                continue;
                            };
                            let clock = clocks
                                .entry((si, k))
                                .or_insert_with(|| {
                                    let p = &s.passes[k];
                                    let times = known.times[p.activity].as_deref()?;
                                    let track = &c.tracks[p.activity].1;
                                    let end = p.end_index.min(track.len()).min(times.len());
                                    if track.len() != times.len() || p.start_index >= end {
                                        return None;
                                    }
                                    pass_clock_at(
                                        &s.polyline,
                                        reverse,
                                        &track[p.start_index..end],
                                        &times[p.start_index..end],
                                        p.time?,
                                        &every,
                                    )
                                    .map(Rc::new)
                                })
                                .clone();
                            if let Some(clock) = clock {
                                runs[usize::from(reverse)] = true;
                                held.push((*clock).clone());
                            }
                        }
                        if held.is_empty() {
                            return None;
                        }
                        thin_guide(si, &s.polyline, heads, &held, runs).map(Rc::new)
                    })
                    .clone()
            })
            .collect();
        let made: Vec<bool> = composed.iter().map(Option::is_some).collect();

        // The areas, ordered as the engine orders them with no phone position: the one the
        // latest activity began in, then by the most recent run.
        let starts: Vec<(f64, f64)> = ranked
            .iter()
            .map(|&si| {
                let p = &known.sections[si].polyline[0];
                (p.latitude, p.longitude)
            })
            .collect();
        let area_of = linked_regions(&starts, gap);
        let mut latest: HashMap<usize, i64> = HashMap::new();
        for (k, &si) in ranked.iter().enumerate() {
            let last = known.sections[si]
                .passes
                .iter()
                .filter(|p| p.activity != a && in_family[p.activity] && p.time.is_some())
                .filter_map(|p| order[p.activity])
                .filter(|d| *d < now)
                .max()
                .unwrap_or(i64::MIN);
            let entry = latest.entry(area_of[k]).or_insert(i64::MIN);
            *entry = (*entry).max(last);
        }
        let mut areas: Vec<usize> = latest.keys().copied().collect();
        areas.sort_by(|x, y| latest[y].cmp(&latest[x]).then_with(|| x.cmp(y)));
        let before = dated.partition_point(|(d, _)| *d < now);
        let latest_start = dated[..before]
            .iter()
            .rev()
            .map(|(_, b)| *b)
            .find(|&b| {
                b != a && c.sports.get(&c.tracks[b].0).is_none_or(|s| !crate::sport::is_virtual(s))
            })
            .map(|b| (c.tracks[b].1[0].latitude, c.tracks[b].1[0].longitude));
        let first = latest_start.and_then(|point| {
            starts
                .iter()
                .zip(&area_of)
                .filter_map(|(s, area)| {
                    let metres = haversine_distance_meters(point.0, point.1, s.0, s.1);
                    (metres <= gap).then_some((metres, *area))
                })
                .min_by(|x, y| x.0.total_cmp(&y.0).then_with(|| x.1.cmp(&y.1)))
                .map(|(_, area)| area)
        });
        if let Some(first) = first {
            areas.retain(|&area| area != first);
            areas.insert(0, first);
        }
        let placed: Vec<Placed> = ranked
            .iter()
            .zip(&area_of)
            .map(|(si, area)| Placed {
                id: format!("{si:06}"),
                area: Some(*area),
                always: false,
            })
            .collect();
        // The harness's pick must be the tree's at the shipped cap.
        let ours = pick_stored(&placed, &areas, WATCH_SECTION_CAP, &made);
        let mut theirs: Vec<String> = pick_by_area(&placed, &areas, WATCH_SECTION_CAP, |id| {
            let k = placed.iter().position(|p| p.id == id)?;
            made[k].then(|| id.to_string())
        });
        theirs.sort();
        let mut ours_ids: Vec<String> = ours.iter().map(|&k| placed[k].id.clone()).collect();
        ours_ids.sort();
        disagreed += usize::from(ours_ids != theirs);

        // The engine's passes of this activity.
        let directions_known: HashSet<(usize, bool)> = best_of
            .iter()
            .flat_map(|(si, best)| {
                [false, true]
                    .into_iter()
                    .filter(|r| best[usize::from(*r)].is_some())
                    .map(|r| (*si, r))
                    .collect::<Vec<_>>()
            })
            .collect();
        let mut truth = Vec::new();
        for (si, s) in known.sections.iter().enumerate() {
            for p in s.passes.iter().filter(|p| p.activity == a) {
                truth.push(Truth {
                    section: si,
                    reverse: p.reverse,
                    window: (seconds[p.start_index], seconds[p.end_index - 1]),
                    time: p.time,
                    known: directions_known.contains(&(si, p.reverse)),
                });
            }
        }

        // Which rows this trial counts in.
        let previous = dated[..before].iter().rev().map(|(_, b)| *b).find(|&b| b != a && in_family[b]);
        let far = previous.is_some_and(|b| {
            let (p, q) = (&c.tracks[b].1[0], &track[0]);
            haversine_distance_meters(p.latitude, p.longitude, q.latitude, q.longitude) > 10_000.0
        });
        let groups = [true, count > 50, far];

        for (r, rule) in RULES.iter().enumerate() {
            for (l, &most) in LOADS.iter().enumerate() {
                let places: Vec<usize> = match rule.stored {
                    Stored::Top(_) => (0..ranked.len()).filter(|&k| made[k]).take(most).collect(),
                    // The tree's pick holds what it loads, so its cap moves with the load.
                    Stored::Areas(0) => pick_stored(&placed, &areas, most, &made),
                    Stored::Areas(cap) => pick_stored(&placed, &areas, cap, &made),
                    Stored::Every => (0..ranked.len()).filter(|&k| made[k]).collect(),
                };
                let stored: Vec<Rc<Guide>> =
                    places.iter().filter_map(|&k| composed[k].clone()).collect();
                let replayed = replay_watch(&stored, rule.load, most, rule.reload_m, &fixes);
                let mut covered = |g: usize, live: (f64, f64)| -> f64 {
                    let line = &known.sections[stored[g].section].polyline;
                    let frame = Frame::at(&line[0]);
                    let near: Vec<P> = fixes
                        .iter()
                        .filter(|(_, t)| *t >= live.0 - 1.0 && *t <= live.1 + 1.0)
                        .map(|(p, _)| frame.to(p))
                        .collect();
                    let within = line
                        .iter()
                        .filter(|v| {
                            let v = frame.to(v);
                            near.iter().any(|p| p.sub(v).len() <= watch::CORRIDOR_M)
                        })
                        .count();
                    within as f64 / line.len().max(1) as f64
                };
                let mut tally = score(&replayed, &stored, &truth, &mut covered);
                tally.trials = 1;
                tally.candidates = count;
                tally.stored = stored.len();
                tally.reloads = replayed.reloads;
                for (g, counted) in groups.iter().enumerate() {
                    if *counted {
                        out.entry((g, r, l)).or_default().add(&tally);
                    }
                }
            }
        }
    }
    if disagreed > 0 {
        println!("!! the harness's area pick differed from the tree's on {disagreed} trials");
    }
    out
}

fn print_shipped(label: &str, table: &ShippedTable) {
    for (g, group) in GROUPS.iter().enumerate() {
        let Some(any) = table.get(&(g, 0, 0)) else {
            continue;
        };
        println!(
            "\n{label}, {group}: {} trials, {:.1} candidates a trial",
            any.trials,
            any.candidates as f64 / any.trials.max(1) as f64
        );
        println!(
            "| Rule | Loaded | Stored a trial | Reloads | Passes known | Passes held | Found | Of held | Of known | Entries | Left on a whole pass | Finished, line not covered, no engine pass | Bar | Turned off | Open at stop | of those on a pass | Finished, covered, no pass | Finished on an untimed pass | Median time error |"
        );
        println!("|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|");
        for (r, rule) in RULES.iter().enumerate() {
            for (l, most) in LOADS.iter().enumerate() {
                let Some(t) = table.get(&(g, r, l)) else {
                    continue;
                };
                println!(
                    "| {} | {} | {:.1} | {} | {} | {} | {} | {:.1} % | {:.1} % | {} | {} | {} | {}, {:.1} % | {} | {} | {} | {} | {} | {:.1} s |",
                    rule.label,
                    most,
                    t.stored as f64 / t.trials.max(1) as f64,
                    t.reloads,
                    t.known,
                    t.held,
                    t.found,
                    pct(t.found, t.held),
                    pct(t.found, t.known),
                    t.entries,
                    t.left_on_pass,
                    t.finish_uncovered,
                    t.bar(),
                    pct(t.bar(), t.entries),
                    t.turned_off,
                    t.open,
                    t.open_on_pass,
                    t.finish_covered,
                    t.finish_untimed,
                    quantile_abs(&t.time_err, 0.5),
                );
            }
        }
    }
}

/// The watch's stored and loaded sections replayed over the library: `LF_SPORTS` takes "Run",
/// "Ride" or both, and `LF_CORPORA` "library", "public" or both.
#[test]
#[ignore = "needs the private corpus; run through measure/live-follow/run.sh"]
fn live_follow_shipped() {
    let which = std::env::var("LF_CORPORA").unwrap_or_else(|_| "library".to_string());
    let sports = std::env::var("LF_SPORTS").unwrap_or_else(|_| "Run,Ride".to_string());
    for sport in ["Run", "Ride"] {
        if !sports.contains(sport) {
            continue;
        }
        if which.contains("library") {
            match load_private("fullcorpus") {
                Some(c) => {
                    let known = load_known(&c);
                    print_shipped(&format!("Library, {sport} family"), &measure_shipped(&c, &known, sport));
                }
                None => println!("no private library on this machine"),
            }
        }
        if which.contains("public") {
            let mut total = ShippedTable::new();
            for c in load_public(env_f64("LF_PUBLIC_PEOPLE", 8.0) as usize) {
                let known = load_known(&c);
                for (key, tally) in measure_shipped(&c, &known, sport) {
                    total.entry(key).or_default().add(&tally);
                }
            }
            print_shipped(&format!("Public corpus pooled, {sport} family"), &total);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gp(x_m: f64, y_m: f64) -> GpsPoint {
        GpsPoint::new(y_m / METRES_PER_DEGREE, x_m / METRES_PER_DEGREE)
    }

    /// A straight line east, 1000 m, a point every 10 m.
    fn east_line() -> FieldLine {
        let pts: Vec<GpsPoint> = (0..=100).map(|i| gp(f64::from(i) * 10.0, 0.0)).collect();
        FieldLine::new(&pts, Thin::Whole, GateFrom::Line).unwrap()
    }

    /// A run at 5 m/s along the line, 200 m north of it for the seconds in `away`.
    fn run_with_detour(line: &FieldLine, cfg: &Rules, away: std::ops::Range<i32>) -> Vec<Event> {
        let mut follower = Follower::default();
        let mut events = Vec::new();
        for t in 0..=400 {
            let x = (f64::from(t) * 5.0).min(1000.0);
            let y = if away.contains(&t) { 200.0 } else { 0.0 };
            let p = line.frame.to(&gp(x, y));
            events.extend(follower.push(line, cfg, p, f64::from(t), None));
        }
        events
    }

    fn abandoned(events: &[Event]) -> bool {
        events.iter().any(|e| matches!(e, Event::Abandon { .. }))
    }

    #[test]
    fn a_run_that_leaves_for_ten_seconds_and_meets_the_line_50m_on_finishes() {
        let line = east_line();
        let events = run_with_detour(&line, &Rules::DEVICE, 60..70);
        assert_eq!(events.len(), 1, "{events:?}");
        match events[0] {
            Event::Finish {
                enter_t, exit_t, ..
            } => {
                assert!(enter_t.abs() < 2.0, "{enter_t}");
                assert!((exit_t - 200.0).abs() < 2.0, "{exit_t}");
            }
            Event::Abandon { .. } => panic!("abandoned: {events:?}"),
        }
    }

    #[test]
    fn a_return_that_skips_a_tenth_of_the_line_is_not_taken_back() {
        // Leaves at 300 m for two minutes and meets the line at 900 m: 600 m skipped.
        let line = east_line();
        let events = run_with_detour(&line, &Rules::DEVICE, 60..180);
        assert!(
            !events.iter().any(|e| matches!(e, Event::Finish { .. })),
            "{events:?}"
        );
        assert!(abandoned(&events), "{events:?}");
    }

    #[test]
    fn without_keeping_the_same_run_is_abandoned() {
        let line = east_line();
        let events = run_with_detour(&line, &Rules::DEFAULT, 60..180);
        assert!(abandoned(&events));
        assert!(!events.iter().any(|e| matches!(e, Event::Finish { .. })));
    }

    #[test]
    fn a_run_gone_for_longer_than_the_keep_is_abandoned() {
        let line = east_line();
        let cfg = Rules {
            keep_s: 60.0,
            ..Rules::DEVICE
        };
        let events = run_with_detour(&line, &cfg, 60..180);
        assert!(abandoned(&events));
        assert!(!events.iter().any(|e| matches!(e, Event::Finish { .. })));
    }

    fn section_with(passes: &[(usize, bool)]) -> Section {
        Section {
            polyline: Vec::new(),
            passes: passes
                .iter()
                .map(|(activity, reverse)| Pass {
                    activity: *activity,
                    reverse: *reverse,
                    start_index: 0,
                    end_index: 2,
                    time: Some(60.0),
                    estimated: false,
                })
                .collect(),
            touched: HashSet::new(),
            partials: Vec::new(),
            cells: HashSet::new(),
        }
    }

    #[test]
    fn a_section_first_passed_by_a_later_run_is_not_offered_to_an_earlier_one() {
        // Activity 0 is dated before 1. Section 0 was passed by both, section 1 only by 1.
        let sections = [
            section_with(&[(0, false), (1, false)]),
            section_with(&[(1, false)]),
        ];
        let order = [Some(100), Some(200)];
        assert!(lines_known_before(&sections, &order, 0).is_empty());
        assert_eq!(lines_known_before(&sections, &order, 1), vec![(0, false)]);
    }

    #[test]
    fn only_directions_already_run_are_offered_and_undated_runs_offer_nothing() {
        let sections = [section_with(&[(0, false), (1, true), (2, false)])];
        let order = [Some(100), Some(200), Some(300)];
        assert_eq!(lines_known_before(&sections, &order, 1), vec![(0, false)]);
        assert_eq!(
            lines_known_before(&sections, &order, 2),
            vec![(0, true), (0, false)]
        );
        let undated = [Some(100), None, Some(300)];
        assert!(lines_known_before(&sections, &undated, 1).is_empty());
        assert_eq!(lines_known_before(&sections, &undated, 2), vec![(0, false)]);
    }

    /// A guide along a line east of `x0_m`, `length_m` long, at `north_m`, run forwards only.
    fn east_guide(section: usize, x0_m: f64, north_m: f64, length_m: f64) -> Rc<Guide> {
        let line: Vec<GpsPoint> = (0..=(length_m / 10.0) as i32)
            .map(|i| gp(x0_m + f64::from(i) * 10.0, north_m))
            .collect();
        let clock: Vec<f64> = (0..line.len()).map(|i| i as f64 * 4.0).collect();
        Rc::new(
            thin_guide(section, &line, [1.0, 0.0, 1.0, 0.0], &[clock], [true, false]).unwrap(),
        )
    }

    /// A run east along `north_m` at 2.5 m/s from `from_m` to `to_m`, one fix a second.
    fn east_run(from_m: f64, to_m: f64, north_m: f64) -> Vec<(GpsPoint, f64)> {
        (0..=((to_m - from_m) / 2.5) as i32)
            .map(|i| (gp(from_m + f64::from(i) * 2.5, north_m), f64::from(i)))
            .collect()
    }

    #[test]
    fn the_watch_follower_times_a_line_run_end_to_end_from_gate_to_gate() {
        let stored = [east_guide(0, 0.0, 0.0, 1000.0)];
        assert!(stored[0].count() >= GUIDE_MIN_POINTS && stored[0].count() <= GUIDE_MAX_POINTS);
        let replayed = replay_watch(&stored, Load::Rank, 40, None, &east_run(-100.0, 1100.0, 5.0));
        assert_eq!(replayed.episodes.len(), 1);
        let episode = replayed.episodes[0];
        let Outcome::Finish(at) = episode.outcome else {
            panic!("the line was not finished: {episode:?}");
        };
        assert!(episode.shown);
        assert!((at - episode.start_at - 400.0).abs() < 1.0, "{episode:?}");
    }

    #[test]
    fn a_run_that_turns_off_the_line_for_good_is_let_go_and_a_line_not_loaded_is_never_started() {
        let stored = [east_guide(0, 0.0, 0.0, 1000.0), east_guide(1, 0.0, 400.0, 1000.0)];
        // Half the first line, then north across the second and on for ten minutes.
        let mut fixes = east_run(-100.0, 500.0, 0.0);
        let turned = fixes.len();
        for i in 1..=600 {
            fixes.push((gp(500.0, f64::from(i) * 2.5), (turned - 1 + i as usize) as f64));
        }
        let replayed = replay_watch(&stored, Load::Rank, 1, None, &fixes);
        assert_eq!(replayed.episodes.len(), 1);
        assert_eq!(replayed.episodes[0].guide, 0);
        assert_eq!(replayed.episodes[0].outcome, Outcome::Drop);
        assert!(replayed.loaded[1].is_empty());
    }

    #[test]
    fn nearest_loads_the_closest_starts_and_rank_within_reach_keeps_rank_before_distance() {
        // In rank order: 30 km east, 8 km east, 1 km east.
        let stored = [
            east_guide(0, 30_000.0, 0.0, 500.0),
            east_guide(1, 8_000.0, 0.0, 500.0),
            east_guide(2, 1_000.0, 0.0, 500.0),
        ];
        let here = (0.0, 0.0);
        assert_eq!(choose_loaded(&stored, Load::Rank, 1, here), [true, false, false]);
        assert_eq!(choose_loaded(&stored, Load::Nearest, 1, here), [false, false, true]);
        assert_eq!(
            choose_loaded(&stored, Load::RankWithin(10_000.0), 1, here),
            [false, true, false]
        );
        assert_eq!(
            choose_loaded(&stored, Load::RankWithin(500.0), 2, here),
            [false, true, true]
        );
    }

    #[test]
    fn a_run_that_moves_far_from_every_loaded_start_loads_again_and_follows_the_far_line() {
        let stored = [east_guide(0, 100.0, 0.0, 500.0), east_guide(1, 8_000.0, 0.0, 500.0)];
        let fixes = east_run(0.0, 9_000.0, 0.0);
        let once = replay_watch(&stored, Load::Nearest, 1, None, &fixes);
        assert_eq!(once.episodes.iter().map(|e| e.guide).collect::<Vec<_>>(), [0]);
        let again = replay_watch(&stored, Load::Nearest, 1, Some(2_000.0), &fixes);
        assert_eq!(again.episodes.iter().map(|e| e.guide).collect::<Vec<_>>(), [0, 1]);
        assert_eq!(again.reloads, 1);
        assert!(matches!(again.episodes[1].outcome, Outcome::Finish(_)));
    }

    #[test]
    fn the_scaled_pick_is_the_engines_own_at_the_shipped_cap() {
        // 60 sections ranked, every third in a second area, every seventh not composable.
        let placed: Vec<Placed> = (0..60)
            .map(|i| Placed { id: format!("{i:03}"), area: Some(usize::from(i % 3 == 0)), always: false })
            .collect();
        let made: Vec<bool> = (0..60).map(|i| i % 7 != 0).collect();
        for areas in [vec![0, 1], vec![1, 0]] {
            let ours: Vec<String> = pick_stored(&placed, &areas, WATCH_SECTION_CAP, &made)
                .into_iter()
                .map(|k| placed[k].id.clone())
                .collect();
            let mut theirs: Vec<String> = pick_by_area(&placed, &areas, WATCH_SECTION_CAP, |id| {
                made[id.parse::<usize>().unwrap()].then(|| id.to_string())
            });
            theirs.sort();
            assert_eq!(ours, theirs);
        }
    }
}
