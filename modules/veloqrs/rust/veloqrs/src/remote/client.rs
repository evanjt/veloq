//! What a linked client says it is, read from its `link.hello`.
//!
//! The description is the client's own claim. A browser sends its user agent
//! and the phone reads the browser and system from it, a computer tool sends
//! its name and version. Nothing here is verified, and the screen that shows
//! it says so.

use super::protocol::FfiLinkClient;
use crate::persistence::linked_devices::Client;

/// The longest text kept for any one field.
const FIELD_LIMIT: usize = 64;

/// The longest user agent read.
const AGENT_LIMIT: usize = 512;

/// What the client says it is, or none when it names no kind the phone knows.
pub fn describe(client: &FfiLinkClient) -> Option<Client> {
    match client.kind.as_str() {
        "browser" => {
            let agent: String = client
                .user_agent
                .as_deref()
                .unwrap_or_default()
                .chars()
                .take(AGENT_LIMIT)
                .collect();
            Some(Client {
                kind: "browser".into(),
                browser: browser_of(&agent).map(str::to_owned),
                os: system_of(&agent).map(str::to_owned),
                tool: None,
                tool_version: None,
                keeps_copy: client.keeps_copy,
            })
        }
        "tool" => Some(Client {
            kind: "tool".into(),
            browser: None,
            os: None,
            tool: clean(client.tool.as_deref()),
            tool_version: clean(client.tool_version.as_deref()),
            keeps_copy: None,
        }),
        _ => None,
    }
}

/// Text with control characters dropped and its length held, none when
/// nothing is left.
fn clean(text: Option<&str>) -> Option<String> {
    let kept: String = text?
        .chars()
        .filter(|c| !c.is_control())
        .take(FIELD_LIMIT)
        .collect();
    let kept = kept.trim();
    (!kept.is_empty()).then(|| kept.to_owned())
}

/// The browser a user agent names. The order matters: most browsers also
/// name the ones they are built on.
fn browser_of(agent: &str) -> Option<&'static str> {
    [
        ("Edg/", "Edge"),
        ("EdgA/", "Edge"),
        ("OPR/", "Opera"),
        ("Firefox/", "Firefox"),
        ("FxiOS/", "Firefox"),
        ("Chrome/", "Chrome"),
        ("CriOS/", "Chrome"),
        ("Safari/", "Safari"),
    ]
    .into_iter()
    .find(|(marker, _)| agent.contains(marker))
    .map(|(_, name)| name)
}

/// The system a user agent names.
fn system_of(agent: &str) -> Option<&'static str> {
    [
        ("Android", "Android"),
        ("iPhone", "iOS"),
        ("iPad", "iOS"),
        ("Windows", "Windows"),
        ("CrOS", "ChromeOS"),
        ("Mac OS X", "macOS"),
        ("Linux", "Linux"),
    ]
    .into_iter()
    .find(|(marker, _)| agent.contains(marker))
    .map(|(_, name)| name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn browser(agent: &str) -> FfiLinkClient {
        FfiLinkClient {
            kind: "browser".into(),
            user_agent: Some(agent.into()),
            tool: None,
            tool_version: None,
            keeps_copy: None,
        }
    }

    #[test]
    fn a_browsers_hello_carries_whether_it_keeps_a_copy_and_none_when_it_is_silent() {
        for keeps in [Some(true), Some(false), None] {
            let hello = FfiLinkClient {
                keeps_copy: keeps,
                ..browser("curl-like")
            };
            assert_eq!(describe(&hello).unwrap().keeps_copy, keeps);
        }
    }
}
