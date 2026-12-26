//! Which blocks a screen draws and in what order, chosen by the athlete.
//!
//! The registry is closed: each screen has a fixed set of block ids with a
//! default order, and an anchor block can never be hidden, so no screen is
//! ever empty. A layout decides what shows and in what order, never how a
//! block looks.
//!
//! The choice is stored as one JSON list per screen under a settings key. The
//! stored list is read, never trusted: an id the registry no longer has is
//! dropped, an id it gained since the list was written takes its default place,
//! and an anchor is shown whatever the list says. A layout written by an older
//! build therefore decodes in a newer one with every choice kept.

use crate::FfiLayoutBlock;
use crate::FfiLayoutChoice;
use crate::persistence::insights_sport_filter;
use rusqlite::Connection;

/// A screen whose blocks the athlete arranges.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Screen {
    /// A section's card: the performance chart and its best efforts.
    Section,
    /// The fitness tab: its cards, spread over its four pages.
    Fitness,
    /// An activity's detail: its cards and the chart lanes it draws.
    Activity,
    /// A route's detail: its hero figures, its performance chart and the rows that open its pages.
    Route,
    /// An activity's card in the feed: the stats along its primary row.
    FeedCard,
    /// The Insights tab's categories. The athlete hides them; the engine ranks
    /// the cards, and the order a layout lists them in is not used to draw them.
    Insights,
}

/// One block a screen can draw.
#[derive(Debug, Clone, Copy)]
pub struct BlockSpec {
    pub id: &'static str,
    /// An anchor is always shown. It can still be moved.
    pub anchor: bool,
    /// Hidden until the athlete shows it. A block the stored list lacks takes this.
    pub hidden_by_default: bool,
    /// A block split out of another. When a stored list lacks this block but lists that one, this
    /// block takes its choice, so a card the athlete hid stays hidden after the split.
    pub split_from: Option<&'static str>,
}

const fn block(id: &'static str) -> BlockSpec {
    BlockSpec {
        id,
        anchor: false,
        hidden_by_default: false,
        split_from: None,
    }
}

/// A block that began as part of `parent`, and starts shown or hidden as `parent` was.
const fn split(id: &'static str, parent: &'static str) -> BlockSpec {
    BlockSpec {
        id,
        anchor: false,
        hidden_by_default: false,
        split_from: Some(parent),
    }
}

/// A chart lane. No lane shown draws the sport's own default lane, so a lane
/// is shown only once the athlete has chosen one.
const fn lane(id: &'static str) -> BlockSpec {
    BlockSpec {
        id,
        anchor: false,
        hidden_by_default: true,
        split_from: None,
    }
}

const fn anchor(id: &'static str) -> BlockSpec {
    BlockSpec {
        id,
        anchor: true,
        hidden_by_default: false,
        split_from: None,
    }
}

/// A route's detail. `stats` is the hero's headline figures and `directions` its
/// per-direction averages; `performance` is the chart, and `calendar`, `history` and
/// `export` the rows that open those pages.
const ROUTE_BLOCKS: &[BlockSpec] = &[
    block("stats"),
    block("directions"),
    anchor("performance"),
    block("calendar"),
    block("history"),
    block("export"),
];

/// A section's card. `efforts` is the shown direction's five best efforts, ending in the
/// row that opens every effort. `efficiency` is the aerobic efficiency card, which the app
/// draws only while its experimental switch is on. The laps, history and export of a section
/// are opened from its overflow menu and its selected effort, so they are not blocks.
const SECTION_BLOCKS: &[BlockSpec] =
    &[anchor("performance"), block("efforts"), block("efficiency")];

/// The fitness tab's cards. The tab draws each page's cards in this order, so an
/// order chosen here arranges the cards within the page each belongs to. The thresholds and
/// decoupling cards were part of `trends`, which now holds the zones alone.
const FITNESS_BLOCKS: &[BlockSpec] = &[
    anchor("chart"),
    block("wellness"),
    block("week"),
    block("plan"),
    block("calendar"),
    block("performance"),
    split("thresholds", "trends"),
    split("decoupling", "trends"),
    block("volume"),
    block("trends"),
    block("season"),
];

/// An activity's detail. `chart` is the card holding the lanes, `zones` the row
/// that opens the zone charts and `stats` the stat cards. Each `lane_` block is
/// one chart lane, in the order the lanes stack, shown when the athlete chose it.
const ACTIVITY_BLOCKS: &[BlockSpec] = &[
    anchor("chart"),
    block("zones"),
    block("stats"),
    lane("lane_power"),
    lane("lane_heartrate"),
    lane("lane_cadence"),
    lane("lane_speed"),
    lane("lane_pace"),
    lane("lane_gap"),
    lane("lane_elevation"),
    lane("lane_grade"),
    lane("lane_wbal"),
    lane("lane_distance"),
    lane("lane_temp"),
    lane("lane_moving_time"),
    lane("lane_elapsed_time"),
];

/// The feed card's primary stats: distance, moving time and climb. Every
/// activity has a time, so it is the anchor and no card's row is empty.
const FEED_CARD_BLOCKS: &[BlockSpec] = &[block("distance"), anchor("duration"), block("elevation")];

/// The Insights tab's categories, one block each. The engine ranks the cards,
/// so the order here only sets the order of the list the editor shows. The
/// period comparison is the anchor, since it is drawn from the week totals the
/// engine always returns, while a section record is drawn only when one is set.
const INSIGHTS_BLOCKS: &[BlockSpec] = &[
    block("section_pr"),
    block("section_trend"),
    block("route"),
    block("stale_pr"),
    block("fitness_milestone"),
    anchor("period_comparison"),
    block("strength_progression"),
    block("strength_balance"),
    block("hrv_trend"),
    block("efficiency_trend"),
    block("section_changed"),
];

impl Screen {
    /// The screens the engine knows, for a caller that lists them.
    pub const ALL: &'static [Screen] = &[
        Screen::Section,
        Screen::Fitness,
        Screen::Activity,
        Screen::Route,
        Screen::FeedCard,
        Screen::Insights,
    ];

    /// The name a caller refers to the screen by.
    pub fn name(self) -> &'static str {
        match self {
            Screen::Section => "section",
            Screen::Fitness => "fitness",
            Screen::Activity => "activity",
            Screen::Route => "route",
            Screen::FeedCard => "feed_card",
            Screen::Insights => "insights",
        }
    }

    pub fn from_name(name: &str) -> Option<Screen> {
        Self::ALL.iter().copied().find(|s| s.name() == name)
    }

    /// The settings key the screen's layout is stored under.
    pub fn settings_key(self) -> &'static str {
        match self {
            Screen::Section => crate::persistence::settings::settings_keys::LAYOUT_SECTION,
            Screen::Fitness => crate::persistence::settings::settings_keys::LAYOUT_FITNESS,
            Screen::Activity => crate::persistence::settings::settings_keys::LAYOUT_ACTIVITY,
            Screen::Route => crate::persistence::settings::settings_keys::LAYOUT_ROUTE,
            Screen::FeedCard => crate::persistence::settings::settings_keys::LAYOUT_FEED_CARD,
            Screen::Insights => crate::persistence::settings::settings_keys::LAYOUT_INSIGHTS,
        }
    }

    /// Every block the screen can draw, in its default order.
    pub fn registry(self) -> &'static [BlockSpec] {
        match self {
            Screen::Section => SECTION_BLOCKS,
            Screen::Fitness => FITNESS_BLOCKS,
            Screen::Activity => ACTIVITY_BLOCKS,
            Screen::Route => ROUTE_BLOCKS,
            Screen::FeedCard => FEED_CARD_BLOCKS,
            Screen::Insights => INSIGHTS_BLOCKS,
        }
    }
}

/// The layout a stored choice decodes to for `screen`, in render order.
///
/// `stored` is the settings value, `None` when the athlete has chosen nothing,
/// which draws every block in its default order.
/// A value that is not a list of choices is the same as none.
pub fn resolve(screen: Screen, stored: Option<&str>) -> Vec<FfiLayoutBlock> {
    let registry = screen.registry();
    let rank = |id: &str| registry.iter().position(|spec| spec.id == id);
    let chosen: Vec<FfiLayoutChoice> = stored
        .and_then(|json| serde_json::from_str(json).ok())
        .unwrap_or_default();

    let mut layout: Vec<FfiLayoutBlock> = Vec::with_capacity(registry.len());
    for entry in chosen {
        let Some(at) = rank(&entry.id) else { continue };
        if layout.iter().any(|block| block.id == entry.id) {
            continue;
        }
        let anchor = registry[at].anchor;
        layout.push(FfiLayoutBlock {
            id: entry.id,
            shown: entry.shown || anchor,
            anchor,
            sport_families: Vec::new(),
        });
    }

    // A block the list lacks goes before the first listed block that ranks after
    // it by default, and at the end when none does.
    for (at, spec) in registry.iter().enumerate() {
        if layout.iter().any(|block| block.id == spec.id) {
            continue;
        }
        // A split block sits after the card before it, so thresholds follow the curve whatever
        // order the list gave its neighbours.
        let after_previous = spec
            .split_from
            .and(at.checked_sub(1))
            .and_then(|previous| {
                layout
                    .iter()
                    .position(|block| block.id == registry[previous].id)
            })
            .map(|found| found + 1);
        let place = after_previous.unwrap_or_else(|| {
            layout
                .iter()
                .position(|block| rank(&block.id).is_some_and(|listed| listed > at))
                .unwrap_or(layout.len())
        });
        let parent_shown = spec
            .split_from
            .and_then(|parent| layout.iter().find(|block| block.id == parent))
            .map(|parent| parent.shown);
        layout.insert(
            place,
            FfiLayoutBlock {
                id: spec.id.to_string(),
                shown: parent_shown.unwrap_or(!spec.hidden_by_default),
                anchor: spec.anchor,
                sport_families: Vec::new(),
            },
        );
    }
    layout
}

/// The settings value that stores `choice` for `screen`, normalised through
/// [`resolve`] so what is stored is what a read returns.
pub fn encode(screen: Screen, choice: &[FfiLayoutChoice]) -> String {
    let given = serde_json::to_string(choice).unwrap_or_default();
    let settled: Vec<FfiLayoutChoice> = resolve(screen, Some(&given))
        .into_iter()
        .map(|block| FfiLayoutChoice {
            id: block.id,
            shown: block.shown,
        })
        .collect();
    serde_json::to_string(&settled).unwrap_or_default()
}

/// What an athlete uses the app for. A purpose is a preset: for each screen, the
/// order of its blocks and which are hidden.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Purpose {
    /// Every block, in the registry's order. The default.
    Lean,
    Racer,
    Endurance,
    Commuter,
    Strength,
    PoolAndTrack,
    Data,
}

impl Purpose {
    pub const ALL: &'static [Purpose] = &[
        Purpose::Lean,
        Purpose::Racer,
        Purpose::Endurance,
        Purpose::Commuter,
        Purpose::Strength,
        Purpose::PoolAndTrack,
        Purpose::Data,
    ];

    /// The name a caller refers to the purpose by.
    pub fn name(self) -> &'static str {
        match self {
            Purpose::Lean => "lean",
            Purpose::Racer => "racer",
            Purpose::Endurance => "endurance",
            Purpose::Commuter => "commuter",
            Purpose::Strength => "strength",
            Purpose::PoolAndTrack => "pool_and_track",
            Purpose::Data => "data",
        }
    }

    pub fn from_name(name: &str) -> Option<Purpose> {
        Self::ALL.iter().copied().find(|p| p.name() == name)
    }
}

/// The section card's blocks, the same under every purpose: the chart, its best efforts and the
/// efficiency card, listed after the efforts by default. No purpose changes this card.
const SECTION_PRESET: &[(&str, bool)] = &[
    ("performance", true),
    ("efforts", true),
    ("efficiency", true),
];

/// The choices a preset makes for `screen`. Every purpose draws all the fitness
/// tab's cards in the registry's order, every activity card with no lane
/// chosen, and every feed card stat.
pub fn preset_choices(_purpose: Purpose, screen: Screen) -> Vec<FfiLayoutChoice> {
    let choose = |id: &str, shown: bool| FfiLayoutChoice {
        id: id.to_string(),
        shown,
    };
    match screen {
        Screen::Section => SECTION_PRESET
            .iter()
            .map(|&(id, shown)| choose(id, shown))
            .collect(),
        Screen::Fitness
        | Screen::Activity
        | Screen::Route
        | Screen::FeedCard
        | Screen::Insights => screen
            .registry()
            .iter()
            .map(|spec| choose(spec.id, !spec.hidden_by_default))
            .collect(),
    }
}

fn preset_layout(purpose: Purpose, screen: Screen) -> Vec<FfiLayoutBlock> {
    resolve(
        screen,
        Some(&encode(screen, &preset_choices(purpose, screen))),
    )
}

/// A library with fewer activities than this has no shape to infer from.
const INFERENCE_MIN_ACTIVITIES: i64 = 10;
/// Share of the library, from 0 to 1, a kind of activity must reach to set the purpose.
const DOMINANT_SHARE: f64 = 0.4;
/// Below this share of activities with a GPS track the library is indoor or
/// device data rather than routes.
const GPS_SHARE_FLOOR: f64 = 0.3;
/// Share of activities that must be rides for a cycling purpose.
const RIDE_SHARE_FLOOR: f64 = 0.5;
/// Mean ride distance, in metres, under which rides are short trips.
const COMMUTE_MEAN_DISTANCE_M: f64 = 20_000.0;
/// Share of activities that pass through a section for a racing purpose.
const SECTION_SHARE_FLOOR: f64 = 0.5;
/// Mean moving time, in seconds, from which rides are long days.
const ENDURANCE_MEAN_SECONDS: f64 = 10_800.0;

/// The purpose a library's shape points to: the share of its activities that
/// are strength work, pool swims, without GPS, rides, or pass through a section.
/// A library too small to have a shape is Lean.
pub fn infer(conn: &Connection) -> Purpose {
    let count = |sql: &str| -> f64 {
        conn.query_row(sql, [], |row| row.get::<_, i64>(0))
            .unwrap_or(0) as f64
    };
    let total = count("SELECT COUNT(*) FROM activity_metrics");
    if total < INFERENCE_MIN_ACTIVITIES as f64 {
        return Purpose::Lean;
    }
    let share = |sql: &str| count(sql) / total;

    let strength = share(
        "SELECT COUNT(*) FROM activity_metrics WHERE sport_type = 'WeightTraining'
            OR activity_id IN (SELECT activity_id FROM exercise_sets)",
    );
    if strength >= DOMINANT_SHARE {
        return Purpose::Strength;
    }
    let pool = share(
        "SELECT COUNT(*) FROM activity_metrics WHERE activity_id IN (SELECT activity_id FROM pool_swims)",
    );
    if pool >= DOMINANT_SHARE {
        return Purpose::PoolAndTrack;
    }
    let gps = share(
        "SELECT COUNT(*) FROM activity_metrics WHERE activity_id IN (SELECT activity_id FROM gps_tracks)",
    );
    if gps < GPS_SHARE_FLOOR {
        return Purpose::Data;
    }
    const RIDES: &str = "sport_type IN ('Ride', 'GravelRide', 'MountainBikeRide', 'EBikeRide')";
    let rides = share(&format!(
        "SELECT COUNT(*) FROM activity_metrics WHERE {RIDES}"
    ));
    if rides < RIDE_SHARE_FLOOR {
        return Purpose::Lean;
    }
    let mean = |column: &str| -> f64 {
        conn.query_row(
            &format!("SELECT AVG({column}) FROM activity_metrics WHERE {RIDES}"),
            [],
            |row| row.get::<_, f64>(0),
        )
        .unwrap_or(0.0)
    };
    if mean("distance") < COMMUTE_MEAN_DISTANCE_M {
        return Purpose::Commuter;
    }
    let sections = share(
        "SELECT COUNT(*) FROM activity_metrics WHERE activity_id IN (SELECT activity_id FROM section_activities)",
    );
    if sections >= SECTION_SHARE_FLOOR {
        return Purpose::Racer;
    }
    if mean("moving_time") >= ENDURANCE_MEAN_SECONDS {
        return Purpose::Endurance;
    }
    Purpose::Lean
}

/// Where the athlete's layouts stand against their purpose.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PurposeState {
    /// The purpose in force: the one chosen, else the one inferred.
    pub purpose: Purpose,
    /// Whether `purpose` was inferred because the athlete chose none.
    pub inferred: bool,
    /// Whether any screen carries a stored layout that differs from the preset.
    pub custom: bool,
}

fn stored_layout(conn: &Connection, screen: Screen) -> Option<String> {
    crate::persistence::settings::setting_from(conn, screen.settings_key())
        .ok()
        .flatten()
}

pub fn purpose_state(conn: &Connection) -> PurposeState {
    let chosen = crate::persistence::settings::setting_from(
        conn,
        crate::persistence::settings::settings_keys::PURPOSE,
    )
    .ok()
    .flatten()
    .and_then(|name| Purpose::from_name(&name));
    let purpose = chosen.unwrap_or_else(|| infer(conn));
    let custom = Screen::ALL.iter().any(|&screen| {
        stored_layout(conn, screen)
            .is_some_and(|stored| resolve(screen, Some(&stored)) != preset_layout(purpose, screen))
    });
    PurposeState {
        purpose,
        inferred: chosen.is_none(),
        custom,
    }
}

/// Choose `purpose`: every screen returns to its preset, dropping any stored layout.
pub fn set_purpose(conn: &Connection, purpose: Purpose) -> rusqlite::Result<()> {
    crate::persistence::settings::set_settings_on(
        conn,
        &[(
            crate::persistence::settings::settings_keys::PURPOSE.to_string(),
            purpose.name().to_string(),
        )],
    )?;
    for &screen in Screen::ALL {
        reset_layout(conn, screen)?;
    }
    Ok(())
}

/// Return one screen to the preset of the purpose in force.
pub fn reset_layout(conn: &Connection, screen: Screen) -> rusqlite::Result<()> {
    crate::persistence::settings::delete_setting_on(conn, screen.settings_key())
}

/// The layout for `screen`: the athlete's stored one, else the preset of the
/// purpose in force. An inferred purpose only ever fills a screen with nothing stored.
pub fn read(conn: &Connection, screen: Screen) -> Vec<FfiLayoutBlock> {
    let mut layout = match stored_layout(conn, screen) {
        Some(stored) => resolve(screen, Some(&stored)),
        None => preset_layout(purpose_state(conn).purpose, screen),
    };
    if screen == Screen::Insights {
        attach_sport_families(conn, &mut layout);
    }
    layout
}

/// Give each category that carries a sport the families the library holds, each with whether
/// the category keeps it. The filter is read here, so the page draws what it is handed.
fn attach_sport_families(conn: &Connection, layout: &mut [FfiLayoutBlock]) {
    let held = insights_sport_filter::library_families(conn);
    let filter = insights_sport_filter::read(conn);
    for block in layout
        .iter_mut()
        .filter(|block| insights_sport_filter::CATEGORIES.contains(&block.id.as_str()))
    {
        block.sport_families = held
            .iter()
            .map(|&family| crate::FfiSportFamilyChoice {
                family,
                on: filter.keeps_family(&block.id, family),
            })
            .collect();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(layout: &[FfiLayoutBlock]) -> Vec<&str> {
        layout.iter().map(|b| b.id.as_str()).collect()
    }

    fn choice(id: &str, shown: bool) -> FfiLayoutChoice {
        FfiLayoutChoice {
            id: id.to_string(),
            shown,
        }
    }

    #[test]
    fn nothing_stored_draws_every_block_in_default_order() {
        let layout = resolve(Screen::Section, None);

        assert_eq!(ids(&layout), ["performance", "efforts", "efficiency"]);
        assert!(layout.iter().all(|b| b.shown));
        assert!(layout[0].anchor && layout[1..].iter().all(|b| !b.anchor));
    }

    #[test]
    fn a_section_layout_naming_the_removed_rows_reads_back_as_the_chart_and_efforts() {
        let stored = r#"[{"id":"history","shown":true},{"id":"calendar","shown":false},{"id":"performance","shown":true},{"id":"export","shown":true},{"id":"laps","shown":false}]"#;

        let layout = resolve(Screen::Section, Some(stored));

        assert_eq!(ids(&layout), ["performance", "efforts", "efficiency"]);
        assert!(layout.iter().all(|b| b.shown));
        let again = encode(
            Screen::Section,
            &layout
                .iter()
                .map(|b| choice(&b.id, b.shown))
                .collect::<Vec<_>>(),
        );
        assert_eq!(resolve(Screen::Section, Some(&again)), layout);
    }

    #[test]
    fn a_stored_efforts_block_keeps_its_place_and_its_hidden_choice() {
        let stored = r#"[{"id":"efforts","shown":false},{"id":"performance","shown":true}]"#;

        let layout = resolve(Screen::Section, Some(stored));

        assert_eq!(ids(&layout), ["efforts", "performance", "efficiency"]);
        assert!(!layout[0].shown);
        assert!(layout[1].shown && layout[1].anchor);
    }

    #[test]
    fn the_fitness_registry_has_one_anchor_and_every_block_shown_by_default() {
        let layout = resolve(Screen::Fitness, None);

        assert_eq!(
            ids(&layout),
            [
                "chart",
                "wellness",
                "week",
                "plan",
                "calendar",
                "performance",
                "thresholds",
                "decoupling",
                "volume",
                "trends",
                "season"
            ]
        );
        assert!(layout.iter().all(|b| b.shown));
        assert_eq!(layout.iter().filter(|b| b.anchor).count(), 1);
        assert!(layout[0].anchor);
        assert_eq!(Screen::from_name("fitness"), Some(Screen::Fitness));
        assert_eq!(Screen::Fitness.settings_key(), "veloq-layout-fitness");
    }

    #[test]
    fn a_stored_fitness_order_keeps_choices_and_drops_unknown_ids() {
        let stored = r#"[{"id":"trends","shown":true},{"id":"nope","shown":true},{"id":"chart","shown":false},{"id":"season","shown":false}]"#;

        let layout = resolve(Screen::Fitness, Some(stored));

        let at = |id: &str| layout.iter().position(|b| b.id == id).unwrap();
        assert!(at("trends") < at("chart") && at("chart") < at("season"));
        assert!(!ids(&layout).contains(&"nope"));
        assert_eq!(layout.len(), 11);
        assert!(layout.iter().find(|b| b.id == "chart").unwrap().shown);
        assert!(!layout.iter().find(|b| b.id == "season").unwrap().shown);
    }

    #[test]
    fn a_fitness_layout_stored_before_the_plan_block_places_it_after_the_week() {
        let stored = r#"[{"id":"chart","shown":true},{"id":"wellness","shown":true},{"id":"week","shown":true},{"id":"calendar","shown":true},{"id":"season","shown":true},{"id":"performance","shown":true},{"id":"trends","shown":true}]"#;

        let layout = resolve(Screen::Fitness, Some(stored));

        let at = |id: &str| layout.iter().position(|b| b.id == id).unwrap();
        assert_eq!(at("week") + 1, at("plan"));
        assert!(layout.iter().find(|b| b.id == "plan").unwrap().shown);
    }

    #[test]
    fn a_fitness_layout_that_stored_the_plan_above_the_week_keeps_that_order() {
        let stored = r#"[{"id":"chart","shown":true},{"id":"plan","shown":true},{"id":"wellness","shown":true},{"id":"week","shown":true},{"id":"calendar","shown":true},{"id":"season","shown":true},{"id":"performance","shown":true},{"id":"trends","shown":true}]"#;

        let layout = resolve(Screen::Fitness, Some(stored));

        let at = |id: &str| layout.iter().position(|b| b.id == id).unwrap();
        assert_eq!(at("plan"), 1);
        assert!(at("plan") < at("week"));
    }

    #[test]
    fn a_fitness_layout_that_hid_trends_before_the_split_keeps_its_cards_hidden() {
        let stored = r#"[{"id":"chart","shown":true},{"id":"wellness","shown":true},{"id":"plan","shown":true},{"id":"week","shown":true},{"id":"calendar","shown":true},{"id":"season","shown":true},{"id":"performance","shown":true},{"id":"trends","shown":false}]"#;

        let layout = resolve(Screen::Fitness, Some(stored));

        let find = |id: &str| layout.iter().find(|b| b.id == id).unwrap();
        assert!(!find("trends").shown);
        assert!(!find("thresholds").shown);
        assert!(!find("decoupling").shown);
        assert!(find("volume").shown);
        assert!(find("season").shown);
        let at = |id: &str| layout.iter().position(|b| b.id == id).unwrap();
        assert!(at("performance") < at("thresholds") && at("thresholds") < at("decoupling"));
    }

    #[test]
    fn a_fitness_layout_that_showed_trends_before_the_split_shows_the_new_cards() {
        let stored = r#"[{"id":"chart","shown":true},{"id":"performance","shown":true},{"id":"trends","shown":true}]"#;

        let layout = resolve(Screen::Fitness, Some(stored));

        assert!(layout.iter().all(|b| b.shown));
    }

    #[test]
    fn a_choice_stored_for_the_split_cards_wins_over_trends() {
        let stored = r#"[{"id":"trends","shown":false},{"id":"thresholds","shown":true},{"id":"decoupling","shown":false}]"#;

        let layout = resolve(Screen::Fitness, Some(stored));

        let find = |id: &str| layout.iter().find(|b| b.id == id).unwrap();
        assert!(find("thresholds").shown);
        assert!(!find("decoupling").shown);
    }

    #[test]
    fn a_stored_fitness_layout_naming_a_removed_block_reads_back_without_it() {
        let stored = r#"[{"id":"chart","shown":true},{"id":"wellness","shown":true},{"id":"definitions","shown":true},{"id":"week","shown":true},{"id":"season","shown":false},{"id":"trends","shown":true}]"#;

        let layout = resolve(Screen::Fitness, Some(stored));

        assert_eq!(layout.len(), 11);
        assert!(!ids(&layout).contains(&"definitions"));
        let at = |id: &str| layout.iter().position(|b| b.id == id).unwrap();
        assert!(at("chart") < at("wellness") && at("wellness") < at("week"));
        assert!(!layout.iter().find(|b| b.id == "season").unwrap().shown);
        assert!(layout.iter().find(|b| b.id == "trends").unwrap().shown);

        let again = encode(
            Screen::Fitness,
            &layout
                .iter()
                .map(|b| choice(&b.id, b.shown))
                .collect::<Vec<_>>(),
        );
        assert_eq!(resolve(Screen::Fitness, Some(&again)), layout);
    }

    #[test]
    fn the_activity_registry_shows_its_cards_and_no_lane_by_default() {
        let layout = resolve(Screen::Activity, None);

        let shown: Vec<&str> = layout
            .iter()
            .filter(|b| b.shown)
            .map(|b| b.id.as_str())
            .collect();
        assert_eq!(shown, ["chart", "zones", "stats"]);
        assert_eq!(layout.iter().filter(|b| b.anchor).count(), 1);
        assert_eq!(Screen::Activity.settings_key(), "veloq-layout-activity");
        assert!(
            preset_choices(Purpose::Lean, Screen::Activity)
                .iter()
                .all(|c| c.shown == !c.id.starts_with("lane_"))
        );
    }

    #[test]
    fn the_route_registry_shows_every_block_and_anchors_the_chart() {
        let layout = resolve(Screen::Route, None);

        assert_eq!(
            ids(&layout),
            [
                "stats",
                "directions",
                "performance",
                "calendar",
                "history",
                "export"
            ]
        );
        assert!(layout.iter().all(|b| b.shown));
        assert_eq!(layout.iter().filter(|b| b.anchor).count(), 1);
        assert!(
            layout
                .iter()
                .find(|b| b.id == "performance")
                .unwrap()
                .anchor
        );
        assert_eq!(Screen::from_name("route"), Some(Screen::Route));
        assert_eq!(Screen::Route.settings_key(), "veloq-layout-route");
    }

    #[test]
    fn the_insights_registry_has_every_category_and_anchors_the_comparison() {
        let layout = resolve(Screen::Insights, None);

        assert_eq!(layout.len(), 11);
        assert!(layout.iter().all(|b| b.shown));
        let anchors: Vec<&str> = layout
            .iter()
            .filter(|b| b.anchor)
            .map(|b| b.id.as_str())
            .collect();
        assert_eq!(anchors, ["period_comparison"]);
        assert_eq!(Screen::from_name("insights"), Some(Screen::Insights));
        assert_eq!(Screen::Insights.settings_key(), "veloq-layout-insights");
    }

    #[test]
    fn a_hidden_insight_category_is_flagged_and_the_others_keep_their_order() {
        let stored = encode(
            Screen::Insights,
            &[choice("section_pr", false), choice("route", true)],
        );

        let layout = resolve(Screen::Insights, Some(&stored));

        let hidden = layout.iter().find(|b| b.id == "section_pr").unwrap();
        assert!(!hidden.shown);
        let default_layout = resolve(Screen::Insights, None);
        let rest: Vec<&str> = ids(&layout)
            .into_iter()
            .filter(|id| *id != "section_pr")
            .collect();
        let default_rest: Vec<&str> = ids(&default_layout)
            .into_iter()
            .filter(|id| *id != "section_pr")
            .collect();
        assert_eq!(rest, default_rest);
    }

    #[test]
    fn the_insights_anchor_cannot_be_hidden() {
        let stored = encode(Screen::Insights, &[choice("period_comparison", false)]);

        let layout = resolve(Screen::Insights, Some(&stored));

        let anchor = layout.iter().find(|b| b.id == "period_comparison").unwrap();
        assert!(anchor.shown);
    }

    #[test]
    fn an_anchor_cannot_be_hidden() {
        let stored = encode(
            Screen::Section,
            &[choice("performance", false), choice("calendar", true)],
        );

        let layout = resolve(Screen::Section, Some(&stored));

        let performance = layout.iter().find(|b| b.id == "performance").unwrap();
        assert!(performance.shown);
    }

    #[test]
    fn an_unknown_id_is_dropped() {
        let stored = r#"[{"id":"gone","shown":true},{"id":"laps","shown":false}]"#;

        let layout = resolve(Screen::Section, Some(stored));

        assert!(!ids(&layout).contains(&"gone"));
        assert_eq!(ids(&layout), ["performance", "efforts", "efficiency"]);
    }

    #[test]
    fn a_repeated_id_keeps_its_first_place() {
        let stored = r#"[{"id":"efforts","shown":false},{"id":"efforts","shown":true}]"#;

        let layout = resolve(Screen::Section, Some(stored));

        assert_eq!(layout.iter().filter(|b| b.id == "efforts").count(), 1);
        assert!(!layout.iter().find(|b| b.id == "efforts").unwrap().shown);
    }

    #[test]
    fn a_block_the_stored_list_lacks_takes_its_default_place_shown() {
        // Written by a build that had no "performance" block: the anchor goes before "efforts",
        // which ranks after it by default.
        let stored = r#"[{"id":"efforts","shown":true}]"#;

        let layout = resolve(Screen::Section, Some(stored));

        assert_eq!(ids(&layout), ["performance", "efforts", "efficiency"]);
        assert!(layout[0].shown && layout[0].anchor);
    }

    #[test]
    fn a_value_that_is_not_a_list_is_nothing_stored() {
        for stored in ["", "not json", "{}", "42", r#"[1,2]"#, r#"[{"id":7}]"#] {
            assert_eq!(
                ids(&resolve(Screen::Section, Some(stored))),
                ids(&resolve(Screen::Section, None)),
                "stored: {stored}"
            );
        }
    }

    #[test]
    fn encoding_what_a_read_returns_is_stable() {
        let first = encode(
            Screen::Section,
            &[choice("export", false), choice("junk", true)],
        );
        let layout = resolve(Screen::Section, Some(&first));
        let again = encode(
            Screen::Section,
            &layout
                .iter()
                .map(|b| choice(&b.id, b.shown))
                .collect::<Vec<_>>(),
        );

        assert_eq!(first, again);
    }

    #[test]
    fn a_stored_layout_is_read_back_through_the_settings_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER)",
        )
        .unwrap();
        assert_eq!(
            ids(&read(&conn, Screen::Section)),
            ids(&resolve(Screen::Section, None))
        );

        let stored = encode(Screen::Section, &[choice("efforts", false)]);
        crate::persistence::settings::set_settings_on(
            &conn,
            &[(Screen::Section.settings_key().to_string(), stored)],
        )
        .unwrap();

        let layout = read(&conn, Screen::Section);
        assert_eq!(ids(&layout), ["performance", "efforts", "efficiency"]);
        assert!(!layout.iter().find(|b| b.id == "efforts").unwrap().shown);
    }

    /// Scenario: the library holds rides and runs, and the athlete has switched runs off for
    /// section trends.
    ///
    /// Expected behaviour: the section trend lists the ride on and the run off, in the engine's
    /// family order and no others, and the period comparison, which has no sport, lists none.
    #[test]
    fn the_insights_read_lists_the_families_the_library_holds_and_which_are_on() {
        let conn = library();
        seed(&conn, "Ride", 2, 40_000.0, 5_400, false);
        seed(&conn, "Run", 2, 10_000.0, 3_000, false);
        crate::persistence::insights_sport_filter::write(
            &conn,
            crate::persistence::insights_sport_filter::SECTION_TREND,
            &[crate::FfiSportFamily::Run],
        )
        .unwrap();

        let layout = read(&conn, Screen::Insights);

        let trend = layout.iter().find(|b| b.id == "section_trend").unwrap();
        assert_eq!(
            trend.sport_families,
            [
                crate::FfiSportFamilyChoice {
                    family: crate::FfiSportFamily::Ride,
                    on: true,
                },
                crate::FfiSportFamilyChoice {
                    family: crate::FfiSportFamily::Run,
                    on: false,
                },
            ]
        );
        let comparison = layout.iter().find(|b| b.id == "period_comparison").unwrap();
        assert!(comparison.sport_families.is_empty());
    }

    /// Scenario: the athlete hides the climb from the feed card and puts the
    /// time first.
    ///
    /// Expected behaviour: the read returns the time, the distance and the
    /// hidden climb, in that order, and the time cannot be hidden.
    #[test]
    fn the_feed_card_stats_are_read_in_the_stored_order() {
        assert_eq!(
            ids(&resolve(Screen::FeedCard, None)),
            ["distance", "duration", "elevation"]
        );
        assert_eq!(Screen::from_name("feed_card"), Some(Screen::FeedCard));
        assert_eq!(Screen::FeedCard.settings_key(), "veloq-layout-feed-card");

        let conn = library();
        let stored = encode(
            Screen::FeedCard,
            &[
                choice("duration", false),
                choice("distance", true),
                choice("elevation", false),
            ],
        );
        crate::persistence::settings::set_settings_on(
            &conn,
            &[(Screen::FeedCard.settings_key().to_string(), stored)],
        )
        .unwrap();

        let layout = read(&conn, Screen::FeedCard);
        assert_eq!(ids(&layout), ["duration", "distance", "elevation"]);
        let shown: Vec<bool> = layout.iter().map(|b| b.shown).collect();
        assert_eq!(shown, [true, true, false]);
        assert!(layout[0].anchor);
    }

    #[test]
    fn a_screen_is_found_by_its_name() {
        assert_eq!(Screen::from_name("section"), Some(Screen::Section));
        assert_eq!(Screen::from_name("nowhere"), None);
    }

    fn library() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER);
             CREATE TABLE activity_metrics (activity_id TEXT PRIMARY KEY, distance REAL NOT NULL,
                 moving_time INTEGER NOT NULL, sport_type TEXT NOT NULL);
             CREATE TABLE gps_tracks (activity_id TEXT PRIMARY KEY);
             CREATE TABLE exercise_sets (activity_id TEXT NOT NULL, set_order INTEGER NOT NULL);
             CREATE TABLE pool_swims (activity_id TEXT PRIMARY KEY, pool_length_m REAL);
             CREATE TABLE section_activities (section_id TEXT NOT NULL, activity_id TEXT NOT NULL,
                 start_index INTEGER NOT NULL DEFAULT 0);",
        )
        .unwrap();
        conn
    }

    /// `count` activities of `sport`, each `distance` metres and `secs` long, with a GPS track
    /// when `gps`, and `attempts` section visits each.
    fn seed(conn: &Connection, sport: &str, count: usize, distance: f64, secs: i64, gps: bool) {
        for n in 0..count {
            let id = format!("{sport}-{n}-{distance}");
            conn.execute(
                "INSERT INTO activity_metrics VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![id, distance, secs, sport],
            )
            .unwrap();
            if gps {
                conn.execute("INSERT INTO gps_tracks VALUES (?1)", [&id])
                    .unwrap();
            }
        }
    }

    fn visit_sections(conn: &Connection, sport: &str) {
        let mut stmt = conn
            .prepare("SELECT activity_id FROM activity_metrics WHERE sport_type = ?1")
            .unwrap();
        let rows: Vec<String> = stmt
            .query_map([sport], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        for id in rows {
            conn.execute(
                "INSERT INTO section_activities (section_id, activity_id) VALUES ('s', ?1)",
                [id],
            )
            .unwrap();
        }
    }

    #[test]
    fn every_preset_decodes_to_valid_ids_and_keeps_an_anchor_shown() {
        for &purpose in Purpose::ALL {
            for &screen in Screen::ALL {
                let table = preset_choices(purpose, screen);
                let known: Vec<&str> = screen.registry().iter().map(|s| s.id).collect();
                assert!(
                    table.iter().all(|c| known.contains(&c.id.as_str())),
                    "{purpose:?}"
                );
                let layout = resolve(screen, Some(&encode(screen, &table)));
                assert_eq!(layout.len(), known.len(), "{purpose:?}");
                assert!(layout.iter().any(|b| b.anchor && b.shown), "{purpose:?}");
            }
        }
    }

    #[test]
    fn lean_is_the_registry_default() {
        let conn = library();
        assert_eq!(read(&conn, Screen::Section), resolve(Screen::Section, None));
        assert_eq!(Purpose::from_name("lean"), Some(Purpose::Lean));
    }

    /// Writes one library shape into a fresh connection.
    type Shape = Box<dyn Fn(&Connection)>;

    #[test]
    fn each_purpose_is_inferred_from_a_library_of_that_shape() {
        let cases: [(&str, Shape); 6] = [
            (
                "racer",
                Box::new(|c| {
                    seed(c, "Ride", 20, 40_000.0, 5400, true);
                    visit_sections(c, "Ride");
                }),
            ),
            (
                "endurance",
                Box::new(|c| seed(c, "Ride", 20, 120_000.0, 14_400, true)),
            ),
            (
                "commuter",
                Box::new(|c| seed(c, "Ride", 20, 9_000.0, 1500, true)),
            ),
            (
                "strength",
                Box::new(|c| {
                    seed(c, "WeightTraining", 15, 0.0, 3000, false);
                    seed(c, "Ride", 5, 30_000.0, 4000, true);
                    for n in 0..15 {
                        c.execute(
                            "INSERT INTO exercise_sets VALUES (?1, 0)",
                            [format!("WeightTraining-{n}-0")],
                        )
                        .unwrap();
                    }
                }),
            ),
            (
                "pool_and_track",
                Box::new(|c| {
                    seed(c, "Swim", 15, 1500.0, 2400, false);
                    for n in 0..15 {
                        c.execute(
                            "INSERT INTO pool_swims VALUES (?1, 25.0)",
                            [format!("Swim-{n}-1500")],
                        )
                        .unwrap();
                    }
                }),
            ),
            (
                "data",
                Box::new(|c| seed(c, "VirtualRide", 20, 30_000.0, 3600, false)),
            ),
        ];
        for (name, build) in cases {
            let conn = library();
            build(&conn);
            assert_eq!(infer(&conn).name(), name);
        }
    }

    #[test]
    fn a_small_library_infers_lean() {
        let conn = library();
        seed(&conn, "Run", 3, 5000.0, 1800, true);
        assert_eq!(infer(&conn), Purpose::Lean);
        assert_eq!(infer(&library()), Purpose::Lean);
    }

    #[test]
    fn an_inferred_preset_never_overwrites_a_stored_layout() {
        let conn = library();
        seed(&conn, "VirtualRide", 20, 30_000.0, 3600, false);
        let stored = encode(Screen::Section, &[choice("efforts", false)]);
        crate::persistence::settings::set_settings_on(
            &conn,
            &[(Screen::Section.settings_key().to_string(), stored.clone())],
        )
        .unwrap();

        assert_eq!(
            read(&conn, Screen::Section),
            resolve(Screen::Section, Some(&stored))
        );
        assert_eq!(purpose_state(&conn).purpose, Purpose::Data);
        assert!(purpose_state(&conn).custom);
    }

    #[test]
    fn choosing_a_purpose_lays_out_every_screen_and_clears_custom() {
        let conn = library();
        seed(&conn, "VirtualRide", 20, 30_000.0, 3600, false);
        let stored = encode(Screen::Section, &[choice("efforts", false)]);
        crate::persistence::settings::set_settings_on(
            &conn,
            &[(Screen::Section.settings_key().to_string(), stored)],
        )
        .unwrap();

        set_purpose(&conn, Purpose::Strength).unwrap();

        let state = purpose_state(&conn);
        assert_eq!(state.purpose, Purpose::Strength);
        assert!(!state.inferred && !state.custom);
        assert_eq!(
            read(&conn, Screen::Section),
            resolve(
                Screen::Section,
                Some(&encode(
                    Screen::Section,
                    &preset_choices(Purpose::Strength, Screen::Section)
                ))
            )
        );
    }

    #[test]
    fn an_edit_after_a_preset_is_custom_and_a_reset_returns_to_the_preset() {
        let conn = library();
        set_purpose(&conn, Purpose::Racer).unwrap();
        let preset = read(&conn, Screen::Section);
        let edited: Vec<FfiLayoutChoice> = preset
            .iter()
            .map(|b| choice(&b.id, !b.shown || b.anchor))
            .collect();
        crate::persistence::settings::set_settings_on(
            &conn,
            &[(
                Screen::Section.settings_key().to_string(),
                encode(Screen::Section, &edited),
            )],
        )
        .unwrap();
        assert!(purpose_state(&conn).custom);

        reset_layout(&conn, Screen::Section).unwrap();

        assert!(!purpose_state(&conn).custom);
        assert_eq!(read(&conn, Screen::Section), preset);
    }

    #[test]
    fn storing_the_preset_layout_unchanged_is_not_custom() {
        let conn = library();
        set_purpose(&conn, Purpose::Racer).unwrap();
        let same: Vec<FfiLayoutChoice> = read(&conn, Screen::Section)
            .iter()
            .map(|b| choice(&b.id, b.shown))
            .collect();
        crate::persistence::settings::set_settings_on(
            &conn,
            &[(
                Screen::Section.settings_key().to_string(),
                encode(Screen::Section, &same),
            )],
        )
        .unwrap();
        assert!(!purpose_state(&conn).custom);
    }
}
