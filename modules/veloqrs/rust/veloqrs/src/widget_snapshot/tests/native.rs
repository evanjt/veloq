use super::super::*;
use crate::test_globals::serial_global_state;

fn context() -> FfiWidgetContext {
    FfiWidgetContext {
        locale: "fr".to_string(),
        is_metric: true,
        strings: [("metrics.form", "Forme"), ("time.today", "Aujourd'hui")]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        record_shortcuts: vec![RecordShortcut {
            r#type: "Ride".to_string(),
            label: "Vélo".to_string(),
            url: "veloq://recording/Ride?from=quickstart".to_string(),
            glyph: "ride".to_string(),
        }],
        insights: vec![WidgetInsight {
            id: "pr-1".to_string(),
            category: "section_pr".to_string(),
            title: "Nouveau record".to_string(),
            subtitle: "Col du Pas".to_string(),
            icon: "trophy".to_string(),
            tone: "positive".to_string(),
            url: "veloq://section/s1".to_string(),
        }],
        ..FfiWidgetContext::default()
    }
}

fn store_ride(id: &str, name: &str, date: i64) {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_activity_metrics(vec![crate::ActivityMetrics {
                activity_id: id.to_string(),
                name: name.to_string(),
                date,
                distance: 42_195.0,
                moving_time: 5_400,
                elapsed_time: 5_600,
                elevation_gain: 310.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".to_string(),
                training_load: Some(88.0),
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("the metrics");
    })
    .expect("the engine");
}

fn store_context(ctx: &FfiWidgetContext) -> bool {
    crate::persistence::with_persistent_engine(|engine| engine.set_widget_context(ctx))
        .expect("the engine")
        .expect("the write")
}

/// Scenario: the app stored its context on an earlier run, then a ride is
/// pushed with the app killed and the worker stores it.
///
/// Expected behaviour: the snapshot composed with no JavaScript names the new
/// ride, in the words the app stored, so the widget shows it within a minute
/// rather than on the next launch.
#[test]
fn a_pushed_ride_is_on_the_snapshot_composed_from_the_stored_context() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_native.db");
    store_context(&context());
    store_ride("i900", "Morning Ride", Clock::now().now_wall_seconds);

    let json = native_snapshot_json().expect("a snapshot");
    let snapshot: serde_json::Value = serde_json::from_str(&json).expect("JSON a widget can read");

    assert_eq!(snapshot["latest"]["activityId"], "i900");
    assert_eq!(snapshot["latest"]["name"], "Morning Ride");
    assert_eq!(snapshot["latest"]["distanceLabel"], "42.2 km");
    assert_eq!(snapshot["latest"]["dateLabel"], "Aujourd'hui");
    assert_eq!(snapshot["emptyLibrary"], false);
    assert_eq!(snapshot["locale"], "fr");
    assert_eq!(snapshot["display"]["metricLabels"]["form"], "Forme");
    assert_eq!(snapshot["recordShortcuts"][0]["label"], "Vélo");
    assert_eq!(snapshot["insights"][0]["title"], "Nouveau record");
    assert_eq!(snapshot["insights"][0]["url"], "veloq://section/s1");
    assert_eq!(snapshot["insights"].as_array().map(Vec::len), Some(1));
    assert_eq!(snapshot["schemaVersion"], SCHEMA_VERSION);
    crate::persistence::clear_persistent_engine();
}

#[test]
fn with_the_engine_closed_there_is_no_snapshot_to_write() {
    let _guard = serial_global_state();
    crate::persistence::clear_persistent_engine();

    assert_eq!(native_snapshot_json(), None);
}

/// A row that no longer parses, from an older or newer build, reads as no
/// context rather than as a snapshot of keys.
#[test]
fn a_stored_context_that_does_not_parse_reads_as_none() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_bad_context.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_setting(
                crate::persistence::settings::settings_keys::WIDGET_CONTEXT,
                "[1, 2",
            )
            .expect("the write");
    })
    .expect("the engine");

    assert_eq!(native_snapshot_json(), None);
    crate::persistence::clear_persistent_engine();
}

/// Scenario: the library is wiped for the next athlete, then a push for them
/// arrives before the app has run.
///
/// Expected behaviour: the stored context went with the library, so the worker
/// writes no widget carrying the previous athlete's sports and settings.
#[test]
fn a_wiped_library_takes_the_stored_context_with_it() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_wipe.db");
    store_context(&context());
    store_ride("i900", "Morning Ride", Clock::now().now_wall_seconds);

    crate::persistence::with_persistent_engine(|engine| engine.clear().expect("the wipe"))
        .expect("the engine");

    assert_eq!(native_snapshot_json(), None);
    crate::persistence::clear_persistent_engine();
}

/// Scenario: the app stored its context with the summary card on fitness, then
/// the athlete set the card to HRV. One widget was placed with no choice of its
/// own, another picked form as its hero.
///
/// Expected behaviour: the snapshot's card is the athlete's current choice,
/// read from the engine and not from the stale context, so the first widget
/// follows it. The metrics a placement composes its own card from are all
/// still there, so the second keeps its pick.
#[test]
fn a_widget_follows_the_stored_card_choice_and_a_placement_keeps_its_own() {
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_card_choice.db");
    store_context(&FfiWidgetContext {
        summary_card: Some(SummaryPrefs {
            enabled: true,
            hero_metric: "fitness".to_string(),
            show_sparkline: true,
            show_fatigue_line: false,
            supporting_metrics: vec!["ftp".to_string()],
            period: "1m".to_string(),
        }),
        ..context()
    });
    crate::persistence::with_persistent_engine(|engine| {
        crate::persistence::summary_card_choice::write(
            &engine.db,
            SummaryPrefs {
                enabled: true,
                hero_metric: "hrv".to_string(),
                show_sparkline: false,
                show_fatigue_line: false,
                supporting_metrics: vec!["rhr".to_string()],
                period: "1m".to_string(),
            },
        )
    })
    .expect("the engine")
    .expect("the write");

    let json = native_snapshot_json().expect("a snapshot");
    let snapshot: serde_json::Value = serde_json::from_str(&json).expect("JSON a widget can read");

    let card = &snapshot["summaryCard"];
    assert_eq!(card["hero"]["id"], "hrv");
    assert_eq!(card["sparkline"], "none");
    let supporting: Vec<&str> = card["entries"]
        .as_array()
        .expect("entries")
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(supporting, ["rhr"]);

    let offered: Vec<&str> = snapshot["summaryMetrics"]
        .as_array()
        .expect("the metrics a placement composes from")
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    for own_pick in ["fitness", "form", "ftp"] {
        assert!(offered.contains(&own_pick), "{own_pick} in {offered:?}");
    }
}

/// Scenario: a Garmin-only library with ride alerts on, the background check
/// chosen or not.
///
/// Expected behaviour: the snapshot carries the engine's own answer on whether
/// the check runs, so a widget draws its refresh control only where a tap has
/// a run to start, without opening the engine itself.
#[test]
fn the_snapshot_says_whether_the_background_check_is_wanted() {
    use crate::persistence::settings::settings_keys;
    let _guard = serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("widget_check_wanted.db");
    store_context(&context());
    store_ride("i900", "Morning Ride", Clock::now().now_wall_seconds);
    let wanted = |as_of_last_sync: bool| -> serde_json::Value {
        let json = if as_of_last_sync {
            native_snapshot_json_as_of_last_sync()
        } else {
            native_snapshot_json()
        }
        .expect("a snapshot");
        serde_json::from_str::<serde_json::Value>(&json).expect("JSON")["garminCheckWanted"].clone()
    };

    assert_eq!(wanted(false), false);
    assert_eq!(wanted(true), false);

    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_setting(
                settings_keys::NOTIFICATION_PREFERENCES,
                r#"{"enabled":true}"#,
            )
            .expect("the preferences");
        engine
            .set_setting(
                settings_keys::EXPERIMENTAL,
                r#"{"features":{"garminBackgroundCheck":true}}"#,
            )
            .expect("the switch");
    })
    .expect("the engine");

    assert_eq!(wanted(false), true);
    assert_eq!(wanted(true), true);
    crate::persistence::clear_persistent_engine();
}
