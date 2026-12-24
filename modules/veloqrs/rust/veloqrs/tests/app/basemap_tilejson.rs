//! Resolving a vector source's dated tile template from its TileJSON.
//!
//! OpenFreeMap serves its planet tiles from a snapshot segment the TileJSON
//! names, `planet/20260906_080001_pt/{z}/{x}/{y}.pbf`, and answers the
//! unversioned path with a 200 and an empty body. So the template Rust fills a
//! tile from cannot be built at style time: it has to come out of the TileJSON
//! after that resolves.
//!
//! Keeping the resolved template is what makes the store work with the radio
//! off. Measured at this origin on 2026-09-14: an old segment serves its own
//! vintage for at least a week and then falls through to the latest, and tiles
//! carry `cache-control: max-age=315360000`. So a stored template never draws
//! empty, which is the objection that kept this on the page.
//!
//! Run: `cargo test --test app -p veloqrs -- basemap_tilejson::`

use std::sync::MutexGuard;

use tempfile::TempDir;
use veloqrs::basemap::{TEMPLATE_REFRESH, resolve_template_at, set_template, tile_template_for};

/// The live TileJSON, trimmed to the fields the resolve reads. Taken from
/// tiles.openfreemap.org/planet on 2026-09-14.
const PLANET_TILEJSON: &str = r#"{
  "tilejson": "3.0.0",
  "tiles": ["https://tiles.openfreemap.org/planet/20260906_080001_pt/{z}/{x}/{y}.pbf"],
  "minzoom": 0,
  "maxzoom": 14
}"#;

const SEPTEMBER: &str = "https://tiles.openfreemap.org/planet/20260906_080001_pt/{z}/{x}/{y}.pbf";
/// A wall time to resolve at, in seconds since the epoch.
const T0: u64 = 1_790_000_000;

/// The first second a template resolved at `T0` is due a refresh.
fn after_the_interval() -> u64 {
    T0 + TEMPLATE_REFRESH.as_secs()
}

/// Register the vector source the way the page does.
fn planet() {
    set_template(
        "openfreemap".to_string(),
        "https://tiles.openfreemap.org/planet".to_string(),
    );
}

/// The store path, the template registry and the resolved-template map are all
/// process-wide, so these run one at a time or each one reads what another left.
/// A store of this test's own, with no resolved template held over from the
/// last one.
fn store_at(dir: &TempDir) -> MutexGuard<'static, ()> {
    let guard = super::serial_state();
    veloqrs::basemap::set_path(dir.path().to_string_lossy().into_owned());
    veloqrs::basemap::forget_resolved_templates();
    guard
}

/// Offline once the held template is due a refresh: the fetch is tried, fails,
/// and the stored template stands rather than nothing.
#[test]
fn a_failed_refresh_falls_back_to_the_stored_template() {
    let dir = TempDir::new().expect("tempdir");
    let _serial = store_at(&dir);
    planet();
    let resolved = resolve_template_at("openfreemap", T0, |_url| Ok(PLANET_TILEJSON.to_string()));
    assert!(resolved.is_some());

    // A fresh process: the in-memory registry is empty and only the sidecar
    // the first resolve wrote is left.
    veloqrs::basemap::forget_resolved_templates();
    planet();

    let mut asks = 0;
    let offline = resolve_template_at("openfreemap", after_the_interval(), |_url| {
        asks += 1;
        Err("offline".to_string())
    });

    assert_eq!(asks, 1, "a template past its interval was not refreshed");
    assert_eq!(
        offline, resolved,
        "a refresh that could not reach the host dropped the template it had"
    );
}

/// With nothing kept for a source, every miss used to read the sidecar from
/// disk again. It is read once per store: an entry it gains afterwards comes
/// only from a resolve, which holds the template in memory too.
#[test]
fn a_source_with_nothing_kept_reads_the_sidecar_once() {
    let dir = TempDir::new().expect("tempdir");
    let _serial = store_at(&dir);
    planet();

    assert_eq!(tile_template_for("openfreemap"), None);
    std::fs::write(
        dir.path().join("tile-templates.json"),
        format!(r#"{{"openfreemap":"{SEPTEMBER}"}}"#),
    )
    .unwrap();
    assert_eq!(
        tile_template_for("openfreemap"),
        None,
        "the sidecar was read again on a later miss"
    );

    veloqrs::basemap::set_path(dir.path().to_string_lossy().into_owned());
    assert_eq!(
        tile_template_for("openfreemap").as_deref(),
        Some(SEPTEMBER),
        "a store set afresh did not read its own sidecar"
    );
}

/// A template handed over for a source is held only when it is https, so a page
/// cannot move a source's tiles onto plain HTTP.
#[test]
fn a_cleartext_template_is_not_held() {
    let dir = TempDir::new().expect("tempdir");
    let _serial = store_at(&dir);
    set_template(
        "cleartext-source".to_string(),
        "http://tiles.example/{z}/{x}/{y}.png".to_string(),
    );
    assert_eq!(veloqrs::basemap::template_for("cleartext-source"), None);

    set_template(
        "cleartext-source".to_string(),
        "https://tiles.example/{z}/{x}/{y}.png".to_string(),
    );
    assert!(veloqrs::basemap::template_for("cleartext-source").is_some());
    set_template(
        "cleartext-source".to_string(),
        "http://tiles.example/{z}/{x}/{y}.png".to_string(),
    );
    assert_eq!(veloqrs::basemap::template_for("cleartext-source"), None);
}

/// A TileJSON that names a cleartext template would move every tile of the
/// source onto plain HTTP for as long as it is held. It is refused as naming no
/// template: with none held there is nothing to fill from, and with one held
/// that one stands.
#[test]
fn a_tilejson_naming_a_cleartext_template_is_refused() {
    const CLEARTEXT: &str =
        r#"{"tiles": ["http://tiles.openfreemap.org/planet/x/{z}/{x}/{y}.pbf"]}"#;
    let dir = TempDir::new().expect("tempdir");
    let _serial = store_at(&dir);
    planet();

    let unheld = resolve_template_at("openfreemap", T0, |_url| Ok(CLEARTEXT.to_string()));
    assert_eq!(unheld, None, "a cleartext template was taken");

    veloqrs::basemap::forget_resolved_templates();
    planet();
    let held = resolve_template_at("openfreemap", T0 + 3_600, |_url| {
        Ok(PLANET_TILEJSON.to_string())
    });
    assert_eq!(held.as_deref(), Some(SEPTEMBER));

    let refreshed = resolve_template_at(
        "openfreemap",
        T0 + 3_600 + TEMPLATE_REFRESH.as_secs(),
        |_url| Ok(CLEARTEXT.to_string()),
    );
    assert_eq!(
        refreshed.as_deref(),
        Some(SEPTEMBER),
        "a cleartext refresh replaced the held template"
    );
    assert_eq!(tile_template_for("openfreemap").as_deref(), Some(SEPTEMBER));
}
