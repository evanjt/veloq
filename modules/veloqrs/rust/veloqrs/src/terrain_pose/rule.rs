//! The rule that chooses one 3D bearing and pitch for an activity.
//!
//! It samples the full track at equal distance, drapes the samples on the
//! [grid](super::grid::Grid), and tries every candidate pose on the frames of
//! the window's [class](WindowClass): for a sheet window the feed card and the
//! activity page with its sheet at Half and at Peek, for a panel window the
//! card and the page beside the side panel. Each candidate is fitted exactly to
//! the frame's clear area, judged for how much of the line the ground hides and
//! whether the eye clears the ground, and scored on the line it draws and on
//! the climb drawn upward. The pose with the best weighted sum over the frames
//! wins, ties to the lowest bearing and then the lowest pitch.
//!
//! The rule reads nothing but the grid, the track's positions and the class:
//! never the track's own altitude, never what a map has loaded and never the
//! device's window. So one track on one grid in one class always gives one
//! pose, on every device.

use super::grid::Grid;

/// Samples taken along the track.
const SAMPLES: usize = 120;

/// The samples are taken from this many points at equal distance along the
/// track, by nearest index, as the measured rule takes them.
const TRACK_POINTS: usize = 300;

/// Bearings tried, in degrees: 0 to 350 by 10.
const BEARINGS: [f64; 36] = {
    let mut out = [0.0; 36];
    let mut i = 0;
    while i < 36 {
        out[i] = (i * 10) as f64;
        i += 1;
    }
    out
};

/// Pitches tried, in degrees from straight down: 30 to 60 by 5.
const PITCHES: [f64; 7] = [30.0, 35.0, 40.0, 45.0, 50.0, 55.0, 60.0];

/// The share of samples that must stay unhidden for a pose to qualify.
pub(crate) const FLOOR: f64 = 0.98;

/// How far, in drawn metres, the ground must rise over a sight line to hide
/// the sample.
const CLEARANCE: f64 = 3.0;

/// A sight line is read at the squares of 1/16 to 15/16 of its reach, so the
/// steps are densest by the sample.
const SIGHT_STEPS: usize = 16;

/// The eye's height over the ground under it must be at least this share of
/// its height over the line's mean.
const EYE_CLEAR: f64 = 0.25;

/// The weight of the climb drawn upward against the line drawn, and the
/// offset that keeps a flat drawing's score finite.
const LIFT_WEIGHT: f64 = 0.75;
const LIFT_OFFSET: f64 = 0.05;

/// What a pose under the floor scores, before its unhidden share: below any
/// pose that clears it, so it wins only when none does.
const UNDER_FLOOR: f64 = -50.0;

/// The map's vertical field of view, in radians, and the focal length over
/// the view's height that follows from it.
const FIELD_OF_VIEW: f64 = 0.643_501_108_793_284_4;

/// The end marker's radius, in dp: a fit keeps the line this far inside the
/// clear area so the marker drawn on its end is not cut.
const MARKER_RADIUS: f64 = 8.5 * 0.75;

/// One frame a pose is fitted to: the view's height and the part of it
/// nothing covers, `[left, top, right, bottom]`, in dp.
///
/// Measured on one handset. Every score is a ratio to the frame's own size, so
/// only the proportions count, and they belong to [`POSE_RULE_VERSION`].
///
/// [`POSE_RULE_VERSION`]: super::POSE_RULE_VERSION
#[derive(Debug, Clone, Copy)]
pub(crate) struct Frame {
    height: f64,
    clear: [f64; 4],
}

/// The measured window, in dp.
const WINDOW_WIDTH: f64 = 1_440.0 / 3.5;
const WINDOW_HEIGHT: f64 = 3_168.0 / 3.5;
/// The header over the page's map, and the column of map controls on its right.
const PAGE_HEADER: f64 = 45.71 + 56.0;
const CONTROL_COLUMN: f64 = 64.0;

/// Which frames a window shows the activity in. A window that docks the data as a side panel
/// and is taller than it is wide leaves the page a tall, narrow clear area beside a card as wide
/// as the window, and a pose picked for a phone draws far less line there. Every other window,
/// a landscape one with the panel included, is served by the phone's frames.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize, uniffi::Enum,
)]
#[serde(rename_all = "camelCase")]
pub enum WindowClass {
    /// The card, the page with its sheet at Half and the page at Peek, on the measured phone.
    Sheet,
    /// The card and the page beside the side panel, on a reference window of 800 by 1280 dp.
    Panel,
}

impl WindowClass {
    /// The name the class is stored under.
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Sheet => "sheet",
            Self::Panel => "panel",
        }
    }
}

/// The reference window of the panel class, in dp, with the safe area above its map.
const PANEL_WINDOW_WIDTH: f64 = 800.0;
const PANEL_WINDOW_HEIGHT: f64 = 1_280.0;
const PANEL_TOP_INSET: f64 = 24.0;
/// The width of the side panel the reference window docks: 40 % of the window, held between
/// 360 and 400 dp.
const PANEL_WIDTH: f64 = 360.0;
/// The header bar over the page's map.
const PANEL_HEADER_BAR: f64 = 56.0;

/// The card, the page at Half and the page at Peek, each with the weight its score counts for.
const SHEET_FRAMES: [(Frame, f64); 3] = [
    (
        Frame {
            height: 240.0,
            clear: [12.0, 52.0, WINDOW_WIDTH - 12.0, 240.0 - 78.0],
        },
        1.0,
    ),
    (
        Frame {
            height: WINDOW_HEIGHT,
            clear: [
                0.0,
                PAGE_HEADER,
                WINDOW_WIDTH - CONTROL_COLUMN,
                WINDOW_HEIGHT * 0.35,
            ],
        },
        1.0,
    ),
    (
        Frame {
            height: WINDOW_HEIGHT,
            clear: [
                0.0,
                PAGE_HEADER,
                WINDOW_WIDTH - CONTROL_COLUMN,
                WINDOW_HEIGHT - 150.0 - 16.2,
            ],
        },
        1.0,
    ),
];

/// The card and the page beside the panel. The page counts twice, so it keeps the two-to-one
/// weight it has against the card in the sheet frames.
const PANEL_FRAMES: [(Frame, f64); 2] = [
    (
        Frame {
            height: 240.0,
            clear: [12.0, 52.0, PANEL_WINDOW_WIDTH - 12.0, 240.0 - 78.0],
        },
        1.0,
    ),
    (
        Frame {
            height: PANEL_WINDOW_HEIGHT,
            clear: [
                PANEL_WIDTH,
                PANEL_TOP_INSET + PANEL_HEADER_BAR,
                PANEL_WINDOW_WIDTH - CONTROL_COLUMN,
                PANEL_WINDOW_HEIGHT,
            ],
        },
        2.0,
    ),
];

/// The frames a class is picked over, card first, each with its weight.
pub(crate) fn frames(class: WindowClass) -> &'static [(Frame, f64)] {
    match class {
        WindowClass::Sheet => &SHEET_FRAMES,
        WindowClass::Panel => &PANEL_FRAMES,
    }
}

/// A bearing and a pitch, in degrees.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Pose {
    pub(crate) bearing: f64,
    pub(crate) pitch: f64,
}

/// The work one run did, counted so a test can hold it to a bound rather than
/// to a timing.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Work {
    pub(crate) fits: u64,
    pub(crate) reads: u64,
}

/// A point in drawn metres: east, north, up.
type Point = [f64; 3];

/// A camera as the map projects: an eye, the rows right, up and forward, the
/// point the optical axis meets the screen at and the focal length, in dp.
struct Camera {
    eye: Point,
    axes: [Point; 3],
    principal: (f64, f64),
    focal: f64,
}

fn dot(a: &Point, b: &Point) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn axes(pose: Pose) -> [Point; 3] {
    let (sb, cb) = pose.bearing.to_radians().sin_cos();
    let (st, ct) = pose.pitch.to_radians().sin_cos();
    [
        [cb, -sb, 0.0],
        [sb * ct, cb * ct, st],
        [sb * st, cb * st, -ct],
    ]
}

impl Camera {
    /// Screen x and y in dp, or none behind the eye.
    fn project(&self, p: &Point) -> Option<(f64, f64)> {
        let d = [p[0] - self.eye[0], p[1] - self.eye[1], p[2] - self.eye[2]];
        let depth = dot(&self.axes[2], &d);
        (depth > 1e-6).then(|| {
            (
                self.principal.0 + dot(&self.axes[0], &d) / depth * self.focal,
                self.principal.1 - dot(&self.axes[1], &d) / depth * self.focal,
            )
        })
    }
}

/// The closest camera at `pose` whose projection of `points` lies inside the
/// frame's clear area less the marker radius, centred on the axis with room
/// to spare. Exact, with no iteration.
fn fit(frame: &Frame, pose: Pose, points: &[Point], work: &mut Work) -> Camera {
    work.fits += 1;
    let [l, t, r, b] = frame.clear;
    let rect = [
        l + MARKER_RADIUS,
        t + MARKER_RADIUS,
        r - MARKER_RADIUS,
        b - MARKER_RADIUS,
    ];
    let principal = (
        f64::midpoint(rect[0], rect[2]),
        f64::midpoint(rect[1], rect[3]),
    );
    let focal = 0.5 / (FIELD_OF_VIEW / 2.0).tan() * frame.height;
    let axes = axes(pose);
    let left = (rect[0] - principal.0) / focal;
    let right = (rect[2] - principal.0) / focal;
    let low = (principal.1 - rect[3]) / focal;
    let high = (principal.1 - rect[1]) / focal;
    let (mut a, mut bb, mut c, mut e) = (f64::MIN, f64::MAX, f64::MIN, f64::MAX);
    for p in points {
        let (x, u, d) = (dot(&axes[0], p), dot(&axes[1], p), dot(&axes[2], p));
        a = a.max(x - right * d);
        bb = bb.min(x - left * d);
        c = c.max(u - high * d);
        e = e.min(u - low * d);
    }
    let depth = ((bb - a) / (right - left)).min((e - c) / (high - low));
    let x = f64::midpoint(a + right * depth, bb + left * depth);
    let u = f64::midpoint(c + high * depth, e + low * depth);
    let eye = std::array::from_fn(|k| axes[0][k] * x + axes[1][k] * u + axes[2][k] * depth);
    Camera {
        eye,
        axes,
        principal,
        focal,
    }
}

/// Whether the ground rises over the sight line from `p` to the eye.
fn hidden(grid: &Grid, eye: &Point, p: &Point) -> bool {
    let v = [eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]];
    // Past the highest ground nothing can hide the line, so the reach stops there.
    let reach = if v[2] > 0.0 {
        ((grid.top + 50.0 - p[2]).max(10.0) / v[2].max(1e-9)).min(1.0)
    } else {
        1.0
    };
    (1..SIGHT_STEPS).any(|k| {
        let s = k as f64 / SIGHT_STEPS as f64;
        let t = reach * s * s;
        grid.ground(p[0] + v[0] * t, p[1] + v[1] * t) > p[2] + v[2] * t + CLEARANCE
    })
}

/// The samples on the ground, or none for a track with no length.
pub(crate) fn samples(grid: &Grid, track: &[(f64, f64)], work: &mut Work) -> Option<Vec<Point>> {
    let mut along = Vec::with_capacity(track.len());
    let mut total = 0.0;
    for (i, &(e, n)) in track.iter().enumerate() {
        if i > 0 {
            let (pe, pn) = track[i - 1];
            total += (e - pe).hypot(n - pn);
        }
        along.push(total);
    }
    if total.is_nan() || total <= 0.0 {
        return None;
    }
    let before = grid.reads();
    let mut segment = 0;
    let points: Vec<Point> = (0..SAMPLES)
        .map(|i| {
            // The nearest of the equal-distance points, as the measured rule
            // takes them: no index lands exactly between two.
            let index = (i as f64 * (TRACK_POINTS - 1) as f64 / (SAMPLES - 1) as f64).round();
            let at = total * index / (TRACK_POINTS - 1) as f64;
            while segment + 2 < along.len() && along[segment + 1] < at {
                segment += 1;
            }
            let (a, b) = (along[segment], along[segment + 1]);
            let f = if b > a {
                ((at - a) / (b - a)).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let (e0, n0) = track[segment];
            let (e1, n1) = track[segment + 1];
            let (e, n) = (e0 + (e1 - e0) * f, n0 + (n1 - n0) * f);
            [e, n, grid.ground(e, n)]
        })
        .collect();
    work.reads += grid.reads() - before;
    Some(points)
}

/// What one pose shows on one frame.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Seen {
    /// The share of samples the ground does not hide.
    pub(crate) unhidden: f64,
    /// Whether the eye stands clear of the ground under it.
    pub(crate) eye_clear: bool,
    /// How far the high ground sits higher on the screen: the correlation of
    /// the samples' heights with their height on the screen, 0 at worst.
    pub(crate) updown: f64,
    /// The unhidden line drawn, over the side of a square of the clear area.
    pub(crate) drawn: f64,
    /// How far relief lifts the unhidden samples up the screen, the spread of
    /// the middle nine tenths, on the same scale.
    lift: f64,
}

impl Seen {
    /// The score the pose earns on the frame: the line drawn, and the climb
    /// drawn upward, each on the log scale. A pose under the floor or with
    /// its eye in the ground scores below any that is not.
    pub(crate) fn score(&self) -> f64 {
        if self.unhidden < FLOOR || !self.eye_clear {
            UNDER_FLOOR + self.unhidden - if self.eye_clear { 0.0 } else { 1.0 }
        } else {
            self.drawn.ln() + LIFT_WEIGHT * (self.lift * self.updown + LIFT_OFFSET).ln()
        }
    }
}

/// The linear quantile of sorted values, as the measured rule reads it.
fn quantile(sorted: &[f64], q: f64) -> f64 {
    let at = q * (sorted.len() - 1) as f64;
    let i = at.floor() as usize;
    let next = sorted[(i + 1).min(sorted.len() - 1)];
    sorted[i] + (next - sorted[i]) * (at - i as f64)
}

fn correlation(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len() as f64;
    let (ma, mb) = (a.iter().sum::<f64>() / n, b.iter().sum::<f64>() / n);
    let (mut ab, mut aa, mut bb) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        ab += (x - ma) * (y - mb);
        aa += (x - ma) * (x - ma);
        bb += (y - mb) * (y - mb);
    }
    ab / (aa * bb).sqrt()
}

/// Fit `pose` to `frame` and judge what it shows.
pub(crate) fn judge(
    grid: &Grid,
    samples: &[Point],
    pose: Pose,
    frame: &Frame,
    work: &mut Work,
) -> Seen {
    let before = grid.reads();
    let camera = fit(frame, pose, samples, work);
    let heights: Vec<f64> = samples.iter().map(|p| p[2]).collect();
    let mean = heights.iter().sum::<f64>() / heights.len() as f64;
    let eye = camera.eye;
    let eye_clear = eye[2] - grid.ground(eye[0], eye[1]) >= EYE_CLEAR * (eye[2] - mean);
    let hid: Vec<bool> = samples.iter().map(|p| hidden(grid, &eye, p)).collect();
    work.reads += grid.reads() - before;
    let unhidden = 1.0 - hid.iter().filter(|h| **h).count() as f64 / hid.len() as f64;

    let on_screen: Vec<(f64, f64)> = samples
        .iter()
        .map(|p| camera.project(p).unwrap_or((f64::NAN, f64::NAN)))
        .collect();
    let lowest = heights.iter().copied().fold(f64::MAX, f64::min);
    let highest = heights.iter().copied().fold(f64::MIN, f64::max);
    let rises: Vec<f64> = on_screen.iter().map(|q| -q.1).collect();
    // A NaN correlation, from a flat line or a sample behind the eye, counts as none.
    let updown = if highest - lowest > 1e-6 {
        correlation(&heights, &rises).max(0.0)
    } else {
        0.0
    };

    let [l, t, r, b] = frame.clear;
    let scale = ((r - l) * (b - t)).sqrt();
    let drawn: f64 = (1..samples.len())
        .filter(|&i| !hid[i] && !hid[i - 1])
        .map(|i| {
            let (a, b) = (on_screen[i - 1], on_screen[i]);
            (b.0 - a.0).hypot(b.1 - a.1)
        })
        .sum();
    // How far relief lifts each unhidden sample up the screen over the same
    // sample at the line's lowest height.
    let mut lift: Vec<f64> = samples
        .iter()
        .zip(&on_screen)
        .zip(&hid)
        .filter(|(_, h)| !**h)
        .map(|((p, q), _)| {
            let base = camera
                .project(&[p[0], p[1], lowest])
                .map_or(f64::NAN, |s| s.1);
            base - q.1
        })
        .collect();
    lift.sort_by(f64::total_cmp);
    let spread = if lift.is_empty() {
        0.0
    } else {
        quantile(&lift, 0.95) - quantile(&lift, 0.05)
    };
    Seen {
        unhidden,
        eye_clear,
        updown,
        drawn: drawn / scale,
        lift: spread / scale,
    }
}

/// The one pose for a track in metres east and north on `grid`, or none for a
/// track with no length.
pub(crate) fn pick(
    grid: &Grid,
    track: &[(f64, f64)],
    class: WindowClass,
    work: &mut Work,
) -> Option<Pose> {
    let samples = samples(grid, track, work)?;
    let mut best: Option<(f64, Pose)> = None;
    for &bearing in &BEARINGS {
        for &pitch in &PITCHES {
            let pose = Pose { bearing, pitch };
            let total: f64 = frames(class)
                .iter()
                .map(|(frame, weight)| weight * judge(grid, &samples, pose, frame, work).score())
                .sum();
            // Strictly better only, so a tie keeps the lower bearing, then
            // the lower pitch. A NaN score never wins.
            if best.is_none_or(|(score, _)| total > score) && !total.is_nan() {
                best = Some((total, pose));
            }
        }
    }
    Some(best.map_or(
        Pose {
            bearing: BEARINGS[0],
            pitch: PITCHES[0],
        },
        |(_, pose)| pose,
    ))
}
