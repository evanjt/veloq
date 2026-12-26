use super::*;

pub(in crate::remote::protocol) fn feed_page(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkFeedPageAsk = params(ask)?;
    let query = crate::FfiActivityBodiesQuery {
        oldest_ts: ask.oldest_ts,
        newest_ts: ask.newest_ts,
        needle: ask.needle,
        sport_families: ask.sport_families,
        offset: ask.offset,
        limit: Some(ask.limit.unwrap_or(MAX_PAGE).min(MAX_PAGE)),
        min_distance: ask.min_distance,
        max_distance: ask.max_distance,
        min_moving_time: ask.min_moving_time,
        max_moving_time: ask.max_moving_time,
        sort: ask.sort,
        filters: ask.filters,
    };
    let page = crate::persistence::activities::pooled::feed_card_page(conn, &query)
        .map_err(|error| error.to_string())?;
    let family_counts = crate::persistence::activities::pooled::family_counts(conn, &query)
        .map_err(|error| error.to_string())?
        .into_iter()
        .map(|(family, count)| FfiLinkFamilyCount { family, count })
        .collect();
    if ask.lean {
        return to_result(&FfiLinkFeedPage {
            rows: page.cards.iter().map(FfiLinkLeanRow::from).collect(),
            cards: Vec::new(),
            matched_count: page.matched_count,
            has_more: page.has_more,
            previews: Vec::new(),
            family_counts,
        });
    }
    let previews = page
        .cards
        .iter()
        .filter(|card| card.has_gps)
        .filter_map(|card| crate::persistence::screens::pooled::preview_track(conn, &card.id))
        .collect();
    to_result(&FfiLinkFeedPage {
        cards: page.cards,
        matched_count: page.matched_count,
        has_more: page.has_more,
        previews,
        family_counts,
        rows: Vec::new(),
    })
}

pub(in crate::remote::protocol) fn feed_totals(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::persistence::activities::pooled::{TotalsOf, feed_totals};
    let ask: FfiLinkFeedTotalsAsk = params(ask)?;
    let query = crate::FfiActivityBodiesQuery {
        oldest_ts: ask.oldest_ts,
        newest_ts: ask.newest_ts,
        needle: ask.needle,
        sport_families: ask.sport_families,
        offset: 0,
        limit: None,
        min_distance: ask.min_distance,
        max_distance: ask.max_distance,
        min_moving_time: ask.min_moving_time,
        max_moving_time: ask.max_moving_time,
        sort: None,
        filters: ask.filters,
    };
    let of = match &ask.ids {
        Some(ids) if ids.len() > MAX_TOTAL_IDS => {
            return Err(format!("at most {MAX_TOTAL_IDS} ids may be totalled"));
        }
        Some(ids) => TotalsOf::Ids(ids),
        None => TotalsOf::Match(&query),
    };
    let totals = feed_totals(conn, of).map_err(|error| error.to_string())?;
    to_result(&totals)
}

pub(in crate::remote::protocol) fn feed_label_totals(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkFeedLabelTotalsAsk = params(ask)?;
    let query = crate::FfiActivityBodiesQuery {
        oldest_ts: ask.oldest_ts,
        newest_ts: ask.newest_ts,
        needle: ask.needle,
        sport_families: ask.sport_families,
        offset: 0,
        limit: None,
        min_distance: ask.min_distance,
        max_distance: ask.max_distance,
        min_moving_time: ask.min_moving_time,
        max_moving_time: ask.max_moving_time,
        sort: None,
        filters: ask.filters,
    };
    let totals = crate::persistence::activities::pooled::feed_label_totals(conn, &query)
        .map_err(|error| error.to_string())?;
    to_result(&totals)
}

pub(in crate::remote::protocol) fn labels_list(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let labels = crate::persistence::activity_labels::library_labels(conn)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkLabelList { labels })
}

pub(in crate::remote::protocol) fn feed_summary(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkSummaryAsk = params(ask)?;
    let (current_start, current_end, prev_start, prev_end) =
        crate::clock::week_bounds(crate::ffi_types::int_from_wire(ask.now_wall_seconds));
    to_result(&crate::persistence::screens::pooled::summary_card(
        conn,
        current_start,
        current_end,
        prev_start,
        prev_end,
    ))
}

/// The series answer is `null` when the athlete has no wellness rows, as the
/// phone's read is `None`.
pub(in crate::remote::protocol) fn feed_sparklines(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkSparklinesAsk = params(ask)?;
    let lines = crate::persistence::wellness::pooled::sparklines_to(
        conn,
        ask.days,
        &crate::persistence::wellness::today_iso(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&lines)
}

pub(in crate::remote::protocol) fn feed_filter_bounds(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let bounds = crate::persistence::screens::pooled::feed_filter_bounds(conn, &[])
        .map_err(|error| error.to_string())?;
    to_result(&bounds)
}

pub(in crate::remote::protocol) fn feed_highlights(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let mut ask: FfiLinkHighlightsAsk = params(ask)?;
    ask.ids.truncate(MAX_PAGE as usize);
    to_result(&crate::objects::activities::highlights_bundle(
        conn, &ask.ids,
    ))
}

pub(in crate::remote::protocol) fn activity_summary(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    );
    to_result(&detail.summary)
}

pub(in crate::remote::protocol) fn activity_detail(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    to_result(&crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    ))
}

pub(in crate::remote::protocol) fn activity_neighbours(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let neighbours = crate::persistence::activities::pooled::activity_neighbours(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityNeighbours {
        newer: neighbours.newer,
        older: neighbours.older,
    })
}

pub(in crate::remote::protocol) fn activity_record(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let record = crate::persistence::activities::pooled::activity_record(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityRecord { record })
}

/// The series the chart draws. An activity with none answers every series
/// empty, as the phone's read answers `None` and draws no chart. The cached
/// body's touch is a write, so the link leaves it to the phone.
pub(in crate::remote::protocol) fn activity_streams(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkStreamsAsk = params(ask)?;
    let mut types = ask.types;
    types.sort();
    let (streams, _) =
        crate::objects::activities::chart_streams_read(conn, &ask.id, &types.join(","), ask.packed)
            .map_err(|error| error.to_string())?;
    to_result(&streams.unwrap_or_default())
}

pub(in crate::remote::protocol) fn activity_range(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkRangeAsk = params(ask)?;
    let range = crate::persistence::fitness::activity_range::activity_range(
        conn, &ask.id, ask.from, ask.to,
    );
    to_result(&FfiLinkActivityRange { range })
}

pub(in crate::remote::protocol) fn activity_intervals(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let intervals = crate::persistence::intervals::activity_intervals(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkActivityIntervals { intervals })
}

pub(in crate::remote::protocol) fn activity_sections(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let sections = crate::persistence::sections::queries::pooled::custom_sections_naming_activity(
        conn, &ask.id, &names,
    )
    .into_iter()
    .map(crate::FfiSection::from)
    .collect();
    to_result(&FfiLinkActivitySections { sections })
}

/// The routes and sections lists, paged as the phone pages them. A page is cut
/// to [`MAX_PAGE`] rows of each list.
pub(in crate::remote::protocol) fn routes_screen(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let mut query: crate::FfiRoutesScreenQuery = params(ask)?;
    query.group_limit = query.group_limit.min(MAX_PAGE);
    query.section_limit = query.section_limit.min(MAX_PAGE);
    to_result(&crate::persistence::pooled_routes_screen_data(conn, query))
}

pub(in crate::remote::protocol) fn known_route(conn: &Connection, id: &str) -> Result<(), String> {
    crate::persistence::routes::pooled::group_by_id(conn, id)
        .map(|_| ())
        .ok_or_else(|| format!("unknown route: {id}"))
}

pub(in crate::remote::protocol) fn known_section(
    conn: &Connection,
    id: &str,
) -> Result<(), String> {
    crate::persistence::sections::queries::pooled::section_raw(conn, id)
        .map(|_| ())
        .ok_or_else(|| format!("unknown section: {id}"))
}

pub(in crate::remote::protocol) fn route_detail(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    to_result(&crate::persistence::screens::pooled::route_detail_data(
        conn, &ask.id,
    ))
}

/// The route's attempts with the delta curves computed. The ask runs on a
/// worker thread like every other, so a slow one holds no other ask back.
pub(in crate::remote::protocol) fn route_performance(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkPerformanceAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    to_result(
        &crate::persistence::screens::pooled::route_detail_performance_to(
            conn,
            &ask.id,
            ask.time_range_days,
            ask.time_range_end.map(|end| end as i64),
            ask.sport_filter.as_deref(),
            ask.highlight_activity_id.as_deref(),
            crate::persistence::sections::lap_curves::pooled::CurveRead::Computed,
        ),
    )
}

pub(in crate::remote::protocol) fn route_attempts(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkRouteAttemptsAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    to_result(
        &crate::persistence::fitness::performances::route_performance_page_of(
            conn,
            &ask.id,
            ask.current_activity_id.as_deref(),
            ask.sport_type_filter.as_deref(),
        ),
    )
}

/// A section that left the catalogue still answers with how it left; an id
/// that was never a section is an error.
pub(in crate::remote::protocol) fn section_detail(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::section_detail_data(conn, &ask.id);
    if detail.section.is_none() && detail.retirement.is_none() {
        return Err(format!("unknown section: {}", ask.id));
    }
    to_result(&detail)
}

/// The section's attempts with the delta curves computed, on a worker thread
/// like every other ask.
pub(in crate::remote::protocol) fn section_performance(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkPerformanceAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    to_result(
        &crate::persistence::screens::pooled::section_detail_performance_to(
            conn,
            &ask.id,
            ask.time_range_days,
            ask.time_range_end.map(|end| end as i64),
            ask.sport_filter.as_deref(),
            ask.highlight_activity_id.as_deref(),
            crate::persistence::sections::lap_curves::pooled::CurveRead::Computed,
        ),
    )
}

/// The chosen laps' streams along the section's line. An answer that was held
/// is served as it was; the first ask decodes each lap's track and streams.
pub(in crate::remote::protocol) fn section_series(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkSeriesAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let laps: Vec<(String, u32)> = ask
        .laps
        .into_iter()
        .map(|lap| (lap.activity_id, lap.start_index))
        .collect();
    let answer = crate::persistence::sections::lap_curves::pooled::cached_section_lap_series(
        conn,
        &ask.id,
        ask.sport_type.as_deref(),
        &laps,
        &ask.series,
    );
    to_result((*answer).as_ref().map_err(Clone::clone)?)
}

/// The chosen attempts' streams along the route's representative track.
pub(in crate::remote::protocol) fn route_series(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkSeriesAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    let laps: Vec<(String, u32)> = ask
        .laps
        .into_iter()
        .map(|lap| (lap.activity_id, lap.start_index))
        .collect();
    let answer = crate::persistence::sections::lap_curves::pooled::cached_route_lap_series(
        conn,
        &ask.id,
        ask.sport_type.as_deref(),
        &laps,
        &ask.series,
    );
    to_result((*answer).as_ref().map_err(Clone::clone)?)
}

/// One section's standing, projected from the performance read the detail
/// screen makes, so no figure is computed a second time. The lap curves are
/// not asked for.
pub(in crate::remote::protocol) fn section_standing(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkSectionStandingAsk = params(ask)?;
    let section = crate::persistence::sections::queries::pooled::section_raw(conn, &ask.id)
        .ok_or_else(|| format!("unknown section: {}", ask.id))?;
    let name = section.name.clone().or_else(|| {
        crate::persistence::sections::named::pooled::overlay_names_for(conn, &[ask.id.as_str()])
            .remove(&ask.id)
    });
    let data = crate::persistence::screens::pooled::section_detail_performance_to(
        conn,
        &ask.id,
        ask.time_range_days,
        ask.time_range_end.map(|end| end as i64),
        ask.sport_filter.as_deref(),
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    );
    let limit = ask.recent_limit.unwrap_or(MAX_PAGE).min(MAX_PAGE) as usize;
    let (best, recent, trend) = standing_parts(&data, limit, ask.time_range_days);
    // Counted over the whole record in the sport the answer names. The window
    // only narrows the attempts and the trend shown beside the count.
    let whole = crate::persistence::fitness::performances::pooled::cached_section_performances(
        conn,
        &ask.id,
        data.sport_type.as_deref(),
    );
    let traversals: usize = [false, true]
        .into_iter()
        .map(|reverse| crate::persistence::records::charted_laps(&whole, reverse).len())
        .sum();
    to_result(&FfiLinkSectionStanding {
        id: ask.id.clone(),
        name,
        sport_type: data.sport_type.clone(),
        distance_meters: section.distance_meters,
        elevation_gain_m: section.elevation_gain_m,
        traversal_count: u32::try_from(traversals).unwrap_or(u32::MAX),
        best,
        recent,
        trend,
    })
}

/// The best, the newest attempts and the trend of a performance read, the
/// projection a section and a route standing share.
pub(in crate::remote::protocol) fn standing_parts(
    data: &crate::FfiSectionPerformanceData,
    limit: usize,
    window_days: u32,
) -> (
    FfiLinkSectionBests,
    Vec<FfiLinkSectionAttempt>,
    FfiLinkSectionTrend,
) {
    let mut recent: Vec<FfiLinkSectionAttempt> = data
        .chart_data
        .points
        .iter()
        .map(|point| FfiLinkSectionAttempt {
            activity_id: point.activity_id.clone(),
            activity_name: point.activity_name.clone(),
            date: crate::WholeNumber(crate::ffi_types::int_from_wire(point.activity_date)),
            time_secs: f64::from(point.section_time),
            speed: point.speed,
            direction: point.direction.clone(),
        })
        .collect();
    recent.sort_by_key(|attempt| std::cmp::Reverse(attempt.date));
    recent.truncate(limit);
    let best = |record: &Option<crate::SectionPerformanceRecord>, is_record: bool| {
        record.as_ref().map(|r| FfiLinkSectionBest {
            activity_id: r.activity_id.clone(),
            activity_name: r.activity_name.clone(),
            date: r.activity_date,
            time_secs: r.best_time,
            is_record,
        })
    };
    let direction = |stats: &Option<crate::DirectionStats>,
                     curve: &Option<Vec<crate::FfiTrendBandPoint>>| {
        let stats = stats.as_ref().filter(|s| s.count > 0)?;
        Some(FfiLinkSectionDirectionTrend {
            count: stats.count,
            avg_time_secs: stats.avg_time,
            trend_start_secs: curve.as_ref().and_then(|c| c.first()).map(|p| p.value),
            trend_end_secs: curve.as_ref().and_then(|c| c.last()).map(|p| p.value),
        })
    };
    (
        FfiLinkSectionBests {
            forward: best(
                &data.performances.best_forward_record,
                data.best_forward_is_record,
            ),
            reverse: best(
                &data.performances.best_reverse_record,
                data.best_reverse_is_record,
            ),
        },
        recent,
        FfiLinkSectionTrend {
            window_days,
            forward: direction(
                &data.performances.forward_stats,
                &data.trend_curves.forward_time,
            ),
            reverse: direction(
                &data.performances.reverse_stats,
                &data.trend_curves.reverse_time,
            ),
        },
    )
}

/// One route's standing, projected from the performance read the route screen
/// makes. The lap curves are not asked for.
pub(in crate::remote::protocol) fn route_standing(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkSectionStandingAsk = params(ask)?;
    let group = crate::persistence::routes::pooled::group_by_id(conn, &ask.id)
        .ok_or_else(|| format!("unknown route: {}", ask.id))?;
    let data = crate::persistence::screens::pooled::route_detail_performance_to(
        conn,
        &ask.id,
        ask.time_range_days,
        ask.time_range_end.map(|end| end as i64),
        ask.sport_filter.as_deref(),
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    );
    let limit = ask.recent_limit.unwrap_or(1).min(MAX_PAGE) as usize;
    let (best, recent, trend) = standing_parts(&data, limit, ask.time_range_days);
    let attempts = [
        &data.performances.forward_stats,
        &data.performances.reverse_stats,
    ]
    .into_iter()
    .flatten()
    .map(|stats| stats.count)
    .sum();
    let distance_meters =
        crate::persistence::activities::pooled::metrics_of(conn, &group.representative_id)
            .map(|metrics| metrics.distance);
    to_result(&FfiLinkRouteStanding {
        id: ask.id.clone(),
        name: group.custom_name.clone(),
        sport_type: data.sport_type.clone(),
        distance_meters,
        attempts,
        best,
        recent,
        trend,
    })
}

/// Every `step`th of `count` indices, the first and last included, so at most
/// `limit` of them.
pub(in crate::remote::protocol) fn thinned_indices(count: usize, limit: usize) -> Vec<usize> {
    if count <= limit {
        return (0..count).collect();
    }
    (0..limit).map(|i| i * (count - 1) / (limit - 1)).collect()
}

/// One activity's preview: its metrics row, a thinned track and elevation
/// profile, its sections and its route, all from the detail read's own fields.
pub(in crate::remote::protocol) fn activity_preview(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let metrics = crate::persistence::activities::pooled::metrics_of(conn, &ask.id)
        .ok_or_else(|| format!("unknown activity: {}", ask.id))?;
    let detail = crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    );
    let points =
        crate::persistence::activities::pooled::recorded_track(conn, &ask.id).unwrap_or_default();
    let track: Vec<crate::GpsPoint> = thinned_indices(points.len(), PREVIEW_TRACK_POINTS)
        .into_iter()
        .map(|i| points[i])
        .collect();
    let profile: Vec<f64> = if points.iter().any(|p| p.elevation.is_some()) {
        thinned_indices(points.len(), PREVIEW_PROFILE_POINTS)
            .into_iter()
            .filter_map(|i| points[i].elevation)
            .collect()
    } else {
        Vec::new()
    };
    let sections = detail
        .encounters
        .iter()
        .map(|e| FfiLinkPreviewSection {
            id: e.section_id.clone(),
            name: e.section_name.clone(),
            direction: e.direction.clone(),
            distance_meters: e.distance_meters,
            lap_time_secs: e.lap_time,
            is_record: e.is_pr,
        })
        .collect();
    let route = detail.route_groups.first().map(|group| {
        // The route page's own standing: the attempts it counts and where
        // this one sits among them. An attempt it leaves out has no place.
        let standing = crate::persistence::fitness::performances::route_performances_of(
            conn,
            &group.group_id,
            Some(&ask.id),
            Some(metrics.sport_type.as_str()),
        );
        FfiLinkPreviewRoute {
            id: group.group_id.clone(),
            name: group.custom_name.clone(),
            rank: standing.current_rank,
            attempts: standing.attempt_count,
            excluded: crate::persistence::routes::pooled::excluded_route_activity_ids(
                conn,
                &group.group_id,
            )
            .iter()
            .any(|id| id == &ask.id),
        }
    });
    let sources = crate::persistence::export::activity_export_sources(conn, &ask.id);
    to_result(&FfiLinkActivityPreview {
        id: metrics.activity_id.clone(),
        has_gps_track: sources.has_gps_track,
        has_samples: sources.has_samples,
        fit_source: sources.fit_source,
        fit_kept_from: sources.fit_kept_from,
        name: metrics.name.clone(),
        sport_type: metrics.sport_type.clone(),
        date: crate::WholeNumber(metrics.date),
        distance_meters: metrics.distance,
        moving_time_secs: f64::from(metrics.moving_time),
        elevation_gain_m: metrics.elevation_gain,
        avg_hr: metrics.avg_hr,
        avg_power: metrics.avg_power,
        training_load: metrics.training_load,
        track: if track.len() < 2 {
            Vec::new()
        } else {
            crate::persistence::codec::encode_polyline(&track)
        },
        profile,
        sections,
        route,
    })
}

/// The track the section's ends are dragged along: the reference activity's, with the range the
/// line holds on it.
pub(in crate::remote::protocol) fn section_extension_track(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let config = crate::persistence::settings::section_config_from(conn)
        .map_err(|error| error.to_string())?;
    let (activity_id, track, start, end) =
        crate::persistence::sections::queries::pooled::section_extension_track(
            conn, &ask.id, &config,
        )?;
    to_result(&FfiLinkSectionExtension {
        activity_id,
        encoded_track: crate::persistence::codec::encode_polyline(&track),
        section_start_idx: start,
        section_end_idx: end,
    })
}

pub(in crate::remote::protocol) fn section_history(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::section_detail_data(conn, &ask.id);
    if detail.section.is_none() && detail.retirement.is_none() {
        return Err(format!("unknown section: {}", ask.id));
    }
    let history = crate::persistence::screens::pooled::section_history_events(conn, &ask.id);
    let mut seen = std::collections::HashSet::new();
    let ids: Vec<String> = history
        .iter()
        .filter_map(|event| event.details.as_ref())
        .flat_map(|details| details.around.iter().take(LEDGER_CHIPS_PER_ROW))
        .filter(|id| seen.insert((*id).clone()))
        .cloned()
        .collect();
    let named = crate::persistence::strength::pooled::activity_names(conn, &ids)
        .map_err(|error| error.to_string())?;
    let names = ids
        .into_iter()
        .filter_map(|id| {
            let (name, date) = named.get(&id)?;
            Some(crate::FfiActivityName {
                name: name.clone(),
                date: *date as f64,
                activity_id: id,
            })
        })
        .collect();
    to_result(&FfiLinkSectionHistory {
        history,
        geometry_versions: detail.geometry_versions,
        pinned_version: detail.pinned_version,
        names,
    })
}

pub(in crate::remote::protocol) fn section_excluded(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    to_result(&FfiLinkSectionExcluded {
        activity_ids: crate::persistence::sections::queries::pooled::excluded_activity_ids(
            conn, &ask.id,
        ),
    })
}

pub(in crate::remote::protocol) fn sections_retired(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    to_result(&*crate::persistence::screens::pooled::retired_map_data(
        conn,
    ))
}

pub(in crate::remote::protocol) fn sections_names(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let names = crate::persistence::sections::named::pooled::named_corridors(conn)
        .into_iter()
        .map(crate::FfiNamedCorridor::from)
        .collect();
    to_result(&FfiLinkNamedCorridors { names })
}

pub(in crate::remote::protocol) fn activity_exercise_sets(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let session = crate::objects::strength::exercise_session_from(conn, &ask.id)
        .map_err(|error| error.to_string())?;
    to_result(&session)
}

/// The insights bundle. The week windows are the engine's: whatever the ask
/// carries in them is replaced from its clock, as the phone's own read does.
pub(in crate::remote::protocol) fn insights_data(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: crate::FfiInsightsParams = params(ask)?;
    let ask = crate::objects::fitness::with_week_bounds(ask);
    to_result(&crate::persistence::screens::pooled::insights_data(
        conn, &ask,
    ))
}

pub(in crate::remote::protocol) fn insights_planned_events(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkPlannedEventsAsk = params(ask)?;
    let events = crate::persistence::calendar::pooled::planned_events(
        conn,
        crate::ffi_types::int_from_wire(ask.oldest_ts),
        crate::ffi_types::int_from_wire(ask.newest_ts),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPlannedEvents { events })
}
