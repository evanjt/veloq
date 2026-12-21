use super::grid::Grid;
use super::rule::{self, WindowClass, Work, frames};

/// Heights in drawn metres over an invented range: one ridge running north,
/// its crest at east 0, falling away on both sides to a valley floor.
fn ridge_height(e: f64, _n: f64) -> f64 {
    let crest = 900.0 * (-(e / 1_400.0).powi(2)).exp();
    (300.0 + crest) * super::TERRAIN_EXAGGERATION
}

/// A grid over the ridge at a cell of 30 m, wide enough for the box the rule
/// grows around a line on its flank.
fn ridge_grid() -> Grid {
    let (lo_e, lo_n, cell) = (-6_000.0, -6_000.0, 30.0);
    let (nx, ny) = (401, 401);
    let mut heights = Vec::with_capacity(nx * ny);
    for j in 0..ny {
        for i in 0..nx {
            heights.push(ridge_height(lo_e + i as f64 * cell, lo_n + j as f64 * cell));
        }
    }
    Grid::from_heights(lo_e, lo_n, cell, nx, ny, heights)
}

/// A climb up the east flank: from the valley floor in the south east to just
/// under the crest in the north.
fn flank_climb() -> Vec<(f64, f64)> {
    (0..=200)
        .map(|i| {
            let t = f64::from(i) / 200.0;
            (2_600.0 - 2_300.0 * t, -2_000.0 + 4_000.0 * t)
        })
        .collect()
}

/// Scenario: a line climbs one flank of a ridge, so most angles put the ridge
/// between the eye and some of the line, and only some draw the climb rising
/// up the screen.
///
/// Expected behaviour: the pose keeps the line clear of the ground on every
/// frame, draws the high end higher on the card than the low end, and a second
/// call over the same grid answers the same pose.
#[test]
fn the_pose_over_a_ridge_clears_the_floor_draws_the_climb_upward_and_repeats() {
    let grid = ridge_grid();
    let track = flank_climb();

    let mut work = Work::default();
    let pose =
        rule::pick(&grid, &track, WindowClass::Sheet, &mut work).expect("a pose over the ridge");

    assert!(
        (0.0..360.0).contains(&pose.bearing) && (30.0..=60.0).contains(&pose.pitch),
        "{pose:?} is a candidate"
    );
    let samples = rule::samples(&grid, &track, &mut Work::default()).expect("samples");
    for ((frame, _), name) in frames(WindowClass::Sheet)
        .iter()
        .zip(["card", "half", "peek"])
    {
        let seen = rule::judge(&grid, &samples, pose, frame, &mut Work::default());
        assert!(
            seen.unhidden >= rule::FLOOR,
            "{name} keeps {:.3} of the line unhidden at {pose:?}",
            seen.unhidden
        );
        assert!(seen.eye_clear, "the eye clears the ground on {name}");
    }
    let card = rule::judge(
        &grid,
        &samples,
        pose,
        &frames(WindowClass::Sheet)[0].0,
        &mut Work::default(),
    );
    assert!(
        card.updown > 0.5,
        "the high ground sits higher on the card: {:.3}",
        card.updown
    );

    let again =
        rule::pick(&grid, &track, WindowClass::Sheet, &mut Work::default()).expect("a second pose");
    assert_eq!(again, pose);
}

/// Scenario: the same flank, viewed from the far side of the ridge, hides the
/// line behind the crest.
///
/// Expected behaviour: the judge sees the line hidden from the west, so the
/// floor is what keeps the chosen pose off that side.
#[test]
fn a_pose_from_behind_the_ridge_hides_the_line() {
    let grid = ridge_grid();
    let samples = rule::samples(&grid, &flank_climb(), &mut Work::default()).expect("samples");
    // Facing east from the west side: the crest stands between eye and line.
    let behind = rule::Pose {
        bearing: 90.0,
        pitch: 60.0,
    };
    let seen = rule::judge(
        &grid,
        &samples,
        behind,
        &frames(WindowClass::Sheet)[1].0,
        &mut Work::default(),
    );
    assert!(
        seen.unhidden < rule::FLOOR,
        "the crest hides the line: {:.3} unhidden",
        seen.unhidden
    );
}

/// Scenario: the same flank, in a tall window that docks the side panel, where the page's clear
/// area is 376 by 1200 dp beside a card as wide as the window.
///
/// Expected behaviour: the panel pose keeps the line clear of the ground and the eye clear on
/// both frames, draws more of the line on the page than the pose picked for the phone does, and
/// a second call over the same grid answers the same pose.
#[test]
fn the_panel_pose_draws_more_line_on_the_tall_page_than_the_sheet_pose_and_repeats() {
    let grid = ridge_grid();
    let track = flank_climb();
    let sheet = rule::pick(&grid, &track, WindowClass::Sheet, &mut Work::default()).expect("sheet");
    let panel = rule::pick(&grid, &track, WindowClass::Panel, &mut Work::default()).expect("panel");

    let samples = rule::samples(&grid, &track, &mut Work::default()).expect("samples");
    let panel_frames = frames(WindowClass::Panel);
    for ((frame, _), name) in panel_frames.iter().zip(["card", "page"]) {
        let seen = rule::judge(&grid, &samples, panel, frame, &mut Work::default());
        assert!(
            seen.unhidden >= rule::FLOOR,
            "{name} keeps the line unhidden"
        );
        assert!(seen.eye_clear, "the eye clears the ground on {name}");
    }
    let page = &panel_frames[1].0;
    let on_panel = rule::judge(&grid, &samples, panel, page, &mut Work::default()).drawn;
    let on_sheet = rule::judge(&grid, &samples, sheet, page, &mut Work::default()).drawn;
    assert!(
        on_panel > on_sheet,
        "the page draws {on_panel:.3} at the panel pose and {on_sheet:.3} at the sheet pose"
    );

    let again = rule::pick(&grid, &track, WindowClass::Panel, &mut Work::default()).expect("again");
    assert_eq!(again, panel);
}
