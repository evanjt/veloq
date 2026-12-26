//! The feed's page of cards and its totals, read off a pooled connection.

use super::*;

/// The feed's read: the bodies matched and paged, each typed as the card
/// draws it. A body that will not parse is left off the
/// page and still counts, so the offsets of the pages after it hold.
pub(crate) fn feed_card_page(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
) -> rusqlite::Result<crate::FfiFeedCardsPage> {
    let key_held = crate::net::garmin_key::GARMIN_KEY.client().is_some();
    feed_card_page_with_key(conn, query, key_held)
}

/// [`feed_card_page`] with the Garmin key's presence given, which a stub's
/// card reads to choose between an update and a pointer to the connector.
pub(crate) fn feed_card_page_with_key(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
    key_held: bool,
) -> rusqlite::Result<crate::FfiFeedCardsPage> {
    let mut cards = Vec::new();
    let (matched_count, has_more) =
        page_bodies(
            conn,
            query,
            |raw, key, web_id| match super::super::feed_card(
                || crate::persistence::ride_sources::garmin_id_of(conn, &key),
                &key,
                web_id,
                &raw,
                key_held,
                crate::persistence::ride_parts::origin_of(
                    conn,
                    &key,
                    crate::persistence::ride_parts::Part::Figures,
                )
                .unwrap_or_default(),
            ) {
                Some(mut card) => {
                    card.source = crate::persistence::ride_sources::label_of(
                        &crate::persistence::ride_sources::holders_of(conn, &key)
                            .unwrap_or_default(),
                    );
                    card.sync_failure = crate::persistence::activity_sync_failures::of(conn, &key)
                        .unwrap_or_default();
                    card.heatmap_hidden = crate::persistence::tiles::is_heatmap_hidden(conn, &key);
                    card.watch_question_open =
                        crate::persistence::lift_pairing::watch_question_of(conn, &key)
                            .ok()
                            .flatten()
                            .is_some();
                    card.labels =
                        crate::persistence::activity_labels::of(conn, &key).unwrap_or_default();
                    card.imagery_sharp = imagery_sharp(conn, &key);
                    card.terrain_pose = stored_pose(
                        conn,
                        &key,
                        crate::persistence::terrain_pose::WindowClass::Sheet,
                    );
                    card.terrain_pose_panel = stored_pose(
                        conn,
                        &key,
                        crate::persistence::terrain_pose::WindowClass::Panel,
                    );
                    cards.push(card);
                }
                None => log::warn!("veloqrs: [feed] stored body for {} skipped", key),
            },
        )?;
    Ok(crate::FfiFeedCardsPage {
        cards,
        matched_count,
        has_more,
    })
}

/// The set a totals read answers over.
pub(crate) enum TotalsOf<'a> {
    /// Every activity the feed's filter matches.
    Match(&'a crate::FfiActivityBodiesQuery),
    /// The activities under these row keys.
    Ids(&'a [String]),
}

/// The figures of one activity a totals read sums.
struct RowFigures {
    distance: Option<f64>,
    moving_time: Option<f64>,
    elapsed_time: Option<f64>,
    climb: Option<f64>,
    load: Option<f64>,
    calories: Option<f64>,
}

fn add_figures(totals: &mut crate::FfiFeedTotals, figures: &RowFigures) {
    let add = |sum: &mut crate::FfiFeedSum, value: Option<f64>| {
        if let Some(value) = value {
            sum.sum += value;
            sum.rows += 1;
        }
    };
    totals.count += 1;
    add(&mut totals.distance, figures.distance);
    add(&mut totals.moving_time, figures.moving_time);
    add(&mut totals.elapsed_time, figures.elapsed_time);
    add(&mut totals.climb, figures.climb);
    add(&mut totals.load, figures.load);
    add(&mut totals.calories, figures.calories);
}

/// Visit every activity a totals read covers, with its figures and
/// labels. The set goes through the one
/// [`Matcher`](crate::persistence::feed_match::Matcher) the page uses.
fn scan_totals(
    conn: &Connection,
    of: TotalsOf<'_>,
    with_labels: bool,
    mut visit: impl FnMut(&crate::persistence::feed_match::Facts, &RowFigures),
) -> rusqlite::Result<()> {
    use crate::FfiFeedFigure as Figure;
    use crate::persistence::feed_match::{FACT_PREFIX, Facts, Matcher, OWN_COLUMNS_AT};
    let open = crate::FfiActivityBodiesQuery {
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: Vec::new(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
        filters: Default::default(),
    };
    let (query, ids) = match of {
        TotalsOf::Match(query) => (query, None),
        TotalsOf::Ids([]) => return Ok(()),
        TotalsOf::Ids(ids) => (&open, Some(ids)),
    };
    let matcher = if with_labels {
        Matcher::for_label_totals(query)
    } else {
        Matcher::for_figures(query)
    };
    let by_id = ids.map_or_else(String::new, |ids| {
        format!(
            " AND b.activity_id IN ({})",
            crate::persistence::sql::question_marks(ids.len())
        )
    });
    let mut stmt = conn.prepare(&format!(
        "SELECT {FACT_PREFIX}, {columns},
                CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.distance') END,
                CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.moving_time') END
         FROM activity_bodies b
         LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
         WHERE b.date >= ? AND b.date <= ?{by_id}",
        columns = matcher.columns(),
    ))?;
    let mut args: Vec<rusqlite::types::Value> = vec![
        query
            .oldest_ts
            .map_or(i64::MIN, crate::ffi_types::int_from_wire)
            .into(),
        query
            .newest_ts
            .map_or(i64::MAX, crate::ffi_types::int_from_wire)
            .into(),
    ];
    args.extend(ids.into_iter().flatten().map(|id| id.clone().into()));
    let mut rows = stmt.query(rusqlite::params_from_iter(args))?;
    while let Some(row) = rows.next()? {
        let Some(facts) = Facts::read(row)? else {
            continue;
        };
        if !matcher.admits(&facts, true) {
            continue;
        }
        // The body's own figures, as the card reads them: the metrics row
        // keeps a missing distance as zero.
        let figures = RowFigures {
            distance: row.get::<_, Option<f64>>(OWN_COLUMNS_AT)?,
            moving_time: row.get::<_, Option<f64>>(OWN_COLUMNS_AT + 1)?,
            elapsed_time: facts.figure(Figure::ElapsedTime),
            climb: facts.stored_climb(),
            load: facts.figure(Figure::Load),
            calories: facts.figure(Figure::Calories),
        };
        visit(&facts, &figures);
    }
    Ok(())
}

/// The totals of a set of activities: the count, and for each figure the
/// sum and how many rows carried it. A set named by a filter goes through
/// the one [`Matcher`](crate::persistence::feed_match::Matcher) the page
/// uses, so a total and its list agree; a set named by ids is the rows
/// under those keys, the filter not applied.
pub(crate) fn feed_totals(
    conn: &Connection,
    of: TotalsOf<'_>,
) -> rusqlite::Result<crate::FfiFeedTotals> {
    let mut totals = crate::FfiFeedTotals::default();
    scan_totals(conn, of, false, |_, figures| {
        add_figures(&mut totals, figures);
    })?;
    Ok(totals)
}

/// The totals of what a filter matches, one group per label the matched
/// activities carry and one for those with none. An activity with two
/// labels is in both groups; `total` counts it once. Groups run most
/// activities first, then by label.
pub(crate) fn feed_label_totals(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
) -> rusqlite::Result<crate::FfiFeedLabelTotals> {
    use std::collections::HashMap;
    let mut answer = crate::FfiFeedLabelTotals::default();
    let mut groups: HashMap<String, crate::FfiFeedLabelTotal> = HashMap::new();
    scan_totals(conn, TotalsOf::Match(query), true, |facts, figures| {
        add_figures(&mut answer.total, figures);
        if facts.labels().is_empty() {
            add_figures(&mut answer.unlabelled, figures);
        }
        for label in facts.labels() {
            let group = groups
                .entry(crate::persistence::activity_labels::key_of(label))
                .or_insert_with(|| crate::FfiFeedLabelTotal {
                    label: label.clone(),
                    totals: crate::FfiFeedTotals::default(),
                });
            add_figures(&mut group.totals, figures);
        }
    })?;
    let mut ordered: Vec<(String, crate::FfiFeedLabelTotal)> = groups.into_iter().collect();
    ordered.sort_by(|(a_key, a), (b_key, b)| {
        b.totals
            .count
            .cmp(&a.totals.count)
            .then_with(|| a_key.cmp(b_key))
    });
    answer.labels = ordered.into_iter().map(|(_, group)| group).collect();
    Ok(answer)
}

/// How many stored bodies each sport family holds in the query's window
/// under every narrowing but the family filter, so a chip shows what
/// turning it on would list. Families with no body are absent. It matches
/// through the same [`Matcher`](crate::persistence::feed_match::Matcher)
/// the page does.
pub(crate) fn family_counts(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
) -> rusqlite::Result<Vec<(crate::FfiSportFamily, u32)>> {
    let matcher = crate::persistence::feed_match::Matcher::new(query);
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {prefix}, {columns}
         FROM activity_bodies b
         LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
         WHERE b.date >= ?1 AND b.date <= ?2",
        prefix = crate::persistence::feed_match::FACT_PREFIX,
        columns = matcher.columns(),
    ))?;
    let mut rows = stmt.query(params![
        query
            .oldest_ts
            .map_or(i64::MIN, crate::ffi_types::int_from_wire),
        query
            .newest_ts
            .map_or(i64::MAX, crate::ffi_types::int_from_wire)
    ])?;
    let mut counts = [0u32; crate::FfiSportFamily::ALL.len()];
    while let Some(row) = rows.next()? {
        let Some(facts) = crate::persistence::feed_match::Facts::read(row)? else {
            continue;
        };
        if !matcher.admits(&facts, false) {
            continue;
        }
        let family = crate::FfiSportFamily::of(facts.sport());
        if let Some(at) = crate::FfiSportFamily::ALL.iter().position(|f| *f == family) {
            counts[at] += 1;
        }
    }
    Ok(crate::FfiSportFamily::ALL
        .into_iter()
        .zip(counts)
        .filter(|(_, count)| *count > 0)
        .collect())
}

/// The `ORDER BY` terms of the feed read. The Name order is not here: it
/// folds accents, which SQL cannot, so [`page_bodies`] orders it after the
/// match. The sorted value is the metrics
/// column, with the stored body read where the metrics row is missing, so
/// a row keeps its place (the climb is the matcher's rule over the body); a row with no value comes last in either
/// direction. Ties fall back to newest first.
fn order_clause(sort: Option<crate::FfiFeedSort>) -> String {
    use crate::FfiFeedSortKey as Key;
    let body = |field: &str| {
        format!("CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.{field}') END")
    };
    let Some(sort) = sort else {
        return "b.date DESC, b.activity_id DESC".into();
    };
    let direction = if sort.descending { "DESC" } else { "ASC" };
    let value = match sort.key {
        Key::Date => return format!("b.date {direction}, b.activity_id {direction}"),
        Key::Distance => format!("COALESCE(m.distance, {})", body("distance")),
        Key::MovingTime => format!("COALESCE(m.moving_time, {})", body("moving_time")),
        Key::ElevationGain => crate::persistence::feed_match::climb_sql("b.raw"),
        Key::TrainingLoad => {
            format!("COALESCE(m.training_load, {})", body("icu_training_load"))
        }
        Key::Name => return "b.date DESC, b.activity_id DESC".into(),
        Key::AverageHeartRate => body("average_heartrate"),
        Key::MaxHeartRate => body("max_heartrate"),
        Key::AveragePower => body("icu_average_watts"),
        Key::MaxPower => format!(
            "COALESCE({}, {})",
            body("icu_pm_p_max"),
            body("device_max_power")
        ),
        Key::NormalisedPower => body("icu_weighted_avg_watts"),
        Key::Intensity => body("icu_intensity"),
        Key::AverageSpeed => crate::persistence::feed_match::shown_average_speed_sql(
            "b.raw",
            &format!("COALESCE(m.distance, {})", body("distance")),
            &format!("COALESCE(m.moving_time, {})", body("moving_time")),
        ),
        Key::MaxSpeed => body("max_speed"),
        Key::Cadence => crate::sport::cadence_per_minute_sql(
            &body("average_cadence"),
            "COALESCE(m.sport_type, CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.type') END)",
        ),
        Key::Calories => body("calories"),
        Key::Temperature => format!(
            "COALESCE({}, {})",
            body("average_weather_temp"),
            body("average_temp")
        ),
        Key::ElapsedTime => body("elapsed_time"),
        Key::Effort => body("icu_rpe"),
        Key::Feel => body("feel"),
    };
    format!("({value}) IS NULL, {value} {direction}, b.date DESC, b.activity_id DESC")
}

/// The bodies in a window, newest first, narrowed by a search and a sport
/// chip, then paged. The match runs over the whole window before the page
/// is taken, and the count is of every match. `take` receives each body
/// on the page with its row key and web link id. Answers the count and
/// whether more follow the page.
///
/// The match is the shared [`Matcher`](crate::persistence::feed_match::Matcher).
/// The name and sport come from `activity_metrics`, which the body write
/// fills in the same transaction; every other figure is read from the
/// stored body in the same statement, and only when a filter asks for it.
/// A body the metrics write missed is matched on its own payload, and one
/// that will not parse matches no search. The scan copies a body out only for a row the metrics write
/// missed, and the page's own rows are read by key afterwards.
fn page_bodies(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
    mut take: impl FnMut(String, String, Option<String>),
) -> rusqlite::Result<(u32, bool)> {
    let judge = crate::persistence::feed_match::Matcher::new(query);
    let filtered = judge.is_active();
    let first = query.offset as usize;
    let last = query
        .limit
        .map_or(usize::MAX, |limit| first.saturating_add(limit as usize));

    let mut stmt = conn.prepare_cached(&format!(
        concat!(
            "SELECT {prefix}, {columns},
                b.activity_id, ",
            crate::persistence::ride_sources::named_upstream_sql!("b.activity_id"),
            ",
                COALESCE(m.name, {name_body})
         FROM activity_bodies b
         LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
         WHERE b.date >= ?1 AND b.date <= ?2
         ORDER BY {order}"
        ),
        prefix = crate::persistence::feed_match::SCAN_PREFIX,
        columns = judge.columns(),
        name_body = "CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.name') END",
        order = order_clause(query.sort),
    ))?;
    let mut raw = conn.prepare_cached("SELECT raw FROM activity_bodies WHERE activity_id = ?1")?;
    let mut rows = stmt.query(params![
        query
            .oldest_ts
            .map_or(i64::MIN, crate::ffi_types::int_from_wire),
        query
            .newest_ts
            .map_or(i64::MAX, crate::ffi_types::int_from_wire)
    ])?;
    let by_name = query
        .sort
        .filter(|sort| matches!(sort.key, crate::FfiFeedSortKey::Name));
    // Under the Name order a match is kept as its folded name and key, in
    // the newest-first order the read gave, and ordered after the scan.
    let mut named: Vec<(Option<String>, String, Option<String>)> = Vec::new();
    let mut matched = 0usize;
    const OWN: usize = crate::persistence::feed_match::OWN_COLUMNS_AT;
    while let Some(row) = rows.next()? {
        let hit = !filtered
            || match crate::persistence::feed_match::Facts::read(row)? {
                Some(facts) => judge.admits(&facts, true),
                None => false,
            };
        if !hit {
            continue;
        }
        if by_name.is_some() {
            named.push((
                row.get::<_, Option<String>>(OWN + 2)?
                    .map(|n| crate::persistence::name_fold::fold_name(&n)),
                row.get(OWN)?,
                row.get(OWN + 1)?,
            ));
        } else if (first..last).contains(&matched) {
            let key = row.get::<_, String>(OWN)?;
            let web_id = super::super::intervals_web_id(
                &key,
                row.get::<_, Option<String>>(OWN + 1)?.as_deref(),
            );
            let body: String = raw.query_row(params![key], |r| r.get(0))?;
            take(body, key, web_id);
        }
        matched += 1;
    }
    if let Some(sort) = by_name {
        // A row with no name comes last in either direction, and equal
        // names keep their newest-first order.
        named.sort_by(|a, b| match (&a.0, &b.0) {
            (Some(x), Some(y)) if sort.descending => y.cmp(x),
            (Some(x), Some(y)) => x.cmp(y),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => std::cmp::Ordering::Equal,
        });
        for (_, key, web_id) in named
            .into_iter()
            .skip(first)
            .take(last.saturating_sub(first))
        {
            let body: String = raw.query_row(params![key], |r| r.get(0))?;
            let web_id = super::super::intervals_web_id(&key, web_id.as_deref());
            take(body, key, web_id);
        }
    }
    Ok((matched as u32, matched > last))
}
