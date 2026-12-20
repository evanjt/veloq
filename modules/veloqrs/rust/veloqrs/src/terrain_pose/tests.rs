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

/// Scenario: the rule runs over one activity.
///
/// Expected behaviour: it fits every candidate once on each of the three
/// frames, 36 bearings by 7 pitches by 3, and reads the ground no more than
/// one eye check and fifteen sight steps per sample per fit, plus the drape.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_rule_fits_each_candidate_once_on_each_frame_and_reads_within_its_bound() {
    let grid = ridge_grid();
    let mut work = Work::default();
    rule::pick(&grid, &flank_climb(), WindowClass::Sheet, &mut work).expect("a pose");

    assert_eq!(work.fits, 756);

    let mut panel = Work::default();
    rule::pick(&grid, &flank_climb(), WindowClass::Panel, &mut panel).expect("a panel pose");
    assert_eq!(
        panel.fits, 504,
        "36 bearings by 7 pitches by the 2 panel frames"
    );
    assert!(work.reads > 0);
    assert!(
        work.reads <= 1_361_676,
        "{} reads, over the bound",
        work.reads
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

/// Scenario: a track with no extent, a single point recorded again and again.
///
/// Expected behaviour: there is no line to pose, so no pose and no work.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_with_no_length_has_no_pose() {
    let grid = ridge_grid();
    let mut work = Work::default();
    assert_eq!(
        rule::pick(&grid, &[(10.0, 10.0); 5], WindowClass::Sheet, &mut work),
        None
    );
    assert_eq!(work.fits, 0);
}

mod asks {
    use super::super::{WindowClass, resolve_with, searches};
    use crate::persistence::terrain_pose::stored;
    use crate::runtime::block_on;
    use crate::test_globals::{init_global_engine, serial_global_state};
    use futures::future::BoxFuture;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// The ridge the tiles carry: a crest running north along this longitude.
    const CREST_LNG: f64 = 7.36;

    static TILES_ASKED: AtomicU64 = AtomicU64::new(0);

    /// Ground metres at a place: the ridge, as a terrarium tile would hold it.
    fn ground(lat: f64, lng: f64) -> f64 {
        let east = (lng - CREST_LNG) * lat.to_radians().cos() * 111_320.0;
        300.0 + 900.0 * (-(east / 1_400.0).powi(2)).exp()
    }

    /// One terrarium tile over the ridge.
    fn ridge_tile(z: u8, x: u32, y: u32) -> Vec<u8> {
        let size = 256.0 * f64::from(1u32 << z);
        let mut rgb = Vec::with_capacity(256 * 256 * 3);
        for py in 0..256u32 {
            let world_y = f64::from(y * 256 + py) + 0.5;
            let lat = (std::f64::consts::PI * (1.0 - 2.0 * world_y / size))
                .sinh()
                .atan()
                .to_degrees();
            for px in 0..256u32 {
                let lng = (f64::from(x * 256 + px) + 0.5) / size * 360.0 - 180.0;
                let v = ground(lat, lng) + 32_768.0;
                let whole = v.floor();
                rgb.push((whole / 256.0).floor() as u8);
                rgb.push((whole % 256.0) as u8);
                rgb.push(((v - whole) * 256.0) as u8);
            }
        }
        let mut png = Vec::new();
        let mut encoder = png::Encoder::new(&mut png, 256, 256);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .and_then(|mut w| w.write_image_data(&rgb))
            .expect("encode");
        png
    }

    fn ridge_tiles(z: u8, x: u32, y: u32) -> BoxFuture<'static, Result<Vec<u8>, u16>> {
        TILES_ASKED.fetch_add(1, Ordering::SeqCst);
        Box::pin(async move {
            // Long enough that a second ask arrives while the first is out.
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            Ok(ridge_tile(z, x, y))
        })
    }

    fn refused_tiles(_: u8, _: u32, _: u32) -> BoxFuture<'static, Result<Vec<u8>, u16>> {
        TILES_ASKED.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Err(crate::basemap::NO_TILE) })
    }

    /// A climb up the ridge's east flank, from the valley to below the crest.
    fn flank() -> Vec<crate::GpsPoint> {
        (0..=40)
            .map(|i| {
                let t = f64::from(i) / 40.0;
                crate::GpsPoint::new(46.20 + 0.03 * t, CREST_LNG + 0.035 - 0.03 * t)
            })
            .collect()
    }

    fn library_with(track: Vec<crate::GpsPoint>) -> tempfile::TempDir {
        let tmp = init_global_engine("pose.db");
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .add_activity("climb".into(), track, "Ride".into())
                .expect("track");
        })
        .expect("engine");
        tmp
    }

    fn row(id: &str) -> Option<crate::persistence::terrain_pose::FfiTerrainPose> {
        class_row(id, WindowClass::Sheet)
    }

    fn class_row(
        id: &str,
        class: WindowClass,
    ) -> Option<crate::persistence::terrain_pose::FfiTerrainPose> {
        crate::error::with_reader(|conn| stored(conn, id, class)).expect("reader")
    }

    /// Scenario: two cards ask for one activity's pose at once, and a third
    /// asks after the answer is stored.
    ///
    /// Expected behaviour: the two share one search, both get the pose it
    /// chose, the pose is stored, and the third ask is answered from the
    /// store with no search and no tile.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn asks_at_once_share_one_search_and_a_later_ask_reads_the_stored_pose() {
        let _guard = serial_global_state();
        let _tmp = library_with(flank());
        let searched = searches();

        let (first, second) = block_on(async {
            futures::join!(
                resolve_with("climb".into(), WindowClass::Sheet, ridge_tiles),
                resolve_with("climb".into(), WindowClass::Sheet, ridge_tiles)
            )
        });
        let pose = first.expect("a pose over the ridge");
        assert_eq!(second, Some(pose), "the second ask joins the first");
        assert_eq!(searches() - searched, 1, "one search for both");
        assert_eq!(row("climb"), Some(pose), "the pose is stored");

        let asked = TILES_ASKED.load(Ordering::SeqCst);
        let again = block_on(resolve_with(
            "climb".into(),
            WindowClass::Sheet,
            ridge_tiles,
        ));
        assert_eq!(again, Some(pose));
        assert_eq!(searches() - searched, 1, "a stored pose runs no search");
        assert_eq!(
            TILES_ASKED.load(Ordering::SeqCst),
            asked,
            "and asks for no tile"
        );
    }

    /// Scenario: a card in a sheet window and a page in a panel window ask for one activity.
    ///
    /// Expected behaviour: each class is searched and stored on its own, and a later ask in
    /// either class is answered from its stored row with no further search.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn each_window_class_is_searched_once_and_stored_apart() {
        let _guard = serial_global_state();
        let _tmp = library_with(flank());
        let searched = searches();

        let sheet = block_on(resolve_with(
            "climb".into(),
            WindowClass::Sheet,
            ridge_tiles,
        ))
        .expect("a sheet pose");
        assert_eq!(
            class_row("climb", WindowClass::Panel),
            None,
            "the panel waits"
        );
        let panel = block_on(resolve_with(
            "climb".into(),
            WindowClass::Panel,
            ridge_tiles,
        ))
        .expect("a panel pose");
        assert_eq!(searches() - searched, 2, "one search for each class");
        assert_eq!(class_row("climb", WindowClass::Sheet), Some(sheet));
        assert_eq!(class_row("climb", WindowClass::Panel), Some(panel));

        let again = block_on(resolve_with(
            "climb".into(),
            WindowClass::Panel,
            ridge_tiles,
        ));
        assert_eq!(again, Some(panel));
        assert_eq!(searches() - searched, 2, "a stored class runs no search");
    }

    /// Scenario: the tile host refuses the ground under the track.
    ///
    /// Expected behaviour: nothing is stored and the ask answers none, and an
    /// ask straight after is answered none without asking the host again.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_tile_stores_nothing_and_the_next_ask_backs_off() {
        let _guard = serial_global_state();
        let _tmp = library_with(flank());
        let searched = searches();

        let asked = TILES_ASKED.load(Ordering::SeqCst);
        assert_eq!(
            block_on(resolve_with(
                "climb".into(),
                WindowClass::Sheet,
                refused_tiles
            )),
            None
        );
        assert!(
            TILES_ASKED.load(Ordering::SeqCst) > asked,
            "the host was asked"
        );
        assert_eq!(row("climb"), None, "nothing is stored");

        let asked = TILES_ASKED.load(Ordering::SeqCst);
        assert_eq!(
            block_on(resolve_with(
                "climb".into(),
                WindowClass::Sheet,
                ridge_tiles
            )),
            None
        );
        assert_eq!(
            TILES_ASKED.load(Ordering::SeqCst),
            asked,
            "the next ask backs off rather than asking again"
        );
        assert_eq!(searches(), searched, "no search ran");
    }

    /// Scenario: a card asks for an activity the library holds no track for.
    ///
    /// Expected behaviour: no tile is asked for, nothing is stored, none.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_with_no_track_asks_no_tile() {
        let _guard = serial_global_state();
        let _tmp = library_with(flank());

        let asked = TILES_ASKED.load(Ordering::SeqCst);
        assert_eq!(
            block_on(resolve_with(
                "absent".into(),
                WindowClass::Sheet,
                ridge_tiles
            )),
            None
        );
        assert_eq!(TILES_ASKED.load(Ordering::SeqCst), asked);
        assert_eq!(row("absent"), None);
    }
}
