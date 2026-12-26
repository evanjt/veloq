//! The watch's section follower replayed over the made-up runs under `watch/garmin/follow`.
//!
//! Expected behaviour: the replay of the follower's rules (`watch/garmin/shared/Follow.mc`) over
//! each file's fixes gives the file's events, and each finish's section time is the time
//! `time_pass` gives the same fixes over the same section, within 2 seconds. The watch's own
//! tests read the same files, so its rules and the engine's timing cannot drift apart.
//! `VELOQ_REWRITE_FOLLOW=1` rewrites each file's events from the replay.

use serde_json::Value;

use crate::GpsPoint;
use crate::persistence::sections::lap_timing::{PassSpan, SectionTiming, time_pass};

const METRES_PER_DEGREE: f64 = 111_319.490_793;
const CORRIDOR_M: f64 = 50.0;
const START_WINDOW_M: f64 = 50.0;
const MOVING_M: f64 = 0.5;
const START_COSINE: f64 = 0.5;
const BEHIND_M: f64 = 50.0;
const AHEAD_M: f64 = 250.0;
const OFF_FIXES: u32 = 10;
const STALL_M: f64 = 150.0;
const REJOIN_S: f64 = 300.0;
const FINISH_SHARE: f64 = 0.9;
const END_M: f64 = 50.0;
const SHOW_M: f64 = 100.0;
const SWITCH_M: f64 = 50.0;
const SLOWEST_MPS: f64 = 0.5;
/// The most a finish's section time may differ from the engine's time for the same pass.
const ENGINE_TOLERANCE_S: f64 = 2.0;

fn follow_dir() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../watch/garmin/follow")
}

fn num(value: &Value) -> f64 {
    value.as_f64().expect("a number")
}

fn slowest(speed: f64) -> f64 {
    speed.max(SLOWEST_MPS)
}

struct Line {
    id: String,
    lat0: f64,
    lon0: f64,
    east_per_degree: f64,
    xs: Vec<f64>,
    ys: Vec<f64>,
    along: Vec<f64>,
    length: f64,
    heads: [f64; 4],
}

impl Line {
    fn local(&self, lat: f64, lon: f64) -> (f64, f64) {
        (
            (lon - self.lon0) * self.east_per_degree,
            (lat - self.lat0) * METRES_PER_DEGREE,
        )
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum State {
    Idle,
    On,
    Off,
}

struct Following {
    line: usize,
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

struct Nearest {
    along: f64,
    away: f64,
    segment: usize,
}

struct Event {
    kind: &'static str,
    id: String,
    reverse: bool,
    seconds: f64,
}

struct Replay {
    lines: Vec<Line>,
    followings: Vec<Following>,
    on_screen: Option<usize>,
    previous: Option<(f64, f64, f64)>,
    shown_finishes: usize,
    log: Vec<Event>,
}

impl Replay {
    fn new(sections: &[Value], origin: (f64, f64)) -> Self {
        let mut replay = Replay {
            lines: Vec::new(),
            followings: Vec::new(),
            on_screen: None,
            previous: None,
            shown_finishes: 0,
            log: Vec::new(),
        };
        for section in sections {
            let at = section["at"].as_array().unwrap();
            let (lat, lon) = degrees_at(origin, num(&at[0]), num(&at[1]));
            let points: Vec<f64> = section["p"].as_array().unwrap().iter().map(num).collect();
            let mut line = Line {
                id: section["id"].as_str().unwrap().to_string(),
                lat0: lat,
                lon0: lon,
                east_per_degree: METRES_PER_DEGREE * lat.to_radians().cos(),
                xs: Vec::new(),
                ys: Vec::new(),
                along: Vec::new(),
                length: 0.0,
                heads: [0.0; 4],
            };
            for pair in points.chunks(2) {
                if let Some(&last) = line.xs.last() {
                    line.length += (pair[0] - last).hypot(pair[1] - line.ys[line.ys.len() - 1]);
                }
                line.xs.push(pair[0]);
                line.ys.push(pair[1]);
                line.along.push(line.length);
            }
            for (slot, value) in line.heads.iter_mut().zip(section["h"].as_array().unwrap()) {
                *slot = num(value);
            }
            let index = replay.lines.len();
            for run in section["d"].as_array().unwrap() {
                let run = run.as_array().unwrap();
                if run.len() != 3 + line.xs.len() {
                    continue;
                }
                replay.followings.push(Following {
                    line: index,
                    reverse: num(&run[0]) != 0.0,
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
            replay.lines.push(line);
        }
        replay
    }

    fn at(&self, f: usize, k: usize) -> usize {
        let line = &self.lines[self.followings[f].line];
        if self.followings[f].reverse {
            line.xs.len() - 1 - k
        } else {
            k
        }
    }

    fn x(&self, f: usize, k: usize) -> f64 {
        self.lines[self.followings[f].line].xs[self.at(f, k)]
    }

    fn y(&self, f: usize, k: usize) -> f64 {
        self.lines[self.followings[f].line].ys[self.at(f, k)]
    }

    fn along(&self, f: usize, k: usize) -> f64 {
        let line = &self.lines[self.followings[f].line];
        if self.followings[f].reverse {
            line.length - line.along[self.at(f, k)]
        } else {
            line.along[k]
        }
    }

    fn count(&self, f: usize) -> usize {
        self.lines[self.followings[f].line].xs.len()
    }

    /// Entry gate `[east, north, heading east, heading north]` of the pass's direction.
    fn start_gate(&self, f: usize) -> [f64; 4] {
        let h = self.lines[self.followings[f].line].heads;
        if self.followings[f].reverse {
            [self.x(f, 0), self.y(f, 0), -h[2], -h[3]]
        } else {
            [self.x(f, 0), self.y(f, 0), h[0], h[1]]
        }
    }

    fn end_gate(&self, f: usize) -> [f64; 4] {
        let h = self.lines[self.followings[f].line].heads;
        let n = self.count(f) - 1;
        if self.followings[f].reverse {
            [self.x(f, n), self.y(f, n), -h[0], -h[1]]
        } else {
            [self.x(f, n), self.y(f, n), h[2], h[3]]
        }
    }

    fn length(&self, f: usize) -> f64 {
        self.lines[self.followings[f].line].length
    }

    fn left(&self, f: usize) -> f64 {
        self.length(f) - self.followings[f].progress
    }

    fn nearest(&self, f: usize, px: f64, py: f64, low_m: f64, high_m: f64) -> Nearest {
        let mut best: Option<f64> = None;
        let mut found = Nearest {
            along: low_m,
            away: 1e9,
            segment: 0,
        };
        for k in 0..self.count(f) - 1 {
            let a0 = self.along(f, k);
            let a1 = self.along(f, k + 1);
            if a1 < low_m {
                continue;
            }
            if a0 > high_m {
                break;
            }
            let (ax, ay) = (self.x(f, k), self.y(f, k));
            let (vx, vy) = (self.x(f, k + 1) - ax, self.y(f, k + 1) - ay);
            let span = a1 - a0;
            let length2 = vx * vx + vy * vy;
            let mut u = if length2 > 0.0 {
                ((px - ax) * vx + (py - ay) * vy) / length2
            } else {
                0.0
            };
            let low = if span > 0.0 && a0 < low_m {
                (low_m - a0) / span
            } else {
                0.0
            };
            let high = if span > 0.0 && a1 > high_m {
                (high_m - a0) / span
            } else {
                1.0
            };
            u = u.clamp(low, high);
            let d = (px - (ax + u * vx)).hypot(py - (ay + u * vy));
            if best.is_none_or(|b| d < b) {
                best = Some(d);
                found = Nearest {
                    along: a0 + u * span,
                    away: d,
                    segment: k,
                };
            }
        }
        found
    }

    fn note(&mut self, kind: &'static str, f: usize, seconds: f64) {
        let id = self.lines[self.followings[f].line].id.clone();
        let reverse = self.followings[f].reverse;
        self.log.push(Event {
            kind,
            id,
            reverse,
            seconds,
        });
    }

    fn fix(&mut self, t: f64, lat: f64, lon: f64) {
        let (mut moved, mut dt) = (0.0, 0.0);
        if let Some((at, plat, plon)) = self.previous {
            dt = t - at;
            let east = METRES_PER_DEGREE * lat.to_radians().cos();
            moved = ((lon - plon) * east).hypot((lat - plat) * METRES_PER_DEGREE);
        }
        for f in 0..self.followings.len() {
            match self.followings[f].state {
                State::Idle => self.try_start(f, t, lat, lon, moved, dt),
                State::Off => self.rejoin(f, t, lat, lon, dt),
                State::On => self.advance(f, t, lat, lon, moved, dt),
            }
        }
        self.previous = Some((t, lat, lon));
        self.choose();
    }

    fn end(&mut self, t: f64) {
        for f in 0..self.followings.len() {
            if self.followings[f].state == State::Idle {
                continue;
            }
            if self.near_end(f) {
                let at = self.projected_end(f);
                self.finish(f, at, t);
            } else {
                self.drop_following(f, t);
            }
        }
        self.previous = None;
        self.choose();
    }

    fn try_start(&mut self, f: usize, t: f64, lat: f64, lon: f64, moved: f64, dt: f64) {
        let Some((previous_at, plat, plon)) = self.previous else {
            return;
        };
        if moved < MOVING_M || dt <= 0.0 {
            return;
        }
        let gate = self.start_gate(f);
        let line = &self.lines[self.followings[f].line];
        let here = line.local(lat, lon);
        let before = line.local(plat, plon);
        let (dx, dy) = (here.0 - gate[0], here.1 - gate[1]);
        let reach = START_WINDOW_M + CORRIDOR_M;
        if dx * dx + dy * dy > reach * reach {
            return;
        }
        let side = dx * gate[2] + dy * gate[3];
        if side <= 0.0 {
            return;
        }
        let near = self.nearest(f, here.0, here.1, 0.0, START_WINDOW_M);
        if near.away > CORRIDOR_M {
            return;
        }
        let (mx, my) = (here.0 - before.0, here.1 - before.1);
        let k = near.segment;
        let (vx, vy) = (
            self.x(f, k + 1) - self.x(f, k),
            self.y(f, k + 1) - self.y(f, k),
        );
        let norms = mx.hypot(my) * vx.hypot(vy);
        if norms <= 0.0 || (mx * vx + my * vy) / norms < START_COSINE {
            return;
        }
        let side_before = (before.0 - gate[0]) * gate[2] + (before.1 - gate[1]) * gate[3];
        let start_at = if side_before <= 0.0 {
            previous_at + dt * (-side_before / (side - side_before))
        } else {
            t - near.along / slowest(moved / dt)
        };
        let following = &mut self.followings[f];
        following.state = State::On;
        following.start_at = start_at;
        following.progress = near.along;
        following.progress_at = t;
        following.off_fixes = 0;
        following.stalled = 0.0;
        following.skipped = 0.0;
        following.shown = false;
        self.note("start", f, start_at);
        self.seen(f);
    }

    fn advance(&mut self, f: usize, t: f64, lat: f64, lon: f64, moved: f64, dt: f64) {
        let line = &self.lines[self.followings[f].line];
        let here = line.local(lat, lon);
        let before = self.previous.map(|(_, plat, plon)| line.local(plat, plon));
        let behind = self.followings[f].progress - BEHIND_M;
        let near = self.nearest(
            f,
            here.0,
            here.1,
            behind.max(0.0),
            self.followings[f].progress + AHEAD_M,
        );
        let following = &mut self.followings[f];
        if near.away > CORRIDOR_M {
            following.off_fixes += 1;
        } else {
            following.off_fixes = 0;
        }
        if near.away <= CORRIDOR_M && near.along > following.progress {
            following.progress = near.along;
            following.progress_at = t;
            following.stalled = 0.0;
        } else {
            following.stalled += moved;
        }
        self.seen(f);
        if self.followings[f].progress >= FINISH_SHARE * self.length(f) {
            let gate = self.end_gate(f);
            let (dx, dy) = (here.0 - gate[0], here.1 - gate[1]);
            let side = dx * gate[2] + dy * gate[3];
            if side > 0.0 && dx.hypot(dy) <= END_M {
                let mut finish_at = t;
                if let (Some((previous_at, _, _)), Some(before)) = (self.previous, before)
                    && dt > 0.0
                {
                    let side_before =
                        (before.0 - gate[0]) * gate[2] + (before.1 - gate[1]) * gate[3];
                    finish_at = if side_before <= 0.0 {
                        previous_at + dt * (-side_before / (side - side_before))
                    } else {
                        t - side / slowest(moved / dt)
                    };
                }
                self.finish(f, finish_at, t);
                return;
            }
        }
        let following = &self.followings[f];
        if following.off_fixes >= OFF_FIXES || following.stalled >= STALL_M {
            if self.near_end(f) {
                let at = self.projected_end(f);
                self.finish(f, at, t);
                return;
            }
            let following = &mut self.followings[f];
            following.state = State::Off;
            following.off_at = t;
            following.left_at = following.progress;
            self.note("off", f, t);
        }
    }

    fn rejoin(&mut self, f: usize, t: f64, lat: f64, lon: f64, dt: f64) {
        if t - self.followings[f].off_at > REJOIN_S {
            self.drop_following(f, t);
            return;
        }
        let here = self.lines[self.followings[f].line].local(lat, lon);
        let near = self.nearest(
            f,
            here.0,
            here.1,
            self.followings[f].left_at,
            self.length(f),
        );
        if near.away > CORRIDOR_M {
            return;
        }
        let skip = near.along - self.followings[f].progress;
        if skip > 0.0 {
            if self.followings[f].skipped + skip > (1.0 - FINISH_SHARE) * self.length(f) {
                return;
            }
            self.followings[f].skipped += skip;
        }
        let following = &mut self.followings[f];
        following.state = State::On;
        following.off_fixes = 0;
        following.stalled = 0.0;
        if near.along > following.progress {
            following.progress = near.along;
        }
        following.progress_at = t;
        self.note("back", f, t);
        self.advance(f, t, lat, lon, 0.0, dt);
    }

    fn near_end(&self, f: usize) -> bool {
        self.followings[f].progress >= FINISH_SHARE * self.length(f) && self.left(f) <= END_M
    }

    fn projected_end(&self, f: usize) -> f64 {
        let following = &self.followings[f];
        let span = following.progress_at - following.start_at;
        let speed = if span > 0.0 {
            following.progress / span
        } else {
            SLOWEST_MPS
        };
        following.progress_at + self.left(f) / slowest(speed)
    }

    fn finish(&mut self, f: usize, finish_at: f64, _t: f64) {
        let time = finish_at - self.followings[f].start_at;
        self.note("finish", f, time);
        if self.followings[f].shown {
            self.shown_finishes += 1;
        }
        self.followings[f].state = State::Idle;
        self.followings[f].shown = false;
    }

    fn drop_following(&mut self, f: usize, t: f64) {
        self.note("drop", f, t);
        self.followings[f].state = State::Idle;
        self.followings[f].shown = false;
    }

    fn seen(&mut self, f: usize) {
        let length = self.length(f);
        let shown_from = if length < 2.0 * SHOW_M {
            length / 2.0
        } else {
            SHOW_M
        };
        if !self.followings[f].shown && self.followings[f].progress >= shown_from {
            self.followings[f].shown = true;
        }
    }

    /// The one section on screen: least ground left, swapped only for one with `SWITCH_M` less.
    fn choose(&mut self) {
        let mut held = self
            .on_screen
            .filter(|&f| self.followings[f].state != State::Idle && self.followings[f].shown);
        let mut nearest: Option<usize> = None;
        for f in 0..self.followings.len() {
            let following = &self.followings[f];
            if following.state == State::Idle || !following.shown {
                continue;
            }
            if nearest.is_none_or(|n| self.left(f) < self.left(n)) {
                nearest = Some(f);
            }
        }
        if held.is_none()
            || nearest.is_some_and(|n| self.left(n) <= self.left(held.unwrap()) - SWITCH_M)
        {
            held = nearest;
        }
        self.on_screen = held;
    }
}

fn degrees_at(origin: (f64, f64), east: f64, north: f64) -> (f64, f64) {
    (
        origin.0 + north / METRES_PER_DEGREE,
        origin.1 + east / (METRES_PER_DEGREE * origin.0.to_radians().cos()),
    )
}

fn nearest_fix(track: &[GpsPoint], to: &GpsPoint) -> usize {
    let distance = |p: &GpsPoint| {
        let east =
            (p.longitude - to.longitude) * METRES_PER_DEGREE * to.latitude.to_radians().cos();
        let north = (p.latitude - to.latitude) * METRES_PER_DEGREE;
        east.hypot(north)
    };
    (0..track.len())
        .min_by(|&a, &b| distance(&track[a]).total_cmp(&distance(&track[b])))
        .unwrap()
}

/// The engine's time for the run's pass over one section, cut at the fixes nearest its two
/// ends as the matcher's trim does.
fn engine_time(
    section: &Value,
    origin: (f64, f64),
    track: &[GpsPoint],
    times: &[u32],
    reverse: bool,
) -> Option<f64> {
    let at = section["at"].as_array().unwrap();
    let mut line = Vec::new();
    let mut length = 0.0;
    let mut last: Option<(f64, f64)> = None;
    for pair in section["p"].as_array().unwrap().chunks(2) {
        let (east, north) = (num(&pair[0]), num(&pair[1]));
        if let Some((e, n)) = last {
            length += (east - e).hypot(north - n);
        }
        last = Some((east, north));
        let (lat, lon) = degrees_at(origin, num(&at[0]) + east, num(&at[1]) + north);
        line.push(GpsPoint::new(lat, lon));
    }
    let timing = SectionTiming::from_line(&line, length)?;
    let (entry, exit) = if reverse {
        (line.last().unwrap(), line.first().unwrap())
    } else {
        (line.first().unwrap(), line.last().unwrap())
    };
    let first = nearest_fix(track, entry);
    let last = nearest_fix(track, exit);
    let direction = if reverse { "reverse" } else { "same" };
    time_pass(
        Some(times),
        Some(track),
        Some(&timing),
        &PassSpan {
            direction,
            start_index: first as u32,
            end_index: last as u32 + 1,
            distance_meters: length,
        },
    )
    .time
}

fn event_json(event: &Event) -> Value {
    let seconds = if matches!(event.kind, "start" | "finish") {
        serde_json::json!((event.seconds * 10.0).round() / 10.0)
    } else {
        serde_json::json!(-1)
    };
    serde_json::json!([event.kind, event.id, u8::from(event.reverse), seconds])
}

/// Expected behaviour: each file's events equal the replay of the follower's rules over its
/// fixes, and each finish's time is the engine's `time_pass` for the same pass within 2 s.
#[test]
fn the_watch_follower_replays_to_its_files_and_the_engines_times() {
    let rewrite = std::env::var_os("VELOQ_REWRITE_FOLLOW").is_some();
    let mut names: Vec<_> = std::fs::read_dir(follow_dir())
        .unwrap()
        .filter_map(|entry| {
            let path = entry.unwrap().path();
            (path.extension()? == "json").then_some(path)
        })
        .collect();
    names.sort();
    assert!(!names.is_empty(), "no follow files found");
    for path in names {
        let text = std::fs::read_to_string(&path).unwrap();
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let data: Value = serde_json::from_str(&text).unwrap();
        let origin = (num(&data["origin"][0]), num(&data["origin"][1]));
        let sections = data["sections"].as_array().unwrap();
        let mut replay = Replay::new(sections, origin);
        let mut track = Vec::new();
        let mut times = Vec::new();
        let mut last_second = 0.0;
        for fix in data["fixes"].as_array().unwrap().chunks(3) {
            let (t, east, north) = (num(&fix[0]), num(&fix[1]), num(&fix[2]));
            let (lat, lon) = degrees_at(origin, east, north);
            replay.fix(t, lat, lon);
            track.push(GpsPoint::new(lat, lon));
            times.push(t as u32);
            last_second = t;
        }
        replay.end(last_second);

        let replayed: Vec<Value> = replay.log.iter().map(event_json).collect();
        if rewrite {
            let cut = text.find(",\"events\":").expect("an events key");
            let events = serde_json::to_string(&replayed).unwrap();
            std::fs::write(
                &path,
                format!("{}{}{}}}\n", &text[..cut], ",\"events\":", events),
            )
            .unwrap();
        } else {
            assert_eq!(
                Value::Array(replayed),
                data["events"],
                "{name} replays to other events: run with VELOQ_REWRITE_FOLLOW=1"
            );
        }

        let mut finishes = 0;
        for event in replay.log.iter().filter(|e| e.kind == "finish") {
            finishes += 1;
            let section = sections
                .iter()
                .find(|s| s["id"].as_str() == Some(&event.id))
                .unwrap();
            let engine = engine_time(section, origin, &track, &times, event.reverse)
                .unwrap_or_else(|| panic!("{name}: the engine cannot time {}", event.id));
            assert!(
                (engine - event.seconds).abs() <= ENGINE_TOLERANCE_S,
                "{name}: {} finishes in {:.1} s on the watch, {engine:.1} s in the engine",
                event.id,
                event.seconds
            );
        }
        assert_eq!(
            replay.shown_finishes, finishes,
            "{name}: a finish went unshown"
        );
    }
}
