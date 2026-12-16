//! Where an activity came from, and which id upstream knows it by.
//!
//! `activities.id` holds keys from four namespaces, and the key alone says
//! which: intervals.icu's own ids, keys the device minted for a recording,
//! keys the seeded demo corpora use, and keys reserved for activities read
//! from a file. Every rule that turns a key into an upstream id, or decides
//! whether a row may be asked for or compared against the census, starts
//! here. The SQL predicates that cannot call these functions name the one
//! they encode, and spell the prefixes as `'local-%'` and `'src-%'` or bind
//! the constants below.

/// The prefix every device-minted activity key carries. intervals.icu ids are
/// `i` and digits and the seeded corpora use `demo-`, so this namespace is
/// ours alone and the four can share `activities.id` without meeting.
pub const LOCAL_KEY_PREFIX: &str = "local-";

/// The prefix the seeded demo corpora give their activity keys.
pub const DEMO_KEY_PREFIX: &str = "demo-";

/// The prefix for activities read from a file rather than handed down by
/// intervals.icu. The rules below keep such a key out of every census and
/// every upstream ask, so an import is not removed on the next sync.
pub const SOURCE_KEY_PREFIX: &str = "src-";

/// The prefix a Garmin original's key carries after [`SOURCE_KEY_PREFIX`].
pub(crate) const GARMIN_KEY_PREFIX: &str = "src-garmin-";

/// The prefix an imported file's key carries after [`SOURCE_KEY_PREFIX`].
pub(crate) const FILE_KEY_PREFIX: &str = "src-file-";

/// Hex characters of the file's SHA-256 a file key carries.
pub(crate) const FILE_KEY_DIGEST_HEX: usize = 16;

/// The prefix of the library identity a Garmin-only sign-in carries in place
/// of an intervals.icu athlete id.
pub const GARMIN_LIBRARY_PREFIX: &str = "garmin:";

/// The key of the activity read from Garmin's original of `garmin_id`. Every
/// Garmin key is minted here, so the namespace stays one rule.
pub fn garmin_source_key(garmin_id: i64) -> String {
    format!("{GARMIN_KEY_PREFIX}{garmin_id}")
}

/// The key of the activity read from a file with no connector behind it: the
/// first 16 hex characters of the SHA-256 of the file's bytes, so the same
/// bytes are the same key wherever they arrive from.
#[cfg(test)]
pub fn file_source_key(bytes: &[u8]) -> String {
    file_source_key_of_digest(&file_digest(bytes))
}

/// The full SHA-256 of a file's bytes in lower-case hex, which the import's
/// record of the files it has read is keyed by, and which a computer computes
/// for the same file.
pub use veloq_import::file_digest;

/// The key of the file whose bytes have the hex SHA-256 `digest`, as
/// [`file_digest`] writes it: the first 16 hex characters under the file
/// prefix. Every file key is minted here.
pub fn file_source_key_of_digest(digest: &str) -> String {
    let prefix = digest.get(..FILE_KEY_DIGEST_HEX).unwrap_or(digest);
    format!("{FILE_KEY_PREFIX}{prefix}")
}

/// The Garmin activity id a `src-garmin-` key was minted from.
pub fn garmin_id_of_source_key(key: &str) -> Option<i64> {
    key.strip_prefix(GARMIN_KEY_PREFIX)?
        .parse::<i64>()
        .ok()
        .filter(|id| *id > 0)
}

/// The service name intervals.icu gives an activity it imported from Garmin.
const GARMIN_IMPORT_SOURCE: &str = "GARMIN_CONNECT";

/// The prefix an upload of a Garmin original writes before the Garmin id in
/// `external_id`.
const GARMIN_EXTERNAL_PREFIX: &str = "garmin:";

/// The Garmin activity id an intervals.icu activity names, from its `source`
/// and `external_id`.
///
/// intervals.icu's own Garmin import writes the bare id, and only a source that
/// is Garmin (or one the list did not name) is read that way, since another
/// service's ids are digits too. The form an upload of ours writes is
/// prefixed and names Garmin whatever the source says.
pub fn garmin_id_named(source: Option<&str>, external_id: Option<&str>) -> Option<i64> {
    let external = external_id?.trim();
    let digits = match external.strip_prefix(GARMIN_EXTERNAL_PREFIX) {
        Some(prefixed) => prefixed,
        None if source.is_none_or(|s| s == GARMIN_IMPORT_SOURCE) => external,
        None => return None,
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<i64>().ok().filter(|id| *id > 0)
}

/// The Garmin activity id of an intervals.icu activity that is Garmin's own
/// import: its `source` is Garmin's and its `external_id` is the bare Garmin
/// id, digits only. Any other activity is not one, including a Garmin original
/// this app uploaded, whose id is prefixed, and an activity from another service
/// whose id is digits too.
pub fn garmin_import_id(source: Option<&str>, external_id: Option<&str>) -> Option<i64> {
    if source? != GARMIN_IMPORT_SOURCE {
        return None;
    }
    let external = external_id?;
    if external.is_empty() || !external.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    external.parse::<i64>().ok().filter(|id| *id > 0)
}

/// Whether `source` is the service name intervals.icu gives its Garmin import.
pub fn is_garmin_import_source(source: Option<&str>) -> bool {
    source == Some(GARMIN_IMPORT_SOURCE)
}

/// The Garmin activity id of Garmin's own import: the one its `external_id`
/// names, and for an import that names none (its `external_id` is a file name)
/// the one `linked` reads from the ride's Garmin holder. An activity of another
/// source never reads `linked`.
pub fn garmin_import_id_or_linked(
    source: Option<&str>,
    external_id: Option<&str>,
    linked: impl FnOnce() -> Option<i64>,
) -> Option<i64> {
    garmin_import_id(source, external_id)
        .or_else(|| is_garmin_import_source(source).then(linked).flatten())
}

/// Which namespace an activity key belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActivityOrigin {
    /// A key intervals.icu minted, which is its own upstream id.
    Intervals,
    /// A key the device minted for a recording. Upstream knows it only by
    /// the id an upload recorded.
    Device,
    /// A key a seeded demo corpus uses. It is stored as its own upstream id,
    /// though no upstream holds it.
    Demo,
    /// A key reserved for an activity read from a file. Like a device key,
    /// upstream knows it only by the id an upload recorded.
    Source,
}

impl ActivityOrigin {
    /// Whether upstream can know the activity only through an upload's id,
    /// since this library minted the key.
    pub fn minted_here(self) -> bool {
        matches!(self, Self::Device | Self::Source)
    }
}

/// The namespace of `key`. Demo is checked first, so a demo key is never
/// read as any other origin.
pub fn origin_of(key: &str) -> ActivityOrigin {
    if key.starts_with(DEMO_KEY_PREFIX) {
        ActivityOrigin::Demo
    } else if key.starts_with(LOCAL_KEY_PREFIX) {
        ActivityOrigin::Device
    } else if key.starts_with(SOURCE_KEY_PREFIX) {
        ActivityOrigin::Source
    } else {
        ActivityOrigin::Intervals
    }
}

/// Whether intervals.icu can know an activity by this key. A device-minted
/// key, a seeded demo key and an imported key name nothing upstream, so
/// asking for any of them spends a request to learn nothing.
pub fn names_upstream_activity(activity_id: &str) -> bool {
    origin_of(activity_id) == ActivityOrigin::Intervals
}

/// The `intervals_id` the ingest writes beside a newly stored key. A key
/// minted here has none until an upload answers; every other key, demo
/// included, is recorded as its own id.
pub fn ingest_intervals_id(key: &str) -> Option<&str> {
    (!origin_of(key).minted_here()).then_some(key)
}

/// The rides the library holds that intervals.icu does not: a file imported
/// here, a Garmin original, and a recording no upload has named, each in key
/// order. A sync gives none of them back, so a backup that carries no ride
/// loses them, and the backup screen names them before such a backup is
/// chosen.
pub fn rides_intervals_does_not_hold(conn: &rusqlite::Connection) -> rusqlite::Result<Vec<String>> {
    conn.prepare_cached(&format!(
        "SELECT m.activity_id FROM activity_bodies m
         WHERE NOT {}
         ORDER BY m.activity_id",
        crate::persistence::ride_sources::NAMED_UPSTREAM_SQL
    ))?
    .query_map([], |row| row.get(0))?
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Expected behaviour: a file's key is its bytes' digest in the source
    /// namespace, the same for the same bytes and different for others.
    #[test]
    fn a_file_key_is_made_from_the_bytes_alone() {
        let key = file_source_key(b"abc");
        assert_eq!(key, "src-file-ba7816bf8f01cfea");
        assert_eq!(key, file_source_key(b"abc"));
        assert_ne!(key, file_source_key(b"abd"));
        assert_eq!(origin_of(&key), ActivityOrigin::Source);
        assert_eq!(garmin_id_of_source_key(&key), None);
    }

    struct Case {
        key: &'static str,
        origin: ActivityOrigin,
        ingest: Option<&'static str>,
    }

    const CASES: [Case; 4] = [
        Case {
            key: "i123",
            origin: ActivityOrigin::Intervals,
            ingest: Some("i123"),
        },
        Case {
            key: "local-ab",
            origin: ActivityOrigin::Device,
            ingest: None,
        },
        Case {
            key: "demo-x",
            origin: ActivityOrigin::Demo,
            ingest: Some("demo-x"),
        },
        Case {
            key: "src-file-a",
            origin: ActivityOrigin::Source,
            ingest: None,
        },
    ];

    /// Expected behaviour: a key outside the device and file namespaces is its
    /// own upstream id when it is ingested, and a key this library minted has
    /// none until an upload names it.
    #[test]
    fn a_key_is_its_own_upstream_id_unless_this_library_minted_it() {
        for case in &CASES {
            assert_eq!(origin_of(case.key), case.origin, "{}", case.key);
            assert_eq!(ingest_intervals_id(case.key), case.ingest, "{}", case.key);
        }
    }

    /// Scenario: a Garmin original is stored under a key built from Garmin's
    /// activity id.
    ///
    /// Expected behaviour: the key is in the source namespace, so no upstream
    /// queue or census names it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_key_is_built_from_the_id_in_the_source_namespace() {
        let key = garmin_source_key(18_342_901_776);
        assert_eq!(key, "src-garmin-18342901776");
        assert_eq!(origin_of(&key), ActivityOrigin::Source);
        assert!(!names_upstream_activity(&key));
        assert_eq!(ingest_intervals_id(&key), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_id_is_read_from_a_source_key_and_from_both_external_forms() {
        assert_eq!(
            garmin_id_of_source_key("src-garmin-18342901776"),
            Some(18_342_901_776)
        );
        for key in [
            "src-garmin-",
            "src-garmin-x",
            "src-garmin--4",
            "src-file-9",
            "i9",
        ] {
            assert_eq!(garmin_id_of_source_key(key), None, "{key}");
        }

        let named = |source, external| garmin_id_named(source, external);
        assert_eq!(
            named(Some("GARMIN_CONNECT"), Some("24686966034")),
            Some(24_686_966_034)
        );
        assert_eq!(named(None, Some("24686966034")), Some(24_686_966_034));
        assert_eq!(
            named(Some("OAUTH_CLIENT"), Some("garmin:24686966034")),
            Some(24_686_966_034)
        );
        assert_eq!(
            named(Some("OTHER_SERVICE"), Some("24686966034")),
            None,
            "another service's id"
        );
        for external in ["", "garmin:", "garmin:x1", "12x", "-5", "0"] {
            assert_eq!(
                named(Some("GARMIN_CONNECT"), Some(external)),
                None,
                "{external:?}"
            );
        }
        assert_eq!(named(Some("GARMIN_CONNECT"), None), None);
    }

    #[test]
    fn only_a_server_key_names_an_activity_upstream() {
        assert!(names_upstream_activity("i123"));
        for key in ["local-ab", "demo-x", "src-file-a"] {
            assert!(!names_upstream_activity(key), "{key}");
        }
    }
}
