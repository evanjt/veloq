//! The redirect rules every outbound client shares.
//!
//! A client that follows a redirect to any host sends the request's address,
//! and on a 307 or 308 its body, to a host the athlete was never told about.
//! Each client names the rule it needs here instead of taking the library
//! default of ten redirects anywhere.

use reqwest::Url;
use reqwest::redirect::Policy;

/// Redirects to another path on the same host and port, and never from https
/// down to http. The rule for the intervals.icu client.
pub(crate) fn same_host_policy() -> Policy {
    Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            return attempt.error("too many redirects");
        }
        let Some(from) = attempt.previous().last() else {
            return attempt.follow();
        };
        if same_host_follow(from, attempt.url()) {
            attempt.follow()
        } else {
            attempt.stop()
        }
    })
}

/// Redirects to any host provided the target is https. The rule for tile
/// hosts, which may legitimately hand a tile to another imagery host.
pub(crate) fn https_only_policy() -> Policy {
    Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            return attempt.error("too many redirects");
        }
        if attempt.url().scheme() == "https" {
            attempt.follow()
        } else {
            attempt.stop()
        }
    })
}

/// No redirect: a client holding a secret in its request body.
pub(crate) fn no_redirect() -> Policy {
    Policy::none()
}

const MAX_REDIRECTS: usize = 5;

/// Whether a client built here refuses every address that is not https. A
/// release build always does; a debug or test build admits a loopback host
/// over http (see [`admits`]) so the crate's tests can reach local fakes.
pub(crate) const HTTPS_ONLY: bool = !cfg!(debug_assertions);

/// Whether a request may leave for `url`: an https address always, and a
/// loopback host over http when `loopback_admitted`.
pub(crate) fn admits_with(url: &str, loopback_admitted: bool) -> bool {
    let Ok(parsed) = Url::parse(url) else {
        return false;
    };
    match parsed.scheme() {
        "https" => true,
        "http" => {
            loopback_admitted
                && parsed.host_str().is_some_and(|host| {
                    let host = host.trim_start_matches('[').trim_end_matches(']');
                    host.eq_ignore_ascii_case("localhost")
                        || host
                            .parse::<std::net::IpAddr>()
                            .is_ok_and(|a| a.is_loopback())
                })
        }
        _ => false,
    }
}

/// [`admits_with`] under this build's rule.
pub(crate) fn admits(url: &str) -> bool {
    admits_with(url, !HTTPS_ONLY)
}

fn same_host_follow(from: &Url, to: &Url) -> bool {
    let downgrade = from.scheme() == "https" && to.scheme() != "https";
    !downgrade
        && from.scheme() == to.scheme()
        && from.host_str() == to.host_str()
        && from.port_or_known_default() == to.port_or_known_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::prelude::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn same_host_follow_table() {
        let cases = [
            ("https://a.example/x", "https://a.example/y", true),
            ("https://a.example/x", "https://b.example/y", false),
            ("https://a.example/x", "http://a.example/y", false),
            ("https://a.example/x", "https://a.example:8443/y", false),
            ("http://a.example/x", "https://a.example/y", false),
        ];
        for (from, to, want) in cases {
            assert_eq!(
                same_host_follow(&url(from), &url(to)),
                want,
                "{from} -> {to}"
            );
        }
    }

    #[test]
    fn the_release_rule_admits_only_https() {
        let cases = [
            ("http://203.0.113.5/x", false),
            ("https://203.0.113.5/x", true),
            ("http://tiles.example/1/2/3.png", false),
            ("https://tiles.example/1/2/3.png", true),
            ("http://127.0.0.1:8080/x", false),
            ("ftp://tiles.example/x", false),
            ("not a url", false),
        ];
        for (url, want) in cases {
            assert_eq!(admits_with(url, false), want, "{url}");
        }
    }

    #[test]
    fn the_test_rule_adds_loopback_over_http_only() {
        assert!(admits_with("http://127.0.0.1:8080/x", true));
        assert!(admits_with("http://localhost:8080/x", true));
        assert!(admits_with("http://[::1]:8080/x", true));
        assert!(!admits_with("http://203.0.113.5/x", true));
        assert!(!admits_with("http://tiles.example/1/2/3.png", true));
    }

    fn client(policy: Policy) -> reqwest::Client {
        crate::runtime::in_context(|| reqwest::Client::builder().redirect(policy).build().unwrap())
    }

    #[test]
    fn a_redirect_to_another_host_is_not_requested() {
        let origin = MockServer::start();
        let elsewhere = MockServer::start();
        let target = format!("http://localhost:{}/stolen", elsewhere.port());
        origin.mock(|when, then| {
            when.path("/a");
            then.status(302).header("location", target.as_str());
        });
        let reached = elsewhere.mock(|when, then| {
            when.path("/stolen");
            then.status(200);
        });
        // 127.0.0.1 and localhost are different hosts to the rule.
        let response = crate::runtime::block_on(
            client(same_host_policy())
                .get(format!("{}/a", origin.base_url()))
                .send(),
        )
        .unwrap();
        assert_eq!(response.status(), 302);
        assert_eq!(reached.calls(), 0);
    }

    #[test]
    fn a_redirect_on_the_same_host_is_followed() {
        let origin = MockServer::start();
        origin.mock(|when, then| {
            when.path("/a");
            then.status(302).header("location", "/b");
        });
        origin.mock(|when, then| {
            when.path("/b");
            then.status(200);
        });
        let response = crate::runtime::block_on(
            client(same_host_policy())
                .get(format!("{}/a", origin.base_url()))
                .send(),
        )
        .unwrap();
        assert_eq!(response.status(), 200);
    }

    #[test]
    fn an_http_target_is_refused_by_the_https_policy() {
        let origin = MockServer::start();
        let elsewhere = MockServer::start();
        let target = elsewhere.url("/t");
        origin.mock(|when, then| {
            when.path("/a");
            then.status(302).header("location", target.as_str());
        });
        let reached = elsewhere.mock(|when, then| {
            when.path("/t");
            then.status(200);
        });
        let response =
            crate::runtime::block_on(client(https_only_policy()).get(origin.url("/a")).send())
                .unwrap();
        assert_eq!(response.status(), 302);
        assert_eq!(reached.calls(), 0);
    }
}
