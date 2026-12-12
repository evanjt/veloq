//! The reads an agent is offered, and the link methods each one asks.
//!
//! A tool returns what the engine has already summarised: no streams and no
//! screen-sized reads, which would fill an agent's context. Dates come from the
//! client's clock through the shared window arithmetic.

use serde_json::{Value, json};
use veloq_link::window::{end_of_day, start_of_day, summary_params, wellness_params};

/// One link read: the label its result goes under, the method and the params.
pub type Read = (&'static str, &'static str, Value);

/// The most activities one `activities` call returns.
const MAX_ACTIVITIES: u64 = 20;

fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required },
    })
}

/// The tools, as `tools/list` answers them.
pub fn list() -> Vec<Value> {
    let days = json!({ "type": "integer", "minimum": 1, "maximum": 365 });
    let id = json!({ "type": "string", "description": "An activity id from `activities`." });
    vec![
        tool(
            "library",
            "What the library holds, how far it has synced, and the athlete's profile.",
            json!({}),
            &[],
        ),
        tool(
            "activities",
            "A page of activities, newest first, narrowed by a search text.",
            json!({
                "limit": { "type": "integer", "minimum": 1, "maximum": MAX_ACTIVITIES },
                "offset": { "type": "integer", "minimum": 0 },
                "needle": { "type": "string", "description": "Matches the name and the sport." },
            }),
            &[],
        ),
        tool(
            "activity",
            "One activity's stored record.",
            json!({ "id": id }),
            &["id"],
        ),
        tool(
            "activity_detail",
            "The detail screen's data for one activity.",
            json!({ "id": id }),
            &["id"],
        ),
        tool(
            "this_week",
            "This week's totals against last week's.",
            json!({}),
            &[],
        ),
        tool(
            "daily_load",
            "The training load of each day with activities.",
            json!({ "days": days }),
            &["days"],
        ),
        tool(
            "wellness",
            "Daily wellness rows with fitness, fatigue and form.",
            json!({ "days": days }),
            &["days"],
        ),
        tool(
            "best_efforts",
            "The best efforts over a window of days.",
            json!({ "days": days }),
            &["days"],
        ),
    ]
}

fn text<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args[key]
        .as_str()
        .ok_or_else(|| format!("{key} is required"))
}

fn days(args: &Value) -> Result<u32, String> {
    let days = args["days"].as_u64().ok_or("days is required")?;
    u32::try_from(days)
        .ok()
        .filter(|d| (1..=365).contains(d))
        .ok_or("days is 1 to 365".into())
}

/// The reads one tool call makes, `now_wall` being the client's clock in
/// wall-clock seconds.
pub fn plan(name: &str, args: &Value, now_wall: i64) -> Result<Vec<Read>, String> {
    Ok(match name {
        "library" => vec![
            ("coverage", "status.coverage", json!({})),
            ("sync", "status.sync", json!({})),
            ("profile", "settings.profile", json!({})),
        ],
        "activities" => {
            let limit = args["limit"]
                .as_u64()
                .unwrap_or(10)
                .clamp(1, MAX_ACTIVITIES);
            let mut ask = json!({ "limit": limit, "offset": args["offset"].as_u64().unwrap_or(0) });
            if let Some(needle) = args["needle"].as_str() {
                ask["needle"] = json!(needle);
            }
            vec![("activities", "feed.page", ask)]
        }
        "activity" => vec![(
            "activity",
            "activity.record",
            json!({ "id": text(args, "id")? }),
        )],
        "activity_detail" => vec![(
            "activity",
            "activity.detail",
            json!({ "id": text(args, "id")? }),
        )],
        "this_week" => vec![("week", "feed.summary", summary_params(now_wall))],
        "daily_load" => {
            let first = now_wall - (i64::from(days(args)?) - 1) * 86_400;
            let window = json!({ "startTs": start_of_day(first) as f64, "endTs": end_of_day(now_wall) as f64 });
            vec![("loads", "fitness.loads", window)]
        }
        "wellness" => vec![(
            "wellness",
            "fitness.wellness",
            wellness_params(now_wall, days(args)?),
        )],
        "best_efforts" => vec![(
            "efforts",
            "fitness.bestEfforts",
            json!({ "days": days(args)? }),
        )],
        other => return Err(format!("unknown tool: {other}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use veloq_link::window::day_of;

    const NOW: i64 = 1_709_294_400;

    #[test]
    fn a_page_of_activities_is_cut_to_what_an_agent_can_hold() {
        let reads = plan(
            "activities",
            &json!({ "limit": 500, "needle": "Ride" }),
            NOW,
        )
        .unwrap();
        assert_eq!(reads[0].1, "feed.page");
        assert_eq!(
            reads[0].2,
            json!({ "limit": 20, "offset": 0, "needle": "Ride" })
        );
    }

    #[test]
    fn a_window_is_counted_back_from_the_clients_today() {
        let reads = plan("daily_load", &json!({ "days": 7 }), NOW).unwrap();
        assert_eq!(
            day_of(reads[0].2["startTs"].as_f64().unwrap() as i64),
            "2024-02-24"
        );
        assert_eq!(
            day_of(reads[0].2["endTs"].as_f64().unwrap() as i64),
            "2024-03-01"
        );
    }

    #[test]
    fn a_missing_or_wild_argument_is_refused_before_anything_is_asked() {
        assert_eq!(
            plan("activity", &json!({}), NOW),
            Err("id is required".into())
        );
        assert!(plan("wellness", &json!({ "days": 4000 }), NOW).is_err());
        assert!(plan("shell", &json!({}), NOW).is_err());
    }

    #[test]
    fn every_listed_tool_has_a_plan() {
        for tool in list() {
            let args = json!({ "id": "a1", "days": 7 });
            assert!(
                plan(tool["name"].as_str().unwrap(), &args, NOW).is_ok(),
                "{tool}"
            );
        }
    }
}
