//! The insights tab's read: the week and month comparisons, the section records
//! and trends, and the route changes worth a card.

use super::*;

/// Everything the insights tab is computed from.
///
/// The pooled path reads persisted rows under the same deferred-regroup
/// staleness as the other pooled screens.
pub fn insights_data(conn: &Connection, p: &crate::FfiInsightsParams) -> crate::FfiInsightsData {
    insights_data_at(conn, p)
}

pub(super) fn insights_data_at(
    conn: &Connection,
    p: &crate::FfiInsightsParams,
) -> crate::FfiInsightsData {
    use crate::persistence::fitness::derivations::efficiency_claim_evidence;
    use crate::persistence::fitness::derivations::pooled as derivations;
    use crate::persistence::sections::named::pooled as named;
    use crate::persistence::sections::queries::pooled as sections;
    use crate::persistence::sections::ranking::pooled as ranking;
    use crate::persistence::strength::pooled as strength;

    use crate::persistence::insights_sport_filter as sport_filter;

    let names = named::overlay_names(conn);
    let now_ts = p.current_end;
    let filter = sport_filter::read(conn);

    // Period stats (4 queries, all in one engine lock)
    let current_week = derivations::period_stats(
        conn,
        crate::ffi_types::int_from_wire(p.current_start),
        crate::ffi_types::int_from_wire(p.current_end),
    );
    let previous_week = derivations::period_stats(
        conn,
        crate::ffi_types::int_from_wire(p.prev_start),
        super::super::previous_week_end(p, &current_week),
    );
    let last_week = derivations::window_stats(
        conn,
        crate::ffi_types::int_from_wire(p.prev_start),
        crate::ffi_types::int_from_wire(p.current_start),
    );
    let chronic_period = derivations::window_stats(
        conn,
        crate::ffi_types::int_from_wire(p.chronic_start),
        crate::ffi_types::int_from_wire(p.prev_start),
    );

    // Trends
    let today = crate::persistence::wellness::today_iso();
    let ftp_trend = derivations::ftp_trend_to(conn, &today);
    let run_pace_trend = derivations::pace_trend(conn, "Run");

    // Recent PRs - loop stays in Rust, never crosses FFI
    let mut recent_prs = Vec::new();
    // Every pair holding a record, whatever the record category hides: the
    // stale-record exclusion and the trend overlap are about the data, so
    // hiding a card does not raise another for the same section.
    let mut record_pairs: std::collections::HashSet<(String, String)> =
        std::collections::HashSet::new();
    let available_sports = available_sport_types(conn);
    for_each_recent_record(
        conn,
        crate::ffi_types::int_from_wire(now_ts),
        crate::persistence::insights::section_pr::RECENT_WINDOW_DAYS,
        crate::persistence::insights::section_pr::MIN_OUTINGS,
        &names,
        &available_sports,
        |s, sport, perf, reverse, record, days_ago| {
            record_pairs.insert((s.id.clone(), sport.clone()));
            if filter.hides(sport_filter::SECTION_PR, sport) {
                return;
            }
            let outings = crate::persistence::records::Outings::of_result(perf);
            let standing =
                super::super::section_pr_standing(&perf.records, record, reverse, &outings);
            // One row per (section, sport): a section holds a record in
            // each sport that travels it, and neither replaces the other.
            match recent_prs
                .iter_mut()
                .find(|p: &&mut crate::FfiRecentPr| p.section_id == s.id && p.sport_type == *sport)
            {
                // A fresher duplicate of the same pair takes the row whole.
                // Every field below the section is that sport's, so
                // carrying the time over on its own would mix records.
                Some(held) if days_ago < held.days_ago => {
                    held.best_time = record.best_time;
                    held.best_estimated = record.best_estimated;
                    held.days_ago = days_ago;
                    held.achieved_date = record.activity_date.0 as f64;
                    held.traversal_count = super::super::section_traversals(&perf.records);
                    held.standing_count = standing.standing_count;
                    held.percentile_faster = standing.percentile_faster;
                    held.previous_best_time = standing.previous_best_time;
                    held.previous_best_date = standing.previous_best_date;
                    held.delta_seconds = standing.delta_seconds;
                    held.best_activity_id = Some(record.activity_id.clone());
                    held.recent_efforts = super::super::activity_series_tail(
                        crate::persistence::records::record_direction_efforts(
                            &perf.records,
                            reverse,
                        ),
                        p.history_limit,
                        |(r, time)| (time, r.activity_date.0 as f64, Some(r.activity_id.clone())),
                    );
                }
                Some(_) => {}
                None => recent_prs.push(crate::FfiRecentPr {
                    section_id: s.id.clone(),
                    section_name: s.name.clone().unwrap_or_else(|| "Section".to_string()),
                    best_time: record.best_time,
                    best_estimated: record.best_estimated,
                    days_ago,
                    achieved_date: record.activity_date.0 as f64,
                    sport_type: sport.clone(),
                    // This sport's passes, not the section's. `perf` is
                    // already filtered to the sport the record was set
                    // in, and every record carries its laps.
                    traversal_count: super::super::section_traversals(&perf.records),
                    standing_count: standing.standing_count,
                    percentile_faster: standing.percentile_faster,
                    previous_best_time: standing.previous_best_time,
                    previous_best_date: standing.previous_best_date,
                    delta_seconds: standing.delta_seconds,
                    // `perf.records` is already computed here, oldest
                    // first, to find the record above. The card draws the
                    // tail of it rather than the sheet reading the whole
                    // bundle back per open.
                    recent_efforts: super::super::activity_series_tail(
                        crate::persistence::records::record_direction_efforts(
                            &perf.records,
                            reverse,
                        ),
                        p.history_limit,
                        |(r, time)| (time, r.activity_date.0 as f64, Some(r.activity_id.clone())),
                    ),
                    best_activity_id: Some(record.activity_id.clone()),
                    // Filled below, from one query over the rows that
                    // earned a slot rather than a read per pair the loop
                    // meets.
                    encoded_polyline: Vec::new(),
                }),
            }
        },
    );

    // The loop meets the most visited sections first, and the insights screen
    // cuts this list at its cap, so the newest records go first. The stable
    // sort keeps the visit order between records set at the same moment.
    recent_prs.sort_by(|a, b| b.achieved_date.total_cmp(&a.achieved_date));

    // The card draws the section it names, so each row carries the line.
    // One query over the sections that earned a slot, after the loop,
    // because the loop meets every (section, sport) pair. A section held
    // in two sports is read once and drawn on both rows.
    {
        let mut ids: Vec<&str> = recent_prs.iter().map(|pr| pr.section_id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        let lines = crate::persistence::sections::pooled::section_polylines(conn, &ids);
        for pr in &mut recent_prs {
            if let Some(encoded) = lines.get(&pr.section_id) {
                pr.encoded_polyline = super::super::preview_line(
                    &crate::persistence::codec::decode_polyline(encoded).unwrap_or_default(),
                );
            }
        }
    }

    // Every sport the library holds is ranked: a sport done irregularly
    // still has sections worth a trend.
    let sport_types = available_sports;

    let section_count = sections::section_count(conn);
    let sections_ready = p.include_sections && section_count > 0;

    // One read for every sport, then one ranking per sport. The ranking is
    // within a sport and stays there; the scan it used to repeat per sport
    // grew with the number of sports rather than with the sections. Nothing
    // is read from the traversals here: the laps and best activities are
    // read once at the end, for the sections that are kept.
    let scored: Vec<ranking::ScoredSport> = if sections_ready {
        ranking::scored_sections_by_sports(conn, &sport_types, &names)
    } else {
        Vec::new()
    };
    let best_dates: std::collections::HashMap<(&str, &str), Option<f64>> = scored
        .iter()
        .flat_map(|(sport, rows)| {
            rows.iter()
                .map(move |(r, date)| ((sport.as_str(), r.section_id.as_str()), *date))
        })
        .collect();
    let limited_ranked: Vec<crate::FfiRankedSectionsBySport> = scored
        .iter()
        .map(|(sport, rows)| crate::FfiRankedSectionsBySport {
            sport_type: sport.clone(),
            sections: rows
                .iter()
                .take(p.ranked_limit as usize)
                .map(|(r, _)| r.clone())
                .collect(),
        })
        .collect();
    let mut full_ranked_sections: Vec<crate::FfiRankedSectionsBySport> = scored
        .iter()
        .map(|(sport, rows)| crate::FfiRankedSectionsBySport {
            sport_type: sport.clone(),
            sections: rows.iter().map(|(r, _)| r.clone()).collect(),
        })
        .collect();
    let ranked_sections: Vec<crate::FfiRankedSectionsBySport> = limited_ranked
        .iter()
        .filter(|batch| !filter.hides(sport_filter::SECTION_TREND, &batch.sport_type))
        .cloned()
        .collect();

    // Efficiency candidates: the most recently visited ranked sections.
    // A trend on a section untouched for months is a curiosity, not an
    // insight, so anything outside the active window is dropped.
    // A trend is one sport's efforts on a section, so a section ranked in
    // two sports is two candidates.
    let mut candidates: Vec<(String, String)> = Vec::new();
    for batch in limited_ranked
        .iter()
        .filter(|batch| !filter.hides(sport_filter::EFFICIENCY_TREND, &batch.sport_type))
    {
        let recent = batch
            .sections
            .iter()
            .filter(|rs| rs.days_since_last <= p.active_window_days)
            .take(crate::persistence::insights::efficiency::PER_SPORT as usize);
        for rs in recent {
            let pair = (rs.section_id.clone(), batch.sport_type.clone());
            if !candidates.contains(&pair) {
                candidates.push(pair);
            }
        }
    }

    // Each section's recent activities against the ones before them, as of
    // the panel's own day rather than over every effort the section had.
    let today_start = crate::ffi_types::int_from_wire(p.today_start);
    let mut efficiency_trends: Vec<crate::FfiEfficiencyTrend> = Vec::new();
    for (section_id, sport_type) in &candidates {
        let Some((name, length)) = sections::section_name_and_length(conn, section_id, &names)
        else {
            continue;
        };
        let Some(trend) = derivations::section_efficiency_claim(
            conn,
            section_id,
            sport_type,
            name.as_deref().unwrap_or("Section"),
            length,
            today_start,
        ) else {
            continue;
        };
        if trend.direction == crate::EfficiencyDirection::Flat
            || trend.effort_count < crate::persistence::insights::efficiency::MIN_EFFORTS
        {
            continue;
        }
        if !super::super::hr_change_clears_floor(
            trend.hr_change_bpm,
            crate::persistence::insights::efficiency::MIN_HR_CHANGE_BPM,
        ) {
            continue;
        }
        efficiency_trends.push(trend);
    }
    // The claims the data back most strongly first, whichever way they go.
    efficiency_trends
        .sort_by(|a, b| efficiency_claim_evidence(b).total_cmp(&efficiency_claim_evidence(a)));
    efficiency_trends.truncate(crate::persistence::insights::efficiency::LIMIT as usize);

    let has_strength_data = strength::strength_activity_count(conn).unwrap_or(0) > 0;
    let strength_series = if has_strength_data {
        strength_insight_series(conn, &p.strength_month, &p.strength_weeks)
    } else {
        None
    };

    let chronic_week_average = super::super::chronic_week_average(&chronic_period);
    let weekly_totals = super::super::weekly_totals(p, &current_week, &last_week, |from, to| {
        derivations::window_stats(conn, from, to)
    });
    let (week_over_week, week_against_chronic) = super::super::complete_period_comparisons(
        conn,
        p,
        &current_week,
        &previous_week,
        &last_week,
        &chronic_week_average,
    );
    // The three tails the insights screen used to reach back for, one
    // engine call each, on top of the heaviest read in the tree.
    //
    // The stale-PR exclusion looked like a caller's argument and was not.
    // The screen passed the sections already carrying a `section_pr-`
    // insight, which come only from `recent_prs`, and this bundle has just
    // built those. Taken here it is the whole list rather than the three
    // the screen surfaces, so a section that set a record and did not make
    // the cut is still not offered as stale. That is the rule the exclusion
    // was always for, stated where the data is.
    let hrv_trend = crate::persistence::wellness::pooled::hrv_trend_to(
        conn,
        crate::persistence::insights::hrv::WINDOW_DAYS,
        &crate::persistence::wellness::today_iso(),
    )
    .unwrap_or(None);
    let hrv_withheld_since = crate::persistence::wellness::pooled::hrv_withheld_since_to(
        conn,
        crate::persistence::insights::hrv::WINDOW_DAYS,
        &crate::persistence::wellness::today_iso(),
    )
    .unwrap_or(None);
    let section_changes = crate::persistence::sections::history::pooled::recent_section_changes(
        conn,
        crate::persistence::insights::section_changed::WINDOW_DAYS,
    );
    let mut recent_section_changes = section_changes
        .iter()
        .map(|c| crate::FfiSectionChange {
            subject: "section".to_string(),
            event_id: c.event_id as f64,
            section_name: names
                .get(&c.section_id)
                .cloned()
                .or_else(|| crate::persistence::sections::history::pooled::stored_name(c))
                .unwrap_or_else(|| c.section_id.clone()),
            section_id: c.section_id.clone(),
            kind: c.kind.clone(),
            at: c.at.clone(),
            summary: crate::persistence::sections::history::pooled::change_summary_of(
                conn,
                c,
                names.as_ref(),
            ),
            encoded_polyline: Vec::new(),
        })
        .collect::<Vec<_>>();
    recent_section_changes.extend(recent_route_changes(
        conn,
        crate::persistence::insights::section_changed::WINDOW_DAYS,
    ));
    // Newest first across both subjects, each subject's own order kept on a tie.
    recent_section_changes.sort_by(|a, b| b.at.cmp(&a.at));
    // The line each change is about, one query over the sections named,
    // thinned as the record rows' lines are.
    let recent_section_changes = {
        let mut changes = recent_section_changes;
        if filter.filters(sport_filter::SECTION_CHANGED) {
            let sports = section_sports(
                conn,
                changes
                    .iter()
                    .filter(|c| c.subject == "section")
                    .map(|c| c.section_id.as_str()),
            );
            changes.retain(|c| {
                sports
                    .get(&c.section_id)
                    .is_none_or(|sport| !filter.hides(sport_filter::SECTION_CHANGED, sport))
            });
        }
        let mut ids: Vec<&str> = changes
            .iter()
            .filter(|c| c.subject == "section")
            .map(|c| c.section_id.as_str())
            .collect();
        ids.sort_unstable();
        ids.dedup();
        let lines = crate::persistence::sections::pooled::section_polylines(conn, &ids);
        for change in &mut changes {
            if let Some(encoded) = lines.get(&change.section_id) {
                change.encoded_polyline = super::super::preview_line(
                    &crate::persistence::codec::decode_polyline(encoded).unwrap_or_default(),
                );
            }
        }
        changes
    };
    let exclude = record_pairs.clone();
    let swim_pace_trend = derivations::pace_trend(conn, "Swim");
    let now_secs = crate::ffi_types::int_from_wire(now_ts);
    let ftp_step = derivations::ftp_trend_for_insights(conn, &today);
    let run_pace_step = derivations::pace_trend_for_insights(conn, "Run", now_secs);
    let swim_pace_step = derivations::pace_trend_for_insights(conn, "Swim", now_secs);
    let stale_pr_opportunities = crate::persistence::fitness::stale_pr::opportunities(
        &crate::persistence::fitness::stale_pr::StalePrTrends {
            ftp: &ftp_trend,
            run_pace: &run_pace_trend,
            swim_pace: &swim_pace_trend,
        },
        &sport_types,
        &crate::persistence::fitness::stale_pr::StalePrRequest {
            stale_threshold_days: crate::persistence::insights::stale_pr::THRESHOLD_DAYS,
            min_gain_percent: crate::persistence::insights::stale_pr::MIN_GAIN_PERCENT,
            max_opportunities: crate::persistence::insights::stale_pr::MAX_OPPORTUNITIES,
            min_traversals: crate::persistence::insights::stale_pr::MIN_TRAVERSALS,
            now: now_secs as f64,
            exclude_section_sports: &exclude,
            exclude_sections: &std::collections::HashSet::new(),
        },
        |sport| {
            ranking::stale_scored_sections(
                conn,
                sport,
                crate::persistence::insights::stale_pr::THRESHOLD_DAYS,
                &names,
            )
        },
        |sport, at| crate::persistence::fitness::derivations::pooled::fitness_on(conn, sport, at),
        |section_id, sport, time| {
            let perf =
                crate::persistence::fitness::performances::pooled::cached_section_performances(
                    conn,
                    section_id,
                    Some(sport),
                );
            crate::persistence::records::standing_record_outings(&perf, time)
        },
    );
    let mut stale_pr_opportunities = stale_pr_opportunities;
    for sport in &sport_types {
        let wanted: Vec<(&str, f64, Option<f64>)> = stale_pr_opportunities
            .iter()
            .filter(|o| &o.sport_type == sport)
            .map(|o| (o.section_id.as_str(), o.best_time_secs, Some(o.pr_date)))
            .collect();
        if wanted.is_empty() {
            continue;
        }
        let found = ranking::enrichment(conn, sport, &wanted);
        for o in stale_pr_opportunities
            .iter_mut()
            .filter(|o| &o.sport_type == sport)
        {
            found.apply(
                &o.section_id.clone(),
                &mut o.recent_efforts,
                &mut o.best_activity_id,
            );
            // The record's chart draws the counted laps of its own direction,
            // as a fresh record's does, not every lap on the section.
            if let Some(activity_id) = o.best_activity_id.as_deref() {
                let perf =
                    crate::persistence::fitness::performances::pooled::cached_section_performances(
                        conn,
                        &o.section_id,
                        Some(sport),
                    );
                o.recent_efforts = crate::persistence::records::standing_record_efforts(
                    &perf,
                    activity_id,
                    o.best_time_secs,
                    p.history_limit,
                );
            }
        }
    }
    let stale_pr_opportunities = crate::persistence::fitness::stale_pr::with_record_detail(
        stale_pr_opportunities,
        |o| {
            ranking::record_effort(
                conn,
                &o.section_id,
                o.best_activity_id.as_deref()?,
                o.best_time_secs,
            )
        },
        |sport, since| {
            crate::persistence::fitness::derivations::pooled::fitness_since(conn, sport, since)
        },
    );

    let covered: std::collections::HashSet<(&str, &str)> = record_pairs
        .iter()
        .map(|(section, sport)| (section.as_str(), sport.as_str()))
        .chain(
            stale_pr_opportunities
                .iter()
                .map(|pr| (pr.section_id.as_str(), pr.sport_type.as_str())),
        )
        .collect();
    let mut trend_faster_count = 0;
    let mut trend_slower_count = 0;
    full_ranked_sections
        .retain(|batch| !filter.hides(sport_filter::SECTION_TREND, &batch.sport_type));
    for batch in &mut full_ranked_sections {
        batch.sections.retain(|section| {
            if covered.contains(&(section.section_id.as_str(), batch.sport_type.as_str()))
                || section.days_since_last > p.active_window_days
            {
                return false;
            }
            let eligible = crate::persistence::sections::ranking::eligible_trend(
                section.trend,
                section.days_since_last,
                p.active_window_days,
            )
            .is_some();
            if eligible && section.trend > 0 {
                trend_faster_count += 1;
            } else if eligible {
                trend_slower_count += 1;
            }
            eligible
        });
    }

    // The laps and best activities, once per sport, for the sections the
    // two lists keep.
    // A card names a pair the per-sport limit or a hidden sport left out, and
    // the covered pairs are never in the trend list, so each named pair is
    // ranked here and the join needs no limit.
    let mut ranked_sections = ranked_sections;
    for (sport, rows) in &scored {
        for (r, _) in rows {
            if !covered.contains(&(r.section_id.as_str(), sport.as_str())) {
                continue;
            }
            let batch = match ranked_sections.iter().position(|b| &b.sport_type == sport) {
                Some(i) => &mut ranked_sections[i],
                None => {
                    ranked_sections.push(crate::FfiRankedSectionsBySport {
                        sport_type: sport.clone(),
                        sections: Vec::new(),
                    });
                    ranked_sections.last_mut().expect("just pushed")
                }
            };
            if !batch.sections.iter().any(|x| x.section_id == r.section_id) {
                batch.sections.push(r.clone());
            }
        }
    }
    for sport in &sport_types {
        let kept = |batches: &[crate::FfiRankedSectionsBySport]| -> Vec<(String, f64)> {
            batches
                .iter()
                .filter(|b| &b.sport_type == sport)
                .flat_map(|b| {
                    b.sections
                        .iter()
                        .map(|r| (r.section_id.clone(), r.best_time_secs))
                })
                .collect()
        };
        let mut ids = kept(&ranked_sections);
        ids.extend(kept(&full_ranked_sections));
        ids.sort_by(|a, b| a.0.cmp(&b.0));
        ids.dedup_by(|a, b| a.0 == b.0);
        if ids.is_empty() {
            continue;
        }
        let wanted: Vec<(&str, f64, Option<f64>)> = ids
            .iter()
            .map(|(id, time)| {
                let date = best_dates
                    .get(&(sport.as_str(), id.as_str()))
                    .copied()
                    .flatten();
                (id.as_str(), *time, date)
            })
            .collect();
        let found = ranking::enrichment(conn, sport, &wanted);
        for batch in ranked_sections
            .iter_mut()
            .chain(full_ranked_sections.iter_mut())
            .filter(|b| &b.sport_type == sport)
        {
            for r in &mut batch.sections {
                found.apply(
                    &r.section_id.clone(),
                    &mut r.recent_efforts,
                    &mut r.best_activity_id,
                );
            }
        }
    }

    let stale_pr_opportunities: Vec<_> = stale_pr_opportunities
        .into_iter()
        .filter(|o| !filter.hides(sport_filter::STALE_PR, &o.sport_type))
        .collect();
    let mut route_insights = derivations::route_insights(conn, p);
    route_insights.retain(|r| !filter.hides(sport_filter::ROUTE, &r.sport_type));
    let route_record_count = route_insights.iter().filter(|r| r.is_recent_record).count() as u32;
    let route_faster_count = route_insights.iter().filter(|r| r.trend > 0).count() as u32;
    let route_slower_count = route_insights.iter().filter(|r| r.trend < 0).count() as u32;
    let served_rides = served_ride_count_between(
        conn,
        crate::ffi_types::int_from_wire(p.current_end) - i64::from(p.active_window_days) * 86_400,
        crate::ffi_types::int_from_wire(p.current_end),
    )
    .unwrap_or_else(|e| {
        log::warn!("veloqrs: [insights] served ride count failed: {e}");
        0
    });
    // A card about a section needs sections to word it from, and a card about a
    // route needs route matching on: with neither, none is found, so none takes
    // a slot in the ranking.
    let route_rows: &[crate::FfiRouteInsight] = if p.include_sections {
        &route_insights
    } else {
        &[]
    };
    let candidates =
        crate::persistence::insights::candidates(&crate::persistence::insights::Inputs {
            recent_prs: if sections_ready { &recent_prs } else { &[] },
            hrv_trend: hrv_trend.as_ref(),
            weeks: crate::persistence::insights::period_comparison::Weeks {
                current: &current_week,
                previous: &previous_week,
                chronic_week: &chronic_week_average,
                week_over_week: week_over_week.as_ref(),
                week_against_chronic: week_against_chronic.as_ref(),
            },
            ftp: &ftp_step,
            run_pace: &run_pace_step,
            swim_pace: &swim_pace_step,
            stale_prs: &stale_pr_opportunities,
            trend_sections: &full_ranked_sections,
            trend_faster_count,
            trend_slower_count,
            route_insights: route_rows,
            route_counts: crate::persistence::insights::route::Counts {
                records: route_record_count,
                faster: route_faster_count,
                slower: route_slower_count,
            },
            section_changes: if sections_ready {
                &recent_section_changes
            } else {
                &[]
            },
            efficiency_trends: if sections_ready {
                &efficiency_trends
            } else {
                &[]
            },
            strength: strength_series.as_ref(),
            now: now_secs,
        });
    let blocks = crate::persistence::screen_layout::read(
        conn,
        crate::persistence::screen_layout::Screen::Insights,
    );
    // The engine's relevance per section and sport, the ranked read first:
    // a record or a stale record names pairs the trend batch leaves out.
    let ranked_reads: Vec<&crate::FfiRankedSectionsBySport> = ranked_sections
        .iter()
        .chain(full_ranked_sections.iter())
        .collect();
    let ranked = crate::persistence::insights::rank::rank(
        candidates,
        &crate::persistence::insights::rank::Context {
            blocks: &blocks,
            sections: &ranked_reads,
            active_window_days: p.active_window_days,
            now: now_secs,
        },
    );

    crate::FfiInsightsData {
        blocks,
        current_week,
        previous_week,
        chronic_period,
        chronic_week_average,
        weekly_totals,
        ftp_trend: ftp_step,
        run_pace_trend: run_pace_step,
        swim_pace_trend: swim_pace_step,
        recent_pr_counts: super::super::recent_pr_counts(
            recent_prs
                .iter()
                .map(|pr| (pr.section_id.as_str(), pr.sport_type.as_str())),
        ),
        recent_prs,
        section_count,
        sport_types,
        ranked_sections,
        trend_sections: full_ranked_sections,
        route_insights,
        efficiency_trends,
        has_strength_data,
        strength_series,
        week_over_week,
        week_against_chronic,
        hrv_trend,
        hrv_withheld_since,
        recent_section_changes,
        stale_pr_opportunities,
        served_rides,
        library_empty: crate::persistence::empty_reason::library_empty(conn),
        candidates: ranked.cards,
        scores: ranked.scores,
        dropped: ranked.dropped,
    }
}

/// The sport each named section is stored under.
fn section_sports<'a>(
    conn: &Connection,
    ids: impl Iterator<Item = &'a str>,
) -> std::collections::HashMap<String, String> {
    let mut sports = std::collections::HashMap::new();
    let Ok(mut stmt) = conn.prepare_cached("SELECT sport_type FROM sections WHERE id = ?") else {
        return sports;
    };
    for id in ids {
        if sports.contains_key(id) {
            continue;
        }
        if let Ok(sport) = stmt.query_row([id], |row| row.get::<_, String>(0)) {
            sports.insert(id.to_string(), sport);
        }
    }
    sports
}

/// Calls `found` for each (section, sport) holding a record set inside the
/// last `window_days` before `now`, with the section's performances, the
/// direction and record, and the record's age in days. A section needs
/// `min_outings` outings in the sport to hold a slot. The insights' recent
/// records and the sections list's recent-record view both read through it.
pub(crate) fn for_each_recent_record(
    conn: &Connection,
    now: i64,
    window_days: u32,
    min_outings: u32,
    names: &std::collections::BTreeMap<String, String>,
    available_sports: &[String],
    mut found: impl FnMut(
        &crate::sections::SectionSummary,
        &String,
        &crate::SectionPerformanceResult,
        bool,
        &crate::SectionPerformanceRecord,
        u32,
    ),
) {
    use crate::persistence::fitness::performances::pooled as performances;
    use crate::persistence::sections::queries::pooled as sections;

    let recent_since = now - i64::from(window_days) * 86_400;
    // One read, then the fan-out in memory. Asking per sport runs the whole
    // summary query once per sport and throws away every row belonging to
    // the others, which on a fourteen-sport library is thirteen wasted
    // scans and a third of this bundle.
    let recent_visits = sections_visited_since(conn, recent_since);
    // A record inside the window needs an outing inside the window, so only
    // the sections visited in it are read. When the junction cannot be
    // read, every section is a candidate.
    let candidates = match &recent_visits {
        Some(_) => sections::section_summaries_visited_since(conn, recent_since, names),
        None => sections::section_summaries_filtered(conn, None, true, names),
    };
    // One candidate per (section, sport): shared ground holds a record in
    // each sport that travels it, and neither may be measured against the
    // other's laps. Outings, not passes: a slot is earned by returning.
    let all_summaries = crate::persistence::sections::summaries_by_sport(
        &candidates,
        available_sports,
        min_outings,
    );
    for (sport, s) in &all_summaries {
        // Computing one section's performances costs tens of milliseconds,
        // so the junction says which sections are worth asking about before
        // any of them is computed.
        if let Some(recent) = &recent_visits
            && !recent.contains(&(s.id.clone(), sport.clone()))
        {
            continue;
        }
        let perf = performances::cached_section_performances(conn, &s.id, Some(sport));
        // The per-direction bests exclude partial and short traversals.
        if let Some((reverse, record)) = crate::persistence::records::headline_section_record(&perf)
            && record.activity_date >= crate::WholeNumber(recent_since)
        {
            let days_ago = crate::calendar_days_between(record.activity_date.0, now);
            found(s, sport, &perf, reverse, record, days_ago);
        }
    }
}

/// The sections holding a record set inside the window, as the insights
/// read judges one. With a sport, only a record set in that sport's family
/// counts, as the sections list narrows by family.
pub(crate) fn recent_record_section_ids(
    conn: &Connection,
    now: i64,
    window_days: u32,
    min_outings: u32,
    sport: Option<&str>,
) -> std::collections::HashSet<String> {
    let family = sport.map(crate::sport::family_of);
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let mut ids = std::collections::HashSet::new();
    for_each_recent_record(
        conn,
        now,
        window_days,
        min_outings,
        &names,
        &available_sport_types(conn),
        |s, record_sport, _, _, _, _| {
            if family
                .as_ref()
                .is_none_or(|f| f.contains(&record_sport.as_str()))
            {
                ids.insert(s.id.clone());
            }
        },
    );
    ids
}

/// The (section, sport) pairs travelled on or after `since`, or `None`
/// when the junction cannot be read, which leaves the caller computing
/// every section as it did before.
fn sections_visited_since(
    conn: &Connection,
    since: i64,
) -> Option<std::collections::HashSet<(String, String)>> {
    let mut stmt = conn
        .prepare(
            "SELECT DISTINCT sa.section_id, am.sport_type
             FROM activity_metrics am
             CROSS JOIN section_activities sa ON sa.activity_id = am.activity_id
             WHERE sa.excluded = 0 AND am.date >= ?1",
        )
        .map_err(|e| log::warn!("[screens] recent visit prepare failed: {}", e))
        .ok()?;
    let rows = stmt
        .query_map(rusqlite::params![since], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| log::warn!("[screens] recent visit query failed: {}", e))
        .ok()?;
    Some(rows.flatten().collect())
}

/// Strength volume over one month and a set of weeks, or `None` when a
/// range cannot be read or a session in the month is still owed its file.
///
/// An owed session has no sets yet, so a week it falls in reads as zero
/// rather than untrained. The series waits for those files, and the cards
/// built from it (progression, balance and snapshot) wait with it.
fn strength_insight_series(
    conn: &Connection,
    month: &crate::FfiTimestampRange,
    weeks: &[crate::FfiTimestampRange],
) -> Option<crate::FfiStrengthInsightSeries> {
    let owed = crate::persistence::strength::pooled::unprocessed_strength_count_in_range(
        conn,
        crate::ffi_types::int_from_wire(month.start_ts),
        crate::ffi_types::int_from_wire(month.end_ts),
    )
    .ok()?;
    if owed > 0 {
        return None;
    }
    let monthly = crate::strength::aggregate::aggregate_strength_sets(
        &crate::persistence::strength::pooled::exercise_sets_in_range(
            conn,
            crate::ffi_types::int_from_wire(month.start_ts),
            crate::ffi_types::int_from_wire(month.end_ts),
        )
        .ok()?,
    );
    let mut weekly = Vec::with_capacity(weeks.len());
    for range in weeks {
        let sets = crate::persistence::strength::pooled::exercise_sets_in_range(
            conn,
            crate::ffi_types::int_from_wire(range.start_ts),
            crate::ffi_types::int_from_wire(range.end_ts),
        )
        .ok()?;
        let mut summary = crate::strength::aggregate::aggregate_strength_sets(&sets);
        summary.start_ts = range.start_ts;
        weekly.push(summary);
    }
    let progressions = crate::strength::aggregate::strength_progressions(&monthly, &weekly);
    Some(crate::FfiStrengthInsightSeries {
        monthly,
        weekly,
        progressions,
    })
}

/// One section's efficiency trend over the efforts since `since`, with
/// its name and length read from the row rather than the in-memory
/// catalogue the engine path uses.
pub(crate) fn section_efficiency_trend_of(
    conn: &Connection,
    section_id: &str,
    sport_type: &str,
    names: &std::collections::BTreeMap<String, String>,
    since: i64,
    until: i64,
) -> Option<crate::FfiEfficiencyTrend> {
    let (name, length) = crate::persistence::sections::queries::pooled::section_name_and_length(
        conn, section_id, names,
    )?;
    crate::persistence::fitness::derivations::pooled::section_efficiency_trend_between(
        conn,
        section_id,
        sport_type,
        name.as_deref().unwrap_or("Section"),
        length,
        since,
        until,
    )
}

/// Route changes worth a card in the last `days`: a merge or dissolve that
/// is not quiet, with the route's name as it is shown.
fn recent_route_changes(conn: &Connection, days: u32) -> Vec<crate::FfiSectionChange> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, route_id, kind, at FROM route_history
         WHERE quiet = 0 AND kind IN ('merged', 'dissolved')
           AND at >= datetime('now', ?)
         ORDER BY at DESC, id DESC",
    ) else {
        return Vec::new();
    };
    let rows: Vec<(i64, String, String, String)> = stmt
        .query_map([format!("-{days} days")], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .map(|iter| iter.flatten().collect())
        .unwrap_or_default();
    let ids: Vec<&str> = rows.iter().map(|row| row.1.as_str()).collect();
    let names = crate::persistence::routes::pooled::route_names_for(conn, &ids);
    rows.iter()
        .map(|(event, route, kind, at)| crate::FfiSectionChange {
            subject: "route".to_string(),
            event_id: *event as f64,
            section_name: names.get(route).cloned().unwrap_or_else(|| route.clone()),
            section_id: route.clone(),
            kind: kind.clone(),
            at: at.clone(),
            summary: None,
            encoded_polyline: Vec::new(),
        })
        .collect()
}
