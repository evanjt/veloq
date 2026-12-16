//! The activities of a window as columns of figures, for a chart that plots
//! one figure against another across a season.
//!
//! Which activities pass is the feed's one matcher, and each row's figures are
//! read through the typing the feed card and the detail record own, so this
//! read and the feed cannot disagree on either.

use rusqlite::{Connection, params};

use crate::persistence::feed_match::{FACT_PREFIX, Facts, Matcher, OWN_COLUMNS_AT};
use crate::remote::protocol::{
    FfiActivityColumn, FfiActivityColumnPair, FfiActivityColumnTrend, FfiLinkActivityColumns,
};
use crate::{FfiActivityBodiesQuery, FfiSportFamily};

/// The most rows a read answers; the newest are kept.
pub(crate) const MAX_ROWS: usize = 5_000;

const COLUMN_COUNT: usize = 13;

impl FfiActivityColumn {
    fn index(self) -> usize {
        match self {
            Self::Distance => 0,
            Self::MovingTime => 1,
            Self::Climb => 2,
            Self::Load => 3,
            Self::AverageHeartRate => 4,
            Self::MaxHeartRate => 5,
            Self::AveragePower => 6,
            Self::NormalisedPower => 7,
            Self::Intensity => 8,
            Self::EfficiencyFactor => 9,
            Self::Decoupling => 10,
            Self::AverageSpeed => 11,
            Self::Calories => 12,
        }
    }
}

/// A least-squares line and the spread of the points about it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct LineFit {
    pub(crate) slope: f64,
    pub(crate) intercept: f64,
    /// Standard deviation of `y` about the line, zero for two points.
    pub(crate) spread: f64,
}

/// The line through `points` by least squares. Absent for fewer than two
/// points or points that all share one `x`.
pub(crate) fn fit_line(points: &[(f64, f64)]) -> Option<LineFit> {
    if points.len() < 2 {
        return None;
    }
    let n = points.len() as f64;
    let mean_x = points.iter().map(|(x, _)| x).sum::<f64>() / n;
    let mean_y = points.iter().map(|(_, y)| y).sum::<f64>() / n;
    let sxx: f64 = points.iter().map(|(x, _)| (x - mean_x).powi(2)).sum();
    if sxx == 0.0 {
        return None;
    }
    let slope = points
        .iter()
        .map(|(x, y)| (x - mean_x) * (y - mean_y))
        .sum::<f64>()
        / sxx;
    let intercept = mean_y - slope * mean_x;
    let residual: f64 = points
        .iter()
        .map(|(x, y)| (y - (intercept + slope * x)).powi(2))
        .sum();
    let spread = if points.len() > 2 {
        (residual / (n - 2.0)).sqrt()
    } else {
        0.0
    };
    Some(LineFit {
        slope,
        intercept,
        spread,
    })
}

struct Row {
    id: String,
    name: String,
    start_date_local: String,
    sport: String,
    family: FfiSportFamily,
    figures: [f64; COLUMN_COUNT],
}

fn row_of(key: &str, raw: &str) -> Option<Row> {
    let card = crate::persistence::activities::feed_card(|| None, key, None, raw, false, None)?;
    let record = crate::persistence::activities::activity_record(key, raw);
    let figure = |value: Option<f64>| value.filter(|v| v.is_finite()).unwrap_or(f64::NAN);
    let mut figures = [f64::NAN; COLUMN_COUNT];
    let mut set = |column: FfiActivityColumn, value: Option<f64>| {
        figures[column.index()] = figure(value);
    };
    set(FfiActivityColumn::Distance, card.distance);
    set(FfiActivityColumn::MovingTime, card.moving_time);
    set(FfiActivityColumn::Climb, card.elevation_gain);
    set(FfiActivityColumn::Load, card.training_load);
    set(FfiActivityColumn::AverageHeartRate, card.avg_hr);
    set(FfiActivityColumn::MaxHeartRate, card.max_hr);
    set(FfiActivityColumn::AveragePower, card.avg_power);
    set(FfiActivityColumn::NormalisedPower, card.normalised_power);
    set(FfiActivityColumn::Intensity, card.intensity);
    set(
        FfiActivityColumn::EfficiencyFactor,
        record.as_ref().and_then(|r| r.efficiency_factor),
    );
    set(
        FfiActivityColumn::Decoupling,
        record.as_ref().and_then(|r| r.decoupling),
    );
    set(FfiActivityColumn::AverageSpeed, card.average_speed);
    set(FfiActivityColumn::Calories, card.calories);
    let sport = card.sport_type.unwrap_or_default();
    Some(Row {
        id: card.id,
        name: card.name,
        start_date_local: card.start_date_local,
        family: FfiSportFamily::of(&sport),
        sport,
        figures,
    })
}

fn packed(rows: &[Row], column: FfiActivityColumn) -> Vec<u8> {
    rows.iter()
        .flat_map(|row| row.figures[column.index()].to_le_bytes())
        .collect()
}

fn trend_of(rows: &[Row], pair: FfiActivityColumnPair) -> Option<FfiActivityColumnTrend> {
    let points: Vec<(f64, f64)> = rows
        .iter()
        .map(|row| (row.figures[pair.x.index()], row.figures[pair.y.index()]))
        .filter(|(x, y)| x.is_finite() && y.is_finite())
        .collect();
    let fit = fit_line(&points)?;
    Some(FfiActivityColumnTrend {
        slope: fit.slope,
        intercept: fit.intercept,
        spread: fit.spread,
        rows: u32::try_from(points.len()).unwrap_or(u32::MAX),
    })
}

/// The activities stored under a start in `start_ts..=end_ts` (the wall-clock
/// seconds the bodies are keyed by) and in `families` (none reads them all),
/// oldest first, at most [`MAX_ROWS`] of them with the newest kept, and the
/// line through `pair` when one is asked.
pub(crate) fn activity_columns(
    conn: &Connection,
    start_ts: i64,
    end_ts: i64,
    families: &[FfiSportFamily],
    pair: Option<FfiActivityColumnPair>,
) -> rusqlite::Result<FfiLinkActivityColumns> {
    let query = FfiActivityBodiesQuery {
        oldest_ts: Some(start_ts as f64),
        newest_ts: Some(end_ts as f64),
        needle: String::new(),
        sport_families: families.to_vec(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
        filters: Default::default(),
    };
    let matcher = Matcher::new(&query);
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {FACT_PREFIX}, {columns}, b.activity_id
         FROM activity_bodies b
         LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
         WHERE b.date >= ?1 AND b.date <= ?2
         ORDER BY b.date DESC, b.activity_id DESC",
        columns = matcher.columns(),
    ))?;
    let mut found = stmt.query(params![start_ts, end_ts])?;
    let mut rows: Vec<Row> = Vec::new();
    let mut matched = 0u32;
    while let Some(row) = found.next()? {
        let Some(facts) = Facts::read(row)? else {
            continue;
        };
        if !matcher.admits(&facts, true) {
            continue;
        }
        matched = matched.saturating_add(1);
        if rows.len() < MAX_ROWS
            && let Some(typed) = row_of(
                &row.get::<_, String>(OWN_COLUMNS_AT)?,
                &row.get::<_, String>(0)?,
            )
        {
            rows.push(typed);
        }
    }
    rows.reverse();

    Ok(FfiLinkActivityColumns {
        trend: pair.and_then(|pair| trend_of(&rows, pair)),
        distance: packed(&rows, FfiActivityColumn::Distance),
        moving_time: packed(&rows, FfiActivityColumn::MovingTime),
        climb: packed(&rows, FfiActivityColumn::Climb),
        load: packed(&rows, FfiActivityColumn::Load),
        average_heart_rate: packed(&rows, FfiActivityColumn::AverageHeartRate),
        max_heart_rate: packed(&rows, FfiActivityColumn::MaxHeartRate),
        average_power: packed(&rows, FfiActivityColumn::AveragePower),
        normalised_power: packed(&rows, FfiActivityColumn::NormalisedPower),
        intensity: packed(&rows, FfiActivityColumn::Intensity),
        efficiency_factor: packed(&rows, FfiActivityColumn::EfficiencyFactor),
        decoupling: packed(&rows, FfiActivityColumn::Decoupling),
        average_speed: packed(&rows, FfiActivityColumn::AverageSpeed),
        calories: packed(&rows, FfiActivityColumn::Calories),
        matched_count: matched,
        ids: rows.iter().map(|r| r.id.clone()).collect(),
        names: rows.iter().map(|r| r.name.clone()).collect(),
        start_date_local: rows.iter().map(|r| r.start_date_local.clone()).collect(),
        families: rows
            .iter()
            .map(|r| r.family.name().to_lowercase())
            .collect(),
        sports: rows.into_iter().map(|r| r.sport).collect(),
    })
}

#[cfg(test)]
#[path = "tests/activity_columns.rs"]
mod tests;
