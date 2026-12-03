//! What Garmin's account settings say about the account a key belongs to.

/// The account's name in Garmin's settings answer: the first `displayName`
/// that is text and not blank, at any depth, trimmed.
pub(crate) fn display_name_in(settings: &serde_json::Value) -> Option<String> {
    match settings {
        serde_json::Value::Object(map) => {
            let named = match map.get("displayName") {
                Some(serde_json::Value::String(name)) if !name.trim().is_empty() => {
                    Some(name.trim().to_string())
                }
                _ => None,
            };
            named.or_else(|| map.values().find_map(display_name_in))
        }
        serde_json::Value::Array(items) => items.iter().find_map(display_name_in),
        _ => None,
    }
}

/// The top-level key that names the account a Garmin key belongs to, in a
/// token's claims or in Garmin's settings answer. A Personal key's token
/// carries it; the settings answer carries no id. The issued key's `client_id`
/// and the token's `jti` name the key and the token, so neither outlives a
/// regenerated key and neither is read here.
const ACCOUNT_ID_KEY: &str = "garmin_guid";

/// The account id [`ACCOUNT_ID_KEY`] names at the top level, as text. A blank
/// string, a zero and a value that is neither text nor a whole number name
/// nothing, so a placeholder never becomes an identity.
pub(crate) fn account_id_in(value: &serde_json::Value) -> Option<String> {
    match value.as_object()?.get(ACCOUNT_ID_KEY)? {
        serde_json::Value::String(id) if !id.trim().is_empty() => Some(id.trim().to_string()),
        serde_json::Value::Number(id) => id.as_u64().filter(|n| *n > 0).map(|n| n.to_string()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_display_name_is_read_from_the_top_level() {
        let settings = json!({"displayName": "Invented Athlete", "locale": "en-GB"});
        assert_eq!(
            display_name_in(&settings).as_deref(),
            Some("Invented Athlete")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_display_name_is_found_under_a_nested_object_or_list() {
        let nested = json!({"userData": {"unitSystem": "metric"}, "profile": {"displayName": "Invented Athlete"}});
        assert_eq!(
            display_name_in(&nested).as_deref(),
            Some("Invented Athlete")
        );
        let listed = json!([{"locale": "en"}, {"displayName": "Invented Athlete"}]);
        assert_eq!(
            display_name_in(&listed).as_deref(),
            Some("Invented Athlete")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_blank_or_non_text_display_name_names_nothing() {
        assert_eq!(display_name_in(&json!({"displayName": "  "})), None);
        assert_eq!(display_name_in(&json!({"displayName": 12})), None);
        assert_eq!(display_name_in(&json!({"locale": "en"})), None);
        assert_eq!(display_name_in(&json!(null)), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_display_name_is_trimmed() {
        assert_eq!(
            display_name_in(&json!({"displayName": "  Invented Athlete \n"})).as_deref(),
            Some("Invented Athlete")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_account_id_is_the_guid_claim_of_a_personal_key_token() {
        let claims = json!({
            "managed_status": "invented",
            "iss": "https://invented.example",
            "revocation_eligibility": true,
            "client_type": "invented",
            "garmin_guid": " 3f1a9c2e-invented-guid ",
            "client_id": "invented-client",
            "premium_features": ["invented"],
            "client_ecosystem": "invented",
            "scope": "invented",
            "ldrd": false,
            "exp": 1,
            "iat": 0,
            "jti": "invented-token"
        });
        assert_eq!(
            account_id_in(&claims).as_deref(),
            Some("3f1a9c2e-invented-guid")
        );
        assert_eq!(
            account_id_in(&json!({"garmin_guid": 41})).as_deref(),
            Some("41")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_issued_key_the_token_and_the_guessed_names_name_no_account() {
        assert_eq!(
            account_id_in(&json!({"client_id": "invented-client", "jti": "invented-token"})),
            None
        );
        assert_eq!(
            account_id_in(&json!({"sub": "invented", "userId": 41, "userProfilePk": "77"})),
            None
        );
        assert_eq!(
            account_id_in(&json!({"displayName": "Invented Athlete", "locale": "en-GB"})),
            None
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_blank_zero_or_non_scalar_account_id_names_nobody() {
        assert_eq!(account_id_in(&json!({"garmin_guid": "  "})), None);
        assert_eq!(account_id_in(&json!({"garmin_guid": 0})), None);
        assert_eq!(account_id_in(&json!({"garmin_guid": -3})), None);
        assert_eq!(account_id_in(&json!({"garmin_guid": 1.5})), None);
        assert_eq!(account_id_in(&json!({"garmin_guid": {"id": 4}})), None);
        assert_eq!(account_id_in(&json!(["garmin_guid"])), None);
        assert_eq!(account_id_in(&json!(null)), None);
    }
}
