//! Which scope each method needs, and how a set of scopes is spelled.

use super::*;
use crate::remote::protocol::METHODS;

#[test]
fn the_destructive_methods_need_delete() {
    for name in [
        "section.delete",
        "section.removeName",
        "strength.deleteWorkout",
        "labels.remove",
    ] {
        assert_eq!(required(name), Scope::Delete, "{name}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_write_is_read_scoped_only_when_it_exports() {
    for method in METHODS {
        if method.is_write() && method.scope == Scope::Read {
            assert!(
                method.name.starts_with("export.") || method.name == "link.unlink",
                "{}",
                method.name
            );
        }
        if method.is_write() && method.name.starts_with("import.") {
            assert_eq!(method.scope, Scope::Import, "{}", method.name);
        }
        if method.name == "link.unlink" {
            assert_eq!(method.scope, Scope::Read);
        }
        // Reading a document a browser wants to import is part of importing.
        if !method.is_write() && method.name != "strength.readSession" {
            assert_eq!(method.scope, Scope::Read, "{}", method.name);
        }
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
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
