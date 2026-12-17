//! The windows and limits the reads are asked for, from the computer's clock.

use std::sync::LazyLock;

use serde_json::{Value, json};
use veloq_link::window::{day_of, end_of_day, start_of_day};

pub const DAY: i64 = 86_400;

/// The most rows the phone answers in one page of a list.
pub const PAGE: usize = 100;

/// The most activities one comparison holds.
pub const MOST_COMPARED: usize = 10;

/// The limits and window lengths `insights.data` is asked for: the file the app
/// and the Connect page build theirs from, so the dashboard shows the insights
/// they show.
static INSIGHTS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../../../src/features/insights/lib/insightsAsk.json"
    ))
    .expect("the built-in insights ask is JSON")
});

/// The first and last second of the `days` days ending with the one `now` is
/// in, `back` such spans earlier.
#[must_use]
pub fn span(now: i64, days: i64, back: i64) -> (i64, i64) {
    let last = now - back * days * DAY;
    (
        start_of_day(last - (days.max(1) - 1) * DAY),
        end_of_day(last),
    )
}

fn range((start, end): (i64, i64)) -> Value {
    json!({ "startTs": start as f64, "endTs": end as f64 })
}

/// What `insights.data` is asked, as the app asks it. The bounds at zero are
/// the engine's to fill.
#[must_use]
pub fn insights(now: i64, include_sections: bool) -> Value {
    let length = |name: &str| INSIGHTS[name].as_i64().unwrap_or_default();
    let weeks: Vec<Value> = (0..length("strengthWeeks"))
        .rev()
        .map(|back| range(span(now, 7, back)))
        .collect();
    let mut ask = INSIGHTS["limits"].clone();
    let clock = json!({
        "currentStart": 0.0,
        "currentEnd": now as f64,
        "prevStart": 0.0,
        "prevEnd": 0.0,
        "chronicStart": 0.0,
        "todayStart": start_of_day(now) as f64,
        "includeSections": include_sections,
        "strengthMonth": range(span(now, length("strengthMonthDays"), 0)),
        "strengthWeeks": weeks,
        "wellnessOldest": day_of(now - length("wellnessBackDays") * DAY),
        "wellnessNewest": day_of(now),
    });
    if let (Some(ask), Value::Object(clock)) = (ask.as_object_mut(), clock) {
        ask.extend(clock);
    }
    ask
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2024-03-01 12:00:00, the day after a leap day.
    const NOW: i64 = 1_709_294_400;

    #[test]
    fn a_span_is_whole_days_ending_today_and_meets_the_one_before() {
        let (start, end) = span(NOW, 7, 0);
        assert_eq!(
            (day_of(start), day_of(end)),
            ("2024-02-24".into(), "2024-03-01".into())
        );
        assert_eq!(span(NOW, 7, 1).1 + 1, start);
        assert_eq!(span(NOW, 1, 0).0, start_of_day(NOW));
    }

    #[test]
    fn the_insights_ask_holds_the_apps_limits_and_windows_to_today() {
        let ask = insights(NOW, true);
        assert_eq!(ask["currentEnd"], NOW as f64);
        assert_eq!(ask["wellnessNewest"], "2024-03-01");
        assert_eq!(ask["strengthWeeks"].as_array().unwrap().len(), 4);
        assert_eq!(ask["strengthWeeks"][3], range(span(NOW, 7, 0)));
        assert_eq!(ask["includeSections"], true);
        for (name, limit) in INSIGHTS["limits"].as_object().unwrap() {
            assert_eq!(&ask[name], limit, "{name}");
        }
    }
}
