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
                    c.seconds.insert(t.id.clone(), t.seconds.clone());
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
    let seconds: Vec<&[f64]> = c
        .tracks
        .iter()
        .map(|(id, _)| c.seconds.get(id).map_or(&[][..], |s| s.as_slice()))
        .collect();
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
                        on.hidden_since = None;
                        on.off = 0;
                        if along > on.progress {
                            on.progress = along;
                            on.seg = seg;
                            on.since_progress_m = 0.0;
                            on.last_progress_t = t;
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

    /// A run at 5 m/s along the line that is 200 m north of it from 60 s to 180 s.
    fn run_with_detour(line: &FieldLine, cfg: &Rules) -> Vec<Event> {
        let mut follower = Follower::default();
        let mut events = Vec::new();
        for t in 0..=210 {
            let x = (f64::from(t) * 5.0).min(1000.0);
            let y = if (60..180).contains(&t) { 200.0 } else { 0.0 };
            let p = line.frame.to(&gp(x, y));
            events.extend(follower.push(line, cfg, p, f64::from(t), None));
        }
        events
    }

    fn abandoned(events: &[Event]) -> bool {
        events.iter().any(|e| matches!(e, Event::Abandon { .. }))
    }

    #[test]
    fn a_run_that_leaves_for_two_minutes_and_returns_ahead_finishes() {
        let line = east_line();
        let events = run_with_detour(&line, &Rules::DEVICE);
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
    fn without_keeping_the_same_run_is_abandoned() {
        let line = east_line();
        let events = run_with_detour(&line, &Rules::DEFAULT);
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
        let events = run_with_detour(&line, &cfg);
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
}
