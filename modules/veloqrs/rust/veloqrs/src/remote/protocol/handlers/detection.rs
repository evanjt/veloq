//! The detection methods: route matching on or off, its strictness and section
//! settings, and the detection and grouping previews.

use super::*;

pub(in crate::remote::protocol) fn detection_settings(
    conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let strictness =
        crate::persistence::settings::match_config_from(conn).map_err(|error| error.to_string())?;
    let section_config = crate::persistence::settings::section_config_from(conn)
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkDetectionSettings {
        enabled: crate::persistence::settings::detection_enabled_from(conn),
        strictness: FfiLinkStrictness {
            min_match_pct: strictness.min_match_percentage,
            endpoint_threshold: strictness.endpoint_threshold,
        },
        section_config: crate::FfiSectionConfig::from(&section_config),
    })
}

/// Whether a detection number is one the phone's numeric box accepts: a
/// distance, a count or a divergence is positive or it is nothing. The
/// sliders' ranges are where a slider reaches, not a limit: a value past them
/// is allowed, so only what the phone's input refuses is refused here.
pub(in crate::remote::protocol) fn positive(name: &str, value: f64) -> Result<(), String> {
    if value.is_finite() && value > 0.0 {
        Ok(())
    } else {
        Err(format!("{name} must be a positive number"))
    }
}

/// The checks the phone's grouping input makes: a match percentage past 100
/// can never be met.
pub(in crate::remote::protocol) fn check_strictness(ask: &FfiLinkStrictness) -> Result<(), String> {
    positive("minMatchPct", ask.min_match_pct)?;
    positive("endpointThreshold", ask.endpoint_threshold)?;
    if ask.min_match_pct > 100.0 {
        return Err("minMatchPct must be at most 100".to_owned());
    }
    Ok(())
}

/// The checks the phone's detection input makes: every parameter positive, and
/// a visit count of at least one.
pub(in crate::remote::protocol) fn check_section_config(
    config: &crate::FfiSectionConfig,
) -> Result<(), String> {
    positive("proximityThreshold", config.proximity_threshold)?;
    positive("minSectionLength", config.min_section_length)?;
    positive("maxSectionLength", config.max_section_length)?;
    positive("divergenceThreshold", config.divergence_threshold)?;
    if config.min_activities == 0 {
        return Err("minActivities must be at least 1".to_owned());
    }
    Ok(())
}

pub(in crate::remote::protocol) fn on_off(on: bool) -> &'static str {
    if on { "on" } else { "off" }
}

pub(in crate::remote::protocol) fn detection_set_enabled(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkDetectionEnabledAsk = params(ask)?;
    let was = engine.detection_enabled();
    engine
        .set_detection_enabled(ask.enabled)
        .map_err(|error| error.to_string())?;
    let mut written = done(
        "settings",
        String::new(),
        format!(
            "Switched route matching from {} to {}",
            on_off(was),
            on_off(ask.enabled)
        ),
        Undo::not_kept(),
    )?;
    written.starts_backfill = ask.enabled;
    Ok(written)
}

pub(in crate::remote::protocol) fn detection_set_strictness(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkStrictness = params(ask)?;
    check_strictness(&ask)?;
    let (was_pct, was_metres) = engine.match_strictness();
    engine
        .set_match_strictness(ask.min_match_pct, ask.endpoint_threshold)
        .map_err(|e| e.to_string())?;
    done(
        "settings",
        String::new(),
        format!(
            "Changed route matching from {was_pct}% and {was_metres} m to {}% and {} m",
            ask.min_match_pct, ask.endpoint_threshold
        ),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn detection_set_section_config(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: crate::FfiSectionConfig = params(ask)?;
    check_section_config(&ask)?;
    let was = engine.get_section_config();
    let config: tracematch::SectionConfig = ask.into();
    let summary = format!(
        "Changed section detection: proximity {} to {} m, minimum length {} to {} m, \
         maximum length {} to {} m, minimum activities {} to {}, divergence {} to {}",
        was.proximity_threshold,
        config.proximity_threshold,
        was.min_section_length,
        config.min_section_length,
        was.max_section_length,
        config.max_section_length,
        was.min_activities,
        config.min_activities,
        was.divergence_threshold,
        config.divergence_threshold,
    );
    engine
        .set_section_config(config)
        .map_err(|refusal| crate::objects::detection::refusal_reason(refusal).to_owned())?;
    done("settings", String::new(), summary, Undo::not_kept())
}

/// The points a preview line is capped to on the link.
pub(in crate::remote::protocol) const PREVIEW_LINE_POINTS: usize = 400;

/// The longest the link waits on one grouping run before it asks the run to stop.
pub(in crate::remote::protocol) const GROUPING_PREVIEW_CEILING: std::time::Duration =
    std::time::Duration::from_secs(60);

pub(in crate::remote::protocol) fn link_preview_section(
    section: crate::FfiPreviewSection,
) -> FfiLinkDetectionPreviewSection {
    let line = crate::persistence::codec::decode_polyline(&section.polyline).unwrap_or_default();
    let line = crate::persistence::screens::capped_line(&line, PREVIEW_LINE_POINTS);
    FfiLinkDetectionPreviewSection {
        id: section.id,
        live_id: section.live_id,
        status: section.status,
        name: section.name,
        packed_line: crate::persistence::codec::pack_line(&line),
        visits: section.visits,
        distance_m: section.distance_m,
        elevation_gain_m: section.elevation_gain_m,
        avg_grade_percent: section.avg_grade_percent,
        pinned: section.pinned,
    }
}

/// The word a serialised enum variant is spelled as on the wire.
pub(in crate::remote::protocol) fn wire_word<T: Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|word| word.as_str().map(str::to_owned))
        .unwrap_or_default()
}

pub(in crate::remote::protocol) fn detection_preview_areas(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkDetectionPreviewAreasAsk = params(ask)?;
    let areas = crate::persistence::sections::preview::pooled::preview_centres(conn, ask.limit);
    to_result(&FfiLinkDetectionPreviewAreas { areas })
}

pub(in crate::remote::protocol) fn detection_preview_current(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkDetectionPreviewPointAsk = params(ask)?;
    if !ask.lat.is_finite() || !ask.lng.is_finite() {
        return Err("the point is not finite".to_owned());
    }
    let sections =
        crate::persistence::sections::preview::pooled::preview_current(conn, ask.lat, ask.lng);
    to_result(&FfiLinkDetectionPreviewCurrent {
        sections: sections.map(|sections| sections.into_iter().map(link_preview_section).collect()),
    })
}

pub(in crate::remote::protocol) fn detection_preview_progress(
    _conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let progress = crate::objects::preview::SectionPreview::new().progress();
    to_result(&FfiLinkDetectionPreviewProgress {
        state: wire_word(&progress.state),
        phase: progress.phase,
        completed: progress.completed,
        total: progress.total,
        percent: progress.percent,
    })
}

pub(in crate::remote::protocol) fn detection_preview_take(
    _conn: &Connection,
    _ask: Value,
) -> Result<Value, String> {
    let payload = crate::objects::preview::SectionPreview::new()
        .take()
        .map(|result| FfiLinkDetectionPreviewPayload {
            pool: result.pool,
            elapsed_ms: result.elapsed_ms,
            config: result.config,
            counts: FfiLinkDetectionPreviewCounts {
                current: result.counts.current,
                proposed: result.counts.proposed,
                unchanged: result.counts.unchanged,
                changed: result.counts.changed,
                new: result.counts.new,
                gone: result.counts.gone,
            },
            sections: result
                .sections
                .into_iter()
                .map(link_preview_section)
                .collect(),
        });
    to_result(&FfiLinkDetectionPreviewTaken { payload })
}

pub(in crate::remote::protocol) fn detection_grouping_preview(
    _conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::objects::preview::{FfiGroupingOutcome, RouteGroupingPreview};
    let ask: FfiLinkGroupingPreviewAsk = params(ask)?;
    check_strictness(&ask.strictness)?;
    let preview = RouteGroupingPreview::new();
    let run = preview.run(
        ask.strictness.min_match_pct,
        ask.strictness.endpoint_threshold,
    );
    // The grouping itself cannot be interrupted, so past the ceiling the link asks the run to
    // discard its result and answers that it was cancelled.
    let outcome = crate::runtime::block_on(async {
        tokio::time::timeout(GROUPING_PREVIEW_CEILING, run).await
    });
    let outcome = match outcome {
        Ok(outcome) => outcome.map_err(|error| error.to_string())?,
        Err(_) => {
            let _ = preview.cancel();
            FfiGroupingOutcome::Cancelled
        }
    };
    to_result(&match outcome {
        FfiGroupingOutcome::Grouped { groups, spreads } => FfiLinkGroupingPreview {
            outcome: "grouped".to_owned(),
            groups,
            spreads,
        },
        FfiGroupingOutcome::Cancelled => FfiLinkGroupingPreview {
            outcome: "cancelled".to_owned(),
            groups: Vec::new(),
            spreads: Vec::new(),
        },
        FfiGroupingOutcome::Refused => FfiLinkGroupingPreview {
            outcome: "refused".to_owned(),
            groups: Vec::new(),
            spreads: Vec::new(),
        },
    })
}

pub(in crate::remote::protocol) fn detection_preview_start(
    _browser: &str,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkDetectionPreviewStartAsk = params(ask)?;
    if !ask.lat.is_finite() || !ask.lng.is_finite() {
        return Err("the point is not finite".to_owned());
    }
    check_section_config(&ask.config)?;
    let started = crate::objects::preview::SectionPreview::new()
        .start(ask.lat, ask.lng, ask.config)
        .map_err(|error| error.to_string())?;
    let outcome = wire_word(&started.outcome);
    let hold = if outcome == "held" {
        crate::error::with_reader(crate::persistence::empty_reason::current_hold)
            .ok()
            .flatten()
    } else {
        None
    };
    to_result(&FfiLinkDetectionPreviewStarted {
        outcome,
        retry_at_ms: started.retry_at_ms,
        hold,
    })
}

pub(in crate::remote::protocol) fn detection_preview_cancel(
    _browser: &str,
    _ask: Value,
) -> Result<Value, String> {
    to_result(&FfiLinkDetectionPreviewCancelled {
        cancelled: crate::objects::preview::SectionPreview::new().cancel(),
    })
}
