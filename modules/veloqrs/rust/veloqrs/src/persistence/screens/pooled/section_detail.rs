//! The section detail screen's pooled read.

use super::*;

/// Everything the section detail screen paints with.
///
/// Every read here is committed rows. What the engine path answers from
/// memory is the activity count, the per-activity metrics and the section
/// record itself, and each of those is loaded from the same table at init,
/// so the pooled answers are the rows the memory tier is a copy of. The
/// one place the two can differ is a catalogue a detection has computed
/// and not yet saved, which is the deferred-regroup staleness the route
/// detail read above already records.
pub fn section_detail_data(conn: &Connection, section_id: &str) -> crate::FfiSectionDetailData {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::sections::merging::pooled as merging;
    use crate::persistence::sections::named::pooled as named;
    use crate::persistence::sections::pooled as sections_mod;
    use crate::persistence::sections::queries::pooled as sections;

    let names = named::NamesOnDemand(conn);
    let section = sections::section(
        conn,
        section_id,
        &named::overlay_names_for(conn, &[section_id]),
    )
    .map(|raw| {
        crate::FfiSection::from(raw)
            .with_portions(sections_mod::section_portions(conn, section_id))
            .with_last_date(sections_mod::section_last_date(conn, section_id))
    });

    let activity_ids: Vec<String> = section
        .as_ref()
        .map(|s| s.activity_ids.clone())
        .unwrap_or_default();
    let portion_activity_ids: Vec<String> = section
        .as_ref()
        .map(|s| {
            let mut seen = std::collections::HashSet::new();
            s.activity_portions
                .iter()
                .filter(|p| seen.insert(p.activity_id.clone()))
                .map(|p| p.activity_id.clone())
                .collect()
        })
        .unwrap_or_default();

    let mut metrics = activities::metrics_for_ids(conn, &activity_ids);
    let activity_rows: Vec<crate::FfiSectionActivityRow> = activity_ids
        .iter()
        .filter_map(|id| metrics.remove(id))
        .map(|m| crate::FfiSectionActivityRow {
            activity_id: m.activity_id,
            name: m.name,
            sport_type: m.sport_type,
            start_time: m.date as f64,
            distance: m.distance,
            moving_time: m.moving_time,
            average_speed: if m.moving_time > 0 {
                m.distance / f64::from(m.moving_time)
            } else {
                0.0
            },
        })
        .collect();

    let pinned_version =
        crate::persistence::sections::history::pooled::pinned_section_version(conn, section_id);

    let retirement = if section.is_some() {
        None
    } else {
        crate::persistence::sections::history::pooled::retirement_of(conn, section_id).map(|r| {
            let into_name = r
                .into
                .as_ref()
                .and_then(|id| {
                    sections::section(conn, id, &named::overlay_names_for(conn, &[id.as_str()]))
                })
                .and_then(|s| s.name);
            crate::FfiSectionRetirement {
                kind: r.kind,
                at: r.at,
                into: r.into,
                into_name,
                restorable_version: r.restorable_version,
            }
        })
    };

    let (start_reason, end_reason) = match section.as_ref() {
        Some(s) if s.section_type == "auto" && pinned_version.is_none() => {
            let line =
                crate::persistence::codec::decode_polyline(&s.encoded_polyline).unwrap_or_default();
            crate::persistence::sections::history::pooled::end_reasons_of(
                conn, section_id, &line, &names,
            )
        }
        _ => (None, None),
    };

    crate::FfiSectionDetailData {
        activity_count: activity_count(conn),
        retirement,
        merge_candidates: merging::merge_candidates(conn, section_id, &names),
        excluded_activity_ids: sections::excluded_activity_ids(conn, section_id),
        has_original_bounds: sections::has_original_bounds(conn, section_id),
        activity_rows,
        map_signatures: activities::map_signatures_for_ids(conn, &activity_ids),
        missing_time_stream_ids: activities::time_streams_owed_upstream(
            conn,
            &portion_activity_ids,
        ),
        history_count: crate::persistence::sections::history::pooled::listed_history_count(
            conn, section_id,
        ),
        geometry_versions: crate::persistence::sections::history::pooled::listed_geometry_versions(
            conn,
            section_id,
            pinned_version,
        ),
        pinned_version: pinned_version.map(|v| v as f64),
        blocks: crate::persistence::screen_layout::read(
            conn,
            crate::persistence::screen_layout::Screen::Section,
        ),
        imagery_sharp: section.as_ref().and_then(|s| {
            let points = crate::persistence::codec::decode_polyline(&s.encoded_polyline)?;
            let bounds = crate::Bounds::from_points(&points)?;
            crate::basemap::regional_imagery_covers(&crate::basemap::GeoBox {
                south: bounds.min_lat,
                north: bounds.max_lat,
                west: bounds.min_lng,
                east: bounds.max_lng,
            })
        }),
        start_reason,
        end_reason,
        waiting: crate::persistence::sections::waiting::read(conn, section_id),
        section,
    }
}

/// The section's change ledger as the history card lists it, oldest first.
/// The detail read carries only how many rows that is, so building every
/// row's line and rides waits for the card that shows them.
pub fn section_history_events(
    conn: &Connection,
    section_id: &str,
) -> Vec<crate::FfiSectionHistoryEvent> {
    use crate::persistence::sections::named::pooled as named;
    crate::persistence::sections::history::pooled::linked_section_history(
        conn,
        section_id,
        &named::NamesOnDemand(conn),
    )
}
