//! Scenario: a library is opened, reopened, and cleared for another athlete.
//!
//! Expected behaviour: the first open mints the library's own id, every later
//! open reads the same one whatever source names the library, and a clear,
//! which ends that library, mints another for the empty one that follows.

use super::*;
use crate::persistence::settings::settings_keys::{ATHLETE_ID, LIBRARY_ID};
use tempfile::TempDir;

fn library_id(engine: &PersistentEngine) -> String {
    engine
        .get_setting(LIBRARY_ID)
        .unwrap()
        .expect("every open library carries an id")
}

fn is_uuid_v4(id: &str) -> bool {
    let parts: Vec<&str> = id.split('-').collect();
    let lengths: Vec<usize> = parts.iter().map(|part| part.len()).collect();
    lengths == [8, 4, 4, 4, 12]
        && id
            .chars()
            .all(|c| c == '-' || c.is_ascii_digit() || ('a'..='f').contains(&c))
        && parts[2].starts_with('4')
        && parts[3].starts_with(['8', '9', 'a', 'b'])
}

#[test]
fn the_first_open_mints_an_id_and_a_reopen_reads_the_same_one() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let path = path.to_str().unwrap();

    let first = library_id(&PersistentEngine::new(path).unwrap());
    assert!(is_uuid_v4(&first), "{first}");

    let engine = PersistentEngine::new(path).unwrap();
    assert_eq!(library_id(&engine), first);
    engine.set_setting(ATHLETE_ID, "i4021").unwrap();
    drop(engine);

    let named = PersistentEngine::new(path).unwrap();
    assert_eq!(library_id(&named), first, "a source naming it keeps the id");
}

#[test]
fn two_libraries_carry_different_ids() {
    let a = PersistentEngine::in_memory().unwrap();
    let b = PersistentEngine::in_memory().unwrap();
    assert_ne!(library_id(&a), library_id(&b));
}

#[test]
fn a_clear_ends_the_library_and_mints_a_new_id() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let path = path.to_str().unwrap();
    let mut engine = PersistentEngine::new(path).unwrap();
    let before = library_id(&engine);

    engine.clear().unwrap();

    let after = library_id(&engine);
    assert!(is_uuid_v4(&after), "{after}");
    assert_ne!(after, before);
    drop(engine);
    assert_eq!(library_id(&PersistentEngine::new(path).unwrap()), after);
}
