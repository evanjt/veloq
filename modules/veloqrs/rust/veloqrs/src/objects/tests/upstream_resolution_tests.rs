use super::resolve_upstream;

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_key_with_no_stored_server_id_names_nothing_upstream() {
    let cases = [
        (
            "a_local_key_with_no_stored_server_id_names_nothing_upstream",
            "local-ab12",
        ),
        (
            "an_imported_key_with_no_stored_server_id_names_nothing_upstream",
            "src-file-a",
        ),
    ];
    for (label, key) in cases {
        assert_eq!(resolve_upstream(key, None), None, "{label}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_local_key_resolves_to_the_server_id_recorded_for_it() {
    assert_eq!(
        resolve_upstream("local-ab12", Some("i77".to_string())),
        Some("i77".to_string())
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_server_key_with_no_row_falls_back_to_itself() {
    assert_eq!(resolve_upstream("i5", None), Some("i5".to_string()));
}
