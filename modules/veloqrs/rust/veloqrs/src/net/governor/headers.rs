//! What a request says and what an answer says back: the auth header, the rate
//! limit headers, and the class of a refusal.

/// How a request authenticates to intervals.icu.
pub enum AuthMethod<'a> {
    /// OAuth bearer token.
    Bearer(&'a str),
    /// Personal API key, sent as HTTP Basic `API_KEY:<key>`.
    ApiKey(&'a str),
    /// A Garmin Personal key, sent as `ApiKey <key>` to exchange it for a
    /// token.
    GarminKey(&'a str),
}

/// Build the `Authorization` header value for the given method. Single source of
/// truth for auth-header construction (previously duplicated across http.rs,
/// ffi.rs, strength.rs and the TS layer).
pub fn format_auth_header(method: AuthMethod<'_>) -> String {
    match method {
        AuthMethod::Bearer(token) => format!("Bearer {}", token),
        AuthMethod::ApiKey(key) => {
            use base64::Engine;
            let encoded =
                base64::engine::general_purpose::STANDARD.encode(format!("API_KEY:{}", key));
            format!("Basic {}", encoded)
        }
        AuthMethod::GarminKey(key) => format!("ApiKey {}", key),
    }
}

/// What a response says about rate: `Retry-After` on a 429, and the
/// `X-RateLimit-Limit` and `X-RateLimit-Remaining` pair when the application
/// sends one.
///
/// The edge refusal measured 2026-09-05 on the API-key path carries
/// `Retry-After: 1`, no `via` header, an empty body and no budget pair. The
/// application's own quota refusal has not been measured, and the published
/// rate limit description singles out the per-IP limit as the one that sends
/// no budget headers. So the pair is read when it arrives and its absence means
/// the budget is unknown, never that it is healthy. A malformed or absent value
/// is `None`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RateBudget {
    pub retry_after_secs: Option<u64>,
    pub limit: Option<RateWindows>,
    pub remaining: Option<RateWindows>,
}

/// One budget header's two figures: the rolling 15-minute window first, the
/// UTC day second.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RateWindows {
    pub fifteen_minutes: u64,
    pub daily: u64,
}

/// Parse `Retry-After: <seconds>` and the `X-RateLimit-Limit` and
/// `X-RateLimit-Remaining` pairs.
pub fn parse_rate_headers(
    retry_after: Option<&str>,
    limit: Option<&str>,
    remaining: Option<&str>,
) -> RateBudget {
    RateBudget {
        retry_after_secs: retry_after.and_then(|s| s.trim().parse().ok()),
        limit: limit.and_then(parse_rate_windows),
        remaining: remaining.and_then(parse_rate_windows),
    }
}

/// Parse `<15-minute>,<daily>`. Anything but exactly two integers is `None`,
/// since a single figure cannot say which window it counts.
pub(super) fn parse_rate_windows(value: &str) -> Option<RateWindows> {
    let (fifteen_minutes, daily) = value.split_once(',')?;
    Some(RateWindows {
        fifteen_minutes: fifteen_minutes.trim().parse().ok()?,
        daily: daily.trim().parse().ok()?,
    })
}

/// What a 429 was, read from what it carried.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// The edge's burst allowance: a short `Retry-After`, never through the
    /// application, empty. Retried inline.
    EdgeBurst,
    /// The application's quota, or a refusal that repeats. Holds the backfill.
    AppQuota,
}

/// Longest `Retry-After` an edge burst refusal carries.
pub(super) const EDGE_BURST_MAX_RETRY_AFTER_SECS: u64 = 5;

/// Classify a 429. `via` is the response's `via` header, `consecutive` counts
/// this refusal with those before it since the last success, so 1 is the
/// first.
///
/// An edge burst is a `Retry-After` of five seconds or less, no `via` header,
/// no budget pair and an empty body, and it is the first refusal in a row.
/// Anything that passed through the application, a longer or missing
/// `Retry-After`, or a second refusal in a row is the application's quota.
pub fn classify_refusal(
    budget: &RateBudget,
    via: Option<&str>,
    body: &[u8],
    consecutive: u32,
) -> Refusal {
    let short = budget
        .retry_after_secs
        .is_some_and(|secs| secs <= EDGE_BURST_MAX_RETRY_AFTER_SECS);
    let at_the_edge =
        via.is_none() && body.is_empty() && budget.limit.is_none() && budget.remaining.is_none();
    if consecutive <= 1 && short && at_the_edge {
        Refusal::EdgeBurst
    } else {
        Refusal::AppQuota
    }
}
