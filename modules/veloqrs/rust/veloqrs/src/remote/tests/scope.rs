//! Which scope each method needs, and how a set of scopes is spelled.

use super::*;
use crate::remote::protocol::METHODS;

#[test]
fn every_method_needs_the_scope_its_effect_calls_for() {
    for method in METHODS {
        let needed = required(method.name);
        let expected = match method.name {
            "section.delete" | "section.removeName" | "strength.deleteWorkout" => Scope::Delete,
            "import.begin" | "import.commit" | "import.confirm" | "import.cancel"
            | "import.stop" => Scope::Import,
            name if name.starts_with("export.") => Scope::Read,
            _ if method.is_write() => Scope::Edit,
            _ => Scope::Read,
        };
        assert_eq!(needed, expected, "{}", method.name);
    }
}

#[test]
fn a_method_the_table_does_not_know_needs_only_read() {
    assert_eq!(required("nothing.at.all"), Scope::Read);
}

#[test]
fn a_set_always_holds_read_and_spells_itself_in_one_order() {
    let set = Scopes::parse(["import", "edit"]).unwrap();
    assert_eq!(set.words(), ["read", "edit", "import"]);
    assert_eq!(set.column(), "read,edit,import");
    assert_eq!(Scopes::parse([]).unwrap(), Scopes::READ_ONLY);
    assert_eq!(Scopes::from_column(&set.column()), Some(set));
    assert_eq!(Scopes::LEGACY.column(), "read,edit,import,delete");
}

#[test]
fn a_word_that_is_not_a_scope_names_no_set() {
    assert_eq!(Scopes::parse(["edit", "admin"]), None);
    assert_eq!(Scopes::from_column("read,root"), None);
    assert_eq!(Scopes::from_column(""), Some(Scopes::READ_ONLY));
}

#[test]
fn narrowing_never_adds_a_right_the_device_did_not_ask() {
    let asked = Scopes::parse(["edit"]).unwrap();
    let granted = Scopes::parse(["edit", "import", "delete"]).unwrap();
    assert_eq!(asked.narrowed_to(granted).words(), ["read", "edit"]);
    assert_eq!(asked.narrowed_to(Scopes::READ_ONLY), Scopes::READ_ONLY);
}

#[test]
fn a_refusal_names_the_scope_that_is_missing() {
    let held = Scopes::parse(["edit"]).unwrap();
    assert_eq!(refusal(Some(held), "section.rename"), None);
    assert_eq!(refusal(Some(held), "section.list"), None);
    assert_eq!(
        refusal(Some(held), "section.removeName").as_deref(),
        Some("not permitted: this device has no delete scope")
    );
    assert_eq!(
        refusal(Some(held), "import.begin").as_deref(),
        Some("not permitted: this device has no import scope")
    );
}

#[test]
fn a_device_that_is_not_linked_is_refused_whatever_it_asks() {
    assert_eq!(refusal(None, "section.list").as_deref(), Some("not linked"));
}
