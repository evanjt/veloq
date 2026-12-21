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
