//! The requests a client sends and the replies and events it reads back.
//!
//! A request is one JSON text message: `{"id", "method", "params", "protocol"}`.
//! A reply carries the same `id` and either a `result` or an `error`. The phone
//! also sends events under id 0: a change to the library and, before it ends a
//! connection, a farewell that says why.

use serde_json::{Value, json};

/// The newest version of the request, answer and reply-frame shapes this build
/// speaks. A method added within a version is additive; a method removed or
/// reshaped bumps it, and so does any change to the frame layout or its
/// encoding. The engine's tests pin the wire format to this number, so a
/// change to the wire format without a bump fails.
pub const PROTOCOL_VERSION: u32 = 4;

/// The oldest version this build still answers. The support window is this
/// version through [`PROTOCOL_VERSION`]. A client and a phone each name a range
/// in `link.hello` and speak the highest version both hold.
pub const MIN_PROTOCOL_VERSION: u32 = 2;

/// The first version whose replies are binary frames. Before it a reply is one
/// text message.
pub const FRAMED_FROM: u32 = 3;

/// The most asks one connection may have outstanding, queued or running. The
/// next is answered with [`BUSY`] at once and is not run.
pub const MAX_OUTSTANDING: usize = 16;

/// The most bytes one `export.read` answers, and so the length a client asks
/// for each read of an export.
pub const EXPORT_READ_BYTES: u64 = 1024 * 1024;

/// The error a connection answers an ask with when [`MAX_OUTSTANDING`] are
/// already outstanding.
pub const BUSY: &str = "busy";

/// The error an ask is refused with when its id is not one a frame can carry.
pub const BAD_ID: &str = "bad id";

/// The error a request is answered with when it names a protocol version the
/// phone does not speak.
pub const VERSION: &str = "version";

/// The highest version in both `min..=max` and this build's own range, or None
/// when the two do not meet or `min` is above `max`.
pub fn negotiate(min: u32, max: u32) -> Option<u32> {
    let highest = max.min(PROTOCOL_VERSION);
    (min <= max && highest >= MIN_PROTOCOL_VERSION.max(min)).then_some(highest)
}

/// Whether `version` is one this build speaks.
pub fn in_window(version: u64) -> bool {
    (u64::from(MIN_PROTOCOL_VERSION)..=u64::from(PROTOCOL_VERSION)).contains(&version)
}

/// One request as the text to send.
pub fn ask(id: u32, method: &str, params: &Value, protocol: u32) -> String {
    ask_have(id, method, params, protocol, None)
}

/// One request that also names the [`result_digest`](crate::digest::result_digest)
/// of the result the client holds for the same method and arguments. A phone
/// that finds its own answer has that digest replies `same` and no result; a
/// phone below protocol 4 ignores the field and answers whole.
pub fn ask_have(
    id: u32,
    method: &str,
    params: &Value,
    protocol: u32,
    have: Option<&str>,
) -> String {
    let mut request = json!({ "id": id, "method": method, "params": params, "protocol": protocol });
    if let Some(have) = have {
        request["have"] = json!(have);
    }
    request.to_string()
}

/// The `link.hello` a computer client sends first: the range it speaks and what
/// it says it is. The phone shows the name and version as the client's own
/// claim, never as verified.
pub fn hello_params(tool: &str, tool_version: &str) -> Value {
    json!({
        "protocol": PROTOCOL_VERSION,
        "minProtocol": MIN_PROTOCOL_VERSION,
        "page": tool,
        "client": { "kind": "tool", "userAgent": null, "tool": tool, "toolVersion": tool_version },
    })
}

/// Why the phone ended a connection, as its farewell names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Farewell {
    /// The app left the foreground.
    Background,
    /// The remote link was switched off.
    SwitchedOff,
    /// This client was removed from the linked devices.
    Removed,
    /// The athlete ended the connection.
    Disconnected,
    /// The athlete declined or cancelled the pairing.
    Declined,
}

impl Farewell {
    fn from_word(word: &str) -> Option<Self> {
        Some(match word {
            "background" => Self::Background,
            "switchedOff" => Self::SwitchedOff,
            "removed" => Self::Removed,
            "disconnected" => Self::Disconnected,
            "declined" => Self::Declined,
            _ => return None,
        })
    }

    /// What to tell the person at the keyboard.
    pub fn advice(self) -> &'static str {
        match self {
            Self::Background => "Veloq left the front of the phone: open Veloq and try again.",
            Self::SwitchedOff => "The link is switched off in Veloq: switch it on and try again.",
            Self::Removed => "This device was removed in Veloq: pair it again.",
            Self::Disconnected => {
                "The connection was ended on the phone: connect again when you want it back."
            }
            Self::Declined => "The pairing was declined on the phone.",
        }
    }
}

/// What came back on the channel.
#[derive(Debug, Clone, PartialEq)]
pub enum Reply {
    /// The answer to ask `id`, with the digest of the result text as the
    /// reply carried it.
    Answer {
        id: u32,
        result: Value,
        digest: String,
    },
    /// The result of ask `id` is the one the ask's `have` named.
    Same { id: u32 },
    /// Ask `id` was answered with an error.
    Error { id: u32, error: String },
    /// The phone refused the version: its own range.
    Refused { min: u32, max: u32 },
    /// The phone is about to end the connection.
    Farewell(Option<Farewell>),
    /// A change to the library, which a client holding reads may refresh.
    Changed,
}

/// Read one reply or event from its JSON text. None for text that is neither.
pub fn parse_reply(text: &str) -> Option<Reply> {
    let value: Value = serde_json::from_str(text).ok()?;
    if value["event"] == "farewell" {
        let reason = value["reason"].as_str().and_then(Farewell::from_word);
        return Some(Reply::Farewell(reason));
    }
    let id = value["id"].as_u64().and_then(|id| u32::try_from(id).ok());
    let Some(id) = id.filter(|id| *id != 0) else {
        return value["event"].is_string().then_some(Reply::Changed);
    };
    if value.get("same") == Some(&Value::Bool(true)) {
        return Some(Reply::Same { id });
    }
    match value.get("error").and_then(Value::as_str) {
        Some(VERSION) => Some(Reply::Refused {
            min: value["minProtocol"].as_u64()? as u32,
            max: value["maxProtocol"].as_u64()? as u32,
        }),
        Some(error) => Some(Reply::Error {
            id,
            error: error.to_owned(),
        }),
        None => {
            let digest = serde_json::from_str::<
                std::collections::HashMap<&str, &serde_json::value::RawValue>,
            >(text)
            .ok()
            .and_then(|fields| {
                fields
                    .get("result")
                    .map(|raw| crate::digest::result_digest(raw.get()))
            })
            .unwrap_or_default();
            Some(Reply::Answer {
                id,
                result: value["result"].clone(),
                digest,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_range_that_meets_the_builds_speaks_its_highest_version() {
        assert_eq!(negotiate(2, 4), Some(PROTOCOL_VERSION));
        assert_eq!(negotiate(1, 2), Some(2));
        assert_eq!(negotiate(5, 9), None);
        assert_eq!(negotiate(3, 2), None);
    }

    #[test]
    fn replies_events_and_refusals_are_told_apart() {
        assert_eq!(
            parse_reply(r#"{"id":4,"result":{"a":1}}"#),
            Some(Reply::Answer {
                id: 4,
                result: json!({ "a": 1 }),
                digest: crate::digest::result_digest(r#"{"a":1}"#),
            })
        );
        assert_eq!(
            parse_reply(r#"{"id":4,"same":true}"#),
            Some(Reply::Same { id: 4 })
        );
        assert_eq!(
            parse_reply(r#"{"id":4,"error":"busy"}"#),
            Some(Reply::Error {
                id: 4,
                error: "busy".into()
            })
        );
        assert_eq!(
            parse_reply(r#"{"id":4,"error":"version","minProtocol":5,"maxProtocol":6}"#),
            Some(Reply::Refused { min: 5, max: 6 })
        );
        assert_eq!(
            parse_reply(r#"{"event":"farewell","reason":"removed"}"#),
            Some(Reply::Farewell(Some(Farewell::Removed)))
        );
        assert_eq!(
            parse_reply(r#"{"event":"farewell","reason":"somethingNew"}"#),
            Some(Reply::Farewell(None))
        );
        assert_eq!(parse_reply("not json"), None);
    }
}
