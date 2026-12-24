//! What a scripted phone answers: a small library with a figure in every tab,
//! one with nothing in it, and one whose answers lack every member.

use std::collections::HashMap;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};

type Answers = HashMap<&'static str, Value>;

/// Every read a tab makes.
const READS: [&str; 26] = [
    "settings.profile",
    "settings.get",
    "fitness.screen",
    "insights.data",
    "feed.page",
    "activity.streams",
    "activity.intervals",
    "activity.sections",
    "fitness.wellness",
    "fitness.bestEfforts",
    "routes.screen",
    "section.detail",
    "section.performance",
    "route.detail",
    "route.performance",
    "calendar.screen",
    "insights.plannedEvents",
    "fitness.zones",
    "fitness.curveSet",
    "strength.screen",
    "strength.workouts",
    "compare.series",
    "status.library",
    "status.sync",
    "recordings.list",
    "status.linkedDevices",
];

fn doubles(values: &[f64]) -> String {
    STANDARD.encode(
        values
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect::<Vec<_>>(),
    )
}

fn singles(values: &[f32]) -> String {
    STANDARD.encode(
        values
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect::<Vec<_>>(),
    )
}

fn stats(count: u32, hours: f64, metres: f64, load: f64) -> Value {
    json!({
        "count": count,
        "totalDuration": hours * 3_600.0,
        "totalDistance": metres,
        "totalTss": load,
    })
}

fn compared(current: Value) -> Value {
    let trend =
        |percent: Value, change: f64| json!({ "glyph": "", "percent": percent, "change": change });
    json!({
        "currentStats": current,
        "previousStats": stats(3, 4.0, 127_000.0, 280.0),
        "count": trend(json!(33), 1.0),
        "duration": trend(json!(33), 4_800.0),
        "distance": trend(json!(12), 15_300.0),
        "load": trend(Value::Null, 320.0),
        "currentCoverage": "loaded",
        "previousCoverage": "loaded",
    })
}

/// The fitness screen of a week `week_distance` metres long.
pub fn fitness_screen(week_distance: f64) -> Value {
    let week = compared(stats(4, 5.0 + 1.0 / 3.0, week_distance, 320.0));
    let longer = compared(stats(15, 21.0, 512_000.0, 1_240.0));
    let pace = |text: &str| json!({ "metricText": text, "imperialText": "6:46" });
    let span = |days: u32| json!({ "days": days, "run": pace("4:12"), "swim": null });
    json!({
        "comparisons": {
            "week": week,
            "month": longer,
            "threeMonths": longer,
            "sixMonths": longer,
        },
        "seasonYear": longer,
        "months": [
            { "year": 2024, "month": 5, "stats": stats(16, 24.0, 600_000.0, 1_300.0) },
            { "year": 2024, "month": 6, "stats": stats(7, 9.5, 238_000.0, 610.0) },
        ],
        "ftpTrend": {
            "latestFtp": 262.0,
            "deltaWatts": 6.0,
            "lookbackDays": 42,
            "history": [{ "value": 256.0 }, { "value": 262.0 }],
        },
        "thresholdPaces": [span(42), span(90), span(180), span(365)],
        "weeklyHours": [
            { "weekStart": "2024-06-03", "hours": [{ "family": "ride", "hours": 4.5 }] },
            { "weekStart": "2024-06-10", "hours": [{ "family": "run", "hours": 1.25 }] },
        ],
    })
}

fn insights() -> Value {
    json!({
        "form": {
            "date": "2024-06-12",
            "ctl": 54.2,
            "atl": 61.4,
            "formText": "-7",
            "formZone": "grey",
        },
        "weeklyTotals": [
            { "start": 1_717_372_800, "stats": stats(3, 4.0, 127_000.0, 280.0), "partial": false },
            { "start": 1_717_977_600, "stats": stats(4, 5.0, 142_300.0, 320.0), "partial": true },
        ],
        "recentPrs": [{
            "sectionName": "Mill bank",
            "bestTime": 238.0,
            "previousBestTime": 245.0,
            "daysAgo": 3,
            "sportType": "Ride",
        }],
        "trendSections": [{
            "sportType": "Ride",
            "sections": [{
                "sectionName": "Orchard rise",
                "trend": 1,
                "medianRecentSecs": 301.0,
                "bestTimeSecs": 288.0,
                "traversalCount": 9,
            }],
        }],
        "routeInsights": [{
            "routeName": "Canal path",
            "trend": -1,
            "trendSeconds": 42.0,
            "bestTime": 3_120.0,
            "attemptCount": 6,
            "isRecentRecord": false,
        }],
        "efficiencyTrends": [{
            "sectionName": "Orchard rise",
            "hrChangeBpm": -4.0,
            "hrChangeIntervalBpm": 2.0,
            "referencePowerWatts": 210.0,
            "effortCount": 8,
            "effortsNeeded": 0,
            "comparison": {
                "recentCount": 3,
                "baselineCount": 5,
                "baselineFrom": 1_701_475_200.0,
                "recentFrom": 1_717_200_000.0,
            },
        }],
        "weekOverWeek": { "metric": "tss", "current": 320.0, "previous": 250.0, "ratio": 0.28 },
        "weekAgainstChronic": null,
        "hrvTrend": { "latest": 62.0, "avg": 60.0, "dataPoints": 7 },
        "recentSectionChanges": [],
    })
}

fn card(id: &str, name: &str, distance: f64) -> Value {
    json!({
        "id": id,
        "name": name,
        "sportType": "Ride",
        "startDateLocal": "2024-06-11T17:30:00",
        "distance": distance,
        "movingTime": 5_400.0,
        "elevationGain": 412.0,
        "avgHr": 151.0,
        "maxHr": 178.0,
        "avgPower": 205.0,
        "normalisedPower": 221.0,
        "averageSpeed": 7.6,
        "trainingLoad": 88.0,
        "intensity": 0.84,
        "calories": 912.0,
    })
}

fn section() -> Value {
    json!({
        "id": "section-a",
        "name": "Mill bank",
        "visitCount": 14,
        "distanceMeters": 840.0,
        "avgGradePercent": 5.1,
        "elevationGainM": 43.0,
        "bestTimeSecs": 238.0,
        "lastAttempt": 1_718_127_000,
        "sportTypes": ["Ride"],
    })
}

fn performance() -> Value {
    let attempt = |id: &str, name: &str, date: i64, time: f64| {
        json!({
            "activityId": id,
            "activityName": name,
            "activityDate": date,
            "bestTime": time,
            "lapCount": 1,
            "direction": "same",
        })
    };
    let best = attempt("i1", "Quarry loop", 1_718_127_000, 238.0);
    let point = |id: &str, date: i64, time: u32, is_best: bool| {
        json!({
            "activityId": id,
            "activityDate": date,
            "sectionTime": time,
            "direction": "same",
            "isBest": is_best,
            "offScale": "none",
        })
    };
    let trend = |time: i64, value: f64| json!({ "time": time, "value": value, "upper": value + 4.0, "lower": value - 4.0 });
    json!({
        "performances": {
            "records": [attempt("i2", "Evening spin", 1_717_522_200, 245.0), best],
            "bestForwardRecord": best,
            "bestReverseRecord": null,
        },
        "chartData": { "points": [
            point("i2", 1_717_522_200, 245, false),
            point("i1", 1_718_127_000, 238, true),
        ]},
        "trendCurves": {
            "forwardTime": [trend(1_717_522_200, 245.0), trend(1_718_127_000, 239.0)],
            "reverseTime": null,
        },
    })
}

fn calendar() -> Value {
    let planned = json!({
        "name": "Long tempo",
        "day": "2024-06-13",
        "category": "workout",
        "movingTime": 5_400,
        "trainingLoad": 80.0,
        "pairedActivityId": null,
    });
    let monday = |day: &str, end: &str| {
        json!({
            "start": day,
            "end": end,
            "plannedDuration": 21_600.0,
            "plannedLoad": 400.0,
            "comparison": compared(stats(4, 5.0, 142_300.0, 320.0)),
        })
    };
    json!({
        "today": "2024-06-12",
        "days": [
            {
                "date": "2024-06-11",
                "load": { "total": 88.0, "activityCount": 1 },
                "activities": [{
                    "name": "Quarry loop",
                    "movingTime": 5_400.0,
                    "distance": 41_200.0,
                }],
                "events": [],
            },
            {
                "date": "2024-06-13",
                "load": { "total": null, "activityCount": 0 },
                "activities": [],
                "events": [planned],
            },
        ],
        "weeks": [
            monday("2024-05-20", "2024-05-26"),
            monday("2024-05-27", "2024-06-02"),
            monday("2024-06-03", "2024-06-09"),
            monday("2024-06-10", "2024-06-16"),
            monday("2024-06-17", "2024-06-23"),
        ],
    })
}

fn curves() -> Value {
    let curve = |watts: [f64; 4]| json!({ "power": { "secs": [5, 60, 300, 1_200], "watts": watts }, "pace": null });
    let effort = |watts: f64| json!({ "kind": "duration", "checkpoint": 1_200, "value": watts });
    json!({
        "curves": [curve([790.0, 430.0, 330.0, 285.0]), curve([820.0, 440.0, 350.0, 305.0])],
        "checkpoints": [{
            "kind": "duration",
            "checkpoint": 1_200,
            "windows": [
                { "effort": effort(285.0), "changeText": null },
                {
                    "effort": effort(305.0),
                    "changeText": { "metricText": "+20 W", "imperialText": "+20 W" },
                },
            ],
        }],
    })
}

fn best_efforts() -> Value {
    let activity = json!({ "activityId": "i1", "name": "Quarry loop", "date": 1_718_127_000 });
    json!({
        "sports": [
            { "sport": "Ride", "fetched": true, "efforts": [{
                "kind": "duration",
                "checkpoint": 1_200,
                "value": 280.0,
                "wattsPerKg": 3.92,
                "activity": activity,
                "isNew": true,
            }]},
            { "sport": "Run", "fetched": true, "efforts": [{
                "kind": "distance",
                "checkpoint": 5_000,
                "time": 1_122.0,
                "paceMetricText": "3:44",
                "paceImperialText": "6:01",
                "activity": activity,
                "isNew": false,
            }]},
        ],
        "climbing": [{ "sport": "Ride", "owed": 2, "bests": [
            { "label": "20m", "windowS": 1_200, "vam": 1_120.0, "wattsPerKg": 3.6, "activity": activity },
        ]}],
    })
}

fn strength() -> Value {
    json!({
        "weightSymbol": "kg",
        "summary": {
            "activityCount": 4,
            "totalSets": 48,
            "muscleVolumes": [
                { "slug": "quadriceps", "weightedSets": 12.5, "totalReps": 96, "volume": 5_400.0 },
                { "slug": "hamstring", "weightedSets": 6.0, "totalReps": 40, "volume": 2_100.0 },
            ],
            "balance": [{
                "leftSlug": "chest",
                "rightSlug": "upper-back",
                "leftWeightedSets": 8.0,
                "rightWeightedSets": 10.0,
                "status": "balanced",
            }],
        },
        "progressions": [
            { "muscleSlug": "quadriceps", "weeklyWeightedSets": [2.0, 3.0, 3.5, 4.0], "changePct": 18.0 },
        ],
    })
}

fn held() -> Value {
    let row = |year: Value, source: Value, activities: u32| {
        json!({
            "year": year,
            "source": source,
            "activities": activities,
            "withTrack": activities,
            "withStreams": activities,
            "withOriginal": 3,
        })
    };
    json!({
        "byYear": [row(json!(2024), Value::Null, 96), row(json!(2023), Value::Null, 211)],
        "bySource": [row(Value::Null, json!("garmin"), 1_204)],
        "total": row(Value::Null, Value::Null, 1_204),
    })
}

/// A library with a figure for every tab.
pub fn library() -> Answers {
    let ride = [120.0, 142.0, f64::NAN, 151.0];
    let line = |series: &str, at: f32| json!({ "series": series, "values": singles(&[at, at + 1.0, f32::NAN]) });
    let compared = |id: &str, at: f32| json!({ "id": id, "lines": [line("velocity", at), line("heartrate", 120.0 + at)] });
    HashMap::from([
        ("settings.profile", json!({ "unitSystem": "metric" })),
        ("settings.get", json!({ "values": [] })),
        ("fitness.screen", fitness_screen(142_300.0)),
        ("insights.data", insights()),
        (
            "feed.page",
            json!({
                "cards": [card("i1", "Quarry loop", 41_200.0), card("i2", "Evening spin", 18_000.0)],
                "matchedCount": 2,
                "hasMore": false,
            }),
        ),
        (
            "activity.streams",
            json!({
                "heartrate": doubles(&ride),
                "watts": doubles(&ride),
                "altitude": doubles(&ride),
                "velocitySmooth": "",
            }),
        ),
        (
            "activity.intervals",
            json!({ "intervals": { "intervals": [{
                "kind": "lap",
                "movingTime": 1_800.0,
                "distance": 13_700.0,
                "averageSpeed": 7.6,
                "averageHeartrate": 148.0,
                "averageWatts": 205.0,
            }]}}),
        ),
        ("activity.sections", json!({ "sections": [section()] })),
        (
            "fitness.wellness",
            json!({
                "days": [
                    {
                        "date": "2024-06-11",
                        "ctl": 30.0,
                        "atl": 95.0,
                        "hrv": 58.0,
                        "restingHr": 47.0,
                        "weight": 71.6,
                        "sleepSecs": 27_000,
                    },
                    {
                        "date": "2024-06-12",
                        "ctl": 54.2,
                        "atl": 61.4,
                        "hrv": 62.0,
                        "restingHr": 46.0,
                        "weight": 71.4,
                        "sleepSecs": null,
                    },
                ],
                "form": [-65.0, -7.0],
                "formText": ["-65", "-7"],
                "fitnessText": ["54", "54"],
                "fatigueText": ["60", "61"],
            }),
        ),
        ("fitness.bestEfforts", best_efforts()),
        (
            "routes.screen",
            json!({
                "filteredSectionCount": 1,
                "sections": [section()],
                "hasMoreSections": false,
                "filteredGroupCount": 1,
                "groups": [{
                    "groupId": "route-a",
                    "customName": "Canal path",
                    "activityCount": 6,
                    "distanceMeters": 18_000.0,
                    "bestTime": 3_120.0,
                }],
                "hasMoreGroups": false,
            }),
        ),
        ("section.detail", json!({ "section": section() })),
        ("section.performance", performance()),
        (
            "route.detail",
            json!({
                "group": { "activityIds": ["i1", "i2"], "bestTime": 3_120.0, "avgTime": 3_300.0 },
                "distanceMeters": 18_000.0,
                "elevationGainMeters": 60.0,
            }),
        ),
        ("route.performance", performance()),
        ("calendar.screen", calendar()),
        (
            "insights.plannedEvents",
            json!({ "events": [{
                "name": "Long tempo",
                "day": "2024-06-13",
                "movingTime": 5_400,
                "trainingLoad": 80.0,
                "pairedActivityId": null,
            }]}),
        ),
        (
            "fitness.zones",
            json!({
                "seconds": [18_000.0, 11_000.0],
                "shares": [62.0, 38.0],
                "names": ["Endurance", "Tempo"],
            }),
        ),
        ("fitness.curveSet", curves()),
        ("strength.screen", strength()),
        (
            "strength.workouts",
            json!({ "workouts": [{
                "name": "Leg day",
                "exerciseCount": 5,
                "setCount": 18,
                "lastUsedAt": 1_718_000_000,
            }]}),
        ),
        (
            "compare.series",
            json!({
                "xs": singles(&[0.0, 1_000.0, 2_000.0]),
                "activities": [compared("i1", 7.0), compared("i2", 8.0)],
            }),
        ),
        ("status.library", held()),
        (
            "status.sync",
            json!({ "state": "idle", "lastSuccessAt": "2024-06-12T06:10:00Z", "step": null }),
        ),
        (
            "recordings.list",
            json!({ "recordings": [{
                "name": "Evening spin",
                "startTime": 1_717_522_200_000_i64,
                "uploadStatus": "uploaded",
            }]}),
        ),
        (
            "status.linkedDevices",
            json!({
                "devices": [
                    { "id": "a", "name": "Desk laptop", "connectedSince": null,
                      "lastSeenAt": 1_718_000_000, "scope": ["read"] },
                ],
                "thisBrowser": "a",
            }),
        ),
    ])
}

/// A phone with nothing in its library yet: every list is empty and every figure
/// that can be absent is.
pub fn empty() -> Answers {
    let nothing = compared(stats(0, 0.0, 0.0, 0.0));
    let mut answers = hollow();
    answers.extend([
        (
            "fitness.screen",
            json!({
                "comparisons": {
                    "week": nothing,
                    "month": nothing,
                    "threeMonths": nothing,
                    "sixMonths": nothing,
                },
                "seasonYear": nothing,
                "months": [],
                "ftpTrend": { "latestFtp": null, "history": [] },
                "thresholdPaces": [],
                "weeklyHours": [],
            }),
        ),
        (
            "insights.data",
            json!({ "form": null, "weeklyTotals": [], "recentPrs": [], "trendSections": [] }),
        ),
        (
            "feed.page",
            json!({ "cards": [], "matchedCount": 0, "hasMore": false }),
        ),
        ("fitness.wellness", json!({ "days": [], "fitnessText": [] })),
        (
            "fitness.bestEfforts",
            json!({ "sports": [], "climbing": [] }),
        ),
        (
            "routes.screen",
            json!({ "sections": [], "groups": [], "filteredSectionCount": 0 }),
        ),
        (
            "calendar.screen",
            json!({ "today": "2024-06-12", "days": [], "weeks": [] }),
        ),
        (
            "fitness.zones",
            json!({ "seconds": [0.0, 0.0], "shares": [0.0, 0.0], "names": ["Endurance", "Tempo"] }),
        ),
        (
            "fitness.curveSet",
            json!({ "curves": [{ "power": null, "pace": null }], "checkpoints": [] }),
        ),
        (
            "status.library",
            json!({ "byYear": [], "bySource": [], "total": { "activities": 0 } }),
        ),
    ]);
    answers
}

/// Answers without a member a tab reads.
pub fn hollow() -> Answers {
    READS
        .into_iter()
        .map(|method| (method, json!({})))
        .collect()
}
