//! What a line layer of the filtered activities would cost over the link: the
//! stored signature of every activity as one GeoJSON `FeatureCollection`, for
//! the whole library and for the library narrowed to one sport and to one year,
//! on the private corpus and on the corpus padded to a larger library.
//!
//! Also how far a signature strays from the track it stands for, so the zoom
//! past which a layer of signatures stops reading as the ride is a number.
//!
//!     cargo run --release -p veloqrs --example filtered_lines_cost -- --n 2000 --dump /tmp/lines
//!
//! Prints tables, asserts nothing.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::Write as _;
use std::time::{Duration, Instant};

use flate2::Compression;
use flate2::write::GzEncoder;
use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;
use veloqrs::persistence::codec::TrackRead;

#[path = "../../tracematch/tests/corpus/mod.rs"]
mod corpus;

const CORPUS: &str = "fullcorpus";
const SAMPLES: usize = 7;
const METRES_PER_DEGREE: f64 = 111_320.0;

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

fn median(mut xs: Vec<Duration>) -> Duration {
    xs.sort();
    xs[xs.len() / 2]
}

/// Sport and start of every corpus activity, from the corpus metadata.
fn meta() -> HashMap<String, (String, i64)> {
    let text = std::fs::read_to_string(corpus::dir(CORPUS).join("_meta.json")).unwrap_or_default();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
    value
        .as_object()
        .map(|map| {
            map.iter()
                .filter_map(|(id, m)| {
                    let sport = m.get("type")?.as_str()?.to_string();
                    let date = m.get("date")?.as_str()?;
                    let year: i64 = date.get(0..4)?.parse().ok()?;
                    let month: i64 = date.get(5..7)?.parse().ok()?;
                    let day: i64 = date.get(8..10)?.parse().ok()?;
                    // Days since the epoch, as a proleptic Gregorian count.
                    let days = days_from_civil(year, month, day);
                    Some((id.clone(), (sport, days * 86_400)))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn year_bounds(year: i64) -> (i64, i64) {
    (
        days_from_civil(year, 1, 1) * 86_400,
        days_from_civil(year + 1, 1, 1) * 86_400 - 1,
    )
}

fn push_degrees(out: &mut String, degrees: f64) {
    let micro = (degrees * 1e6).round() as i64;
    let whole = micro / 1_000_000;
    let frac = (micro % 1_000_000).abs();
    if micro < 0 && whole == 0 {
        out.push('-');
    }
    let _ = write!(out, "{whole}");
    if frac != 0 {
        let digits = format!("{frac:06}");
        let _ = write!(out, ".{}", digits.trim_end_matches('0'));
    }
}

struct Line {
    id: String,
    sport: String,
    start: i64,
    points: Vec<GpsPoint>,
    blob_len: usize,
}

/// The lines a filter keeps, read as the layer would read them: one join of the
/// signatures with the activities, decoded.
fn read_lines(conn: &Connection, sport: Option<&str>, year: Option<i64>) -> Vec<Line> {
    let mut sql = String::from(
        "SELECT s.activity_id, s.points, a.sport_type, a.start_date
         FROM signatures s JOIN activities a ON a.id = s.activity_id WHERE 1 = 1",
    );
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    if let Some(sport) = sport {
        sql.push_str(" AND a.sport_type = ?");
        params.push(Box::new(sport.to_string()));
    }
    if let Some(year) = year {
        let (from, to) = year_bounds(year);
        sql.push_str(" AND a.start_date BETWEEN ? AND ?");
        params.push(Box::new(from));
        params.push(Box::new(to));
    }
    sql.push_str(" ORDER BY a.start_date DESC");
    let mut stmt = conn.prepare(&sql).expect("prepare");
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(AsRef::as_ref).collect();
    stmt.query_map(refs.as_slice(), |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Vec<u8>>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Option<i64>>(3)?,
        ))
    })
    .expect("query")
    .flatten()
    .filter_map(
        |(id, blob, sport, start)| match TrackRead::from_blob(&blob) {
            TrackRead::Present(points) if points.len() >= 2 => Some(Line {
                id,
                sport,
                start: start.unwrap_or(0),
                blob_len: blob.len(),
                points,
            }),
            _ => None,
        },
    )
    .collect()
}

fn geojson(lines: &[Line]) -> String {
    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    for (i, line) in lines.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let id = serde_json::to_string(&line.id).unwrap_or_default();
        let sport = serde_json::to_string(&line.sport).unwrap_or_default();
        let _ = write!(
            out,
            r#"{{"type":"Feature","id":{id},"properties":{{"id":{id},"sport":{sport},"date":{}}},"geometry":{{"type":"LineString","coordinates":["#,
            line.start
        );
        for (j, p) in line.points.iter().enumerate() {
            if j > 0 {
                out.push(',');
            }
            out.push('[');
            push_degrees(&mut out, p.longitude);
            out.push(',');
            push_degrees(&mut out, p.latitude);
            out.push(']');
        }
        out.push_str("]}}");
    }
    out.push_str("]}");
    out
}

fn gzipped(text: &str) -> usize {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(text.as_bytes()).expect("gzip");
    encoder.finish().expect("gzip").len()
}

struct Cost {
    time: Duration,
    lines: usize,
    vertices: usize,
    raw: usize,
    gz: usize,
    packed: usize,
    text: String,
}

fn cost(conn: &Connection, sport: Option<&str>, year: Option<i64>) -> Cost {
    let mut times = Vec::with_capacity(SAMPLES);
    let mut text = String::new();
    let mut lines = Vec::new();
    for _ in 0..SAMPLES {
        let at = Instant::now();
        lines = read_lines(conn, sport, year);
        text = geojson(&lines);
        times.push(at.elapsed());
    }
    Cost {
        time: median(times),
        lines: lines.len(),
        vertices: lines.iter().map(|l| l.points.len()).sum(),
        raw: text.len(),
        gz: gzipped(&text),
        packed: lines.iter().map(|l| l.blob_len).sum(),
        text,
    }
}

fn row(label: &str, c: &Cost) {
    println!(
        "{label:<22} {:>8.2} ms {:>6} lines {:>8} vertices {:>11} raw {:>10} gz {:>10} packed",
        ms(c.time),
        c.lines,
        c.vertices,
        c.raw,
        c.gz,
        c.packed
    );
}

/// Metres from a point to the nearest point of a polyline, on a flat
/// projection centred on the point's latitude.
fn deviation(point: &GpsPoint, line: &[GpsPoint]) -> f64 {
    let kx = METRES_PER_DEGREE * point.latitude.to_radians().cos();
    let ky = METRES_PER_DEGREE;
    let px = point.longitude * kx;
    let py = point.latitude * ky;
    let mut best = f64::MAX;
    for pair in line.windows(2) {
        let (ax, ay) = (pair[0].longitude * kx, pair[0].latitude * ky);
        let (bx, by) = (pair[1].longitude * kx, pair[1].latitude * ky);
        let (dx, dy) = (bx - ax, by - ay);
        let len2 = dx * dx + dy * dy;
        let t = if len2 == 0.0 {
            0.0
        } else {
            (((px - ax) * dx + (py - ay) * dy) / len2).clamp(0.0, 1.0)
        };
        let (cx, cy) = (ax + t * dx, ay + t * dy);
        best = best.min(((px - cx).powi(2) + (py - cy).powi(2)).sqrt());
    }
    best
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let at = ((sorted.len() - 1) as f64 * p).round() as usize;
    sorted[at]
}

fn main() {
    let mut args = std::env::args().skip(1);
    let mut wanted: Option<usize> = None;
    let mut dump: Option<String> = None;
    while let Some(arg) = args.next() {
        if arg == "--n" {
            wanted = args.next().and_then(|n| n.parse().ok());
        } else if arg == "--dump" {
            dump = args.next();
        }
    }
    let meta = meta();
    let (tracks, _, _) = corpus::load_tracks(CORPUS, 1000);
    let mut library: Vec<(String, Vec<GpsPoint>, String, i64)> = tracks
        .iter()
        .map(|(id, points)| {
            let (sport, start) = meta
                .get(id)
                .cloned()
                .unwrap_or_else(|| ("Ride".to_string(), 0));
            (id.clone(), points.clone(), sport, start)
        })
        .collect();
    if let Some(n) = wanted {
        let mut round = 1;
        while library.len() < n {
            for (id, points, sport, start) in tracks.iter().map(|(id, p)| {
                let (sport, start) = meta
                    .get(id)
                    .cloned()
                    .unwrap_or_else(|| ("Ride".to_string(), 0));
                (id, p, sport, start)
            }) {
                if library.len() >= n {
                    break;
                }
                let moved = points
                    .iter()
                    .map(|p| GpsPoint {
                        latitude: p.latitude + round as f64,
                        longitude: p.longitude,
                        elevation: p.elevation,
                    })
                    .collect();
                library.push((format!("{id}-m{round}"), moved, sport, start));
            }
            round += 1;
        }
    }
    let points: usize = library.iter().map(|(_, t, _, _)| t.len()).sum();
    println!(
        "library: {} activities, {points} track points",
        library.len()
    );
    let mut by_sport: HashMap<&str, usize> = HashMap::new();
    let mut by_year: HashMap<i64, usize> = HashMap::new();
    for (_, _, sport, start) in &library {
        *by_sport.entry(sport.as_str()).or_default() += 1;
        *by_year.entry(1970 + start / 31_557_600).or_default() += 1;
    }
    let (sport, sport_n) = by_sport
        .iter()
        .max_by_key(|(_, n)| **n)
        .map(|(s, n)| (s.to_string(), *n))
        .unwrap_or_default();
    let (year, year_n) = by_year
        .iter()
        .max_by_key(|(_, n)| **n)
        .map(|(y, n)| (*y, *n))
        .unwrap_or_default();
    println!("commonest sport {sport} ({sport_n}), busiest year {year} ({year_n})");

    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("library.db");
    let path = path.to_str().unwrap();
    {
        let mut engine = PersistentEngine::new(path).expect("engine");
        let store = Instant::now();
        for (id, track, sport, start) in &library {
            engine
                .add_activity(id.clone(), track.clone(), sport.clone())
                .expect("add_activity");
            engine
                .update_activity_metadata(id, Some(*start), None, None, None)
                .expect("update_activity_metadata");
        }
        println!("store: {} ms", store.elapsed().as_millis());
    }
    let conn = Connection::open(path).expect("open");

    println!();
    println!(
        "the line layer, as GeoJSON text built from the stored signatures (median of {SAMPLES})"
    );
    let all = cost(&conn, None, None);
    row("every activity", &all);
    let one_sport = cost(&conn, Some(&sport), None);
    row(&format!("sport {sport}"), &one_sport);
    let one_year = cost(&conn, None, Some(year));
    row(&format!("year {year}"), &one_year);
    if let Some(dir) = &dump {
        std::fs::create_dir_all(dir).expect("dump dir");
        for (name, c) in [("all", &all), ("sport", &one_sport), ("year", &one_year)] {
            let path = format!("{dir}/lines-{name}-{}.geojson", library.len());
            std::fs::write(&path, &c.text).expect("write dump");
            println!("wrote {path} ({} lines)", c.lines);
        }
    }

    // A line thinned to the signature's tolerance but not capped at 100 vertices:
    // what a layer built from the tracks, as the sections layer is, would carry.
    println!();
    println!(
        "the same layer from an uncapped line at the signature tolerance (built from the tracks)"
    );
    let uncapped = tracematch::MatchConfig {
        max_simplified_points: u32::MAX,
        ..tracematch::MatchConfig::default()
    };
    let fine: Vec<Line> = library
        .iter()
        .filter_map(|(id, track, sport, start)| {
            let signature = tracematch::RouteSignature::from_points(id, track, &uncapped)?;
            Some(Line {
                id: id.clone(),
                sport: sport.clone(),
                start: *start,
                blob_len: veloqrs::persistence::codec::encode_polyline(&signature.points).len(),
                points: signature.points,
            })
        })
        .collect();
    let fine_cost = |lines: Vec<&Line>| {
        let owned: Vec<Line> = lines
            .into_iter()
            .map(|l| Line {
                id: l.id.clone(),
                sport: l.sport.clone(),
                start: l.start,
                blob_len: l.blob_len,
                points: l.points.clone(),
            })
            .collect();
        let at = Instant::now();
        let text = geojson(&owned);
        Cost {
            time: at.elapsed(),
            lines: owned.len(),
            vertices: owned.iter().map(|l| l.points.len()).sum(),
            raw: text.len(),
            gz: gzipped(&text),
            packed: owned.iter().map(|l| l.blob_len).sum(),
            text,
        }
    };
    let fine_all = fine_cost(fine.iter().collect());
    row("every activity", &fine_all);
    let fine_sport = fine_cost(fine.iter().filter(|l| l.sport == sport).collect());
    row(&format!("sport {sport}"), &fine_sport);
    let (from, to) = year_bounds(year);
    let fine_year = fine_cost(
        fine.iter()
            .filter(|l| l.start >= from && l.start <= to)
            .collect(),
    );
    row(&format!("year {year}"), &fine_year);
    println!("(time here is the GeoJSON write alone; the read of a stored layer is one row)");
    if let Some(dir) = &dump {
        let path = format!("{dir}/fine-all-{}.geojson", library.len());
        std::fs::write(&path, &fine_all.text).expect("write dump");
        println!("wrote {path} ({} lines)", fine_all.lines);
    }

    if wanted.is_none() {
        println!();
        println!("how far a signature strays from its track (unpadded corpus)");
        let lines = read_lines(&conn, None, None);
        let by_id: HashMap<&str, &Vec<GpsPoint>> =
            tracks.iter().map(|(id, p)| (id.as_str(), p)).collect();
        let mut worst: Vec<f64> = Vec::new();
        let mut spacing: Vec<f64> = Vec::new();
        let mut counts: Vec<usize> = Vec::new();
        let mut capped = 0usize;
        let mut distance_km: Vec<(f64, f64)> = Vec::new();
        for line in &lines {
            let Some(track) = by_id.get(line.id.as_str()) else {
                continue;
            };
            let max = track
                .iter()
                .filter(|p| p.is_valid())
                .map(|p| deviation(p, &line.points))
                .fold(0.0, f64::max);
            worst.push(max);
            counts.push(line.points.len());
            if line.points.len() >= 100 {
                capped += 1;
            }
            let length: f64 = line
                .points
                .windows(2)
                .map(|w| {
                    let kx = METRES_PER_DEGREE * w[0].latitude.to_radians().cos();
                    (((w[1].longitude - w[0].longitude) * kx).powi(2)
                        + ((w[1].latitude - w[0].latitude) * METRES_PER_DEGREE).powi(2))
                    .sqrt()
                })
                .sum();
            spacing.push(length / (line.points.len() - 1) as f64);
            distance_km.push((length / 1000.0, max));
        }
        worst.sort_by(f64::total_cmp);
        spacing.sort_by(f64::total_cmp);
        counts.sort_unstable();
        println!(
            "{} signatures, {capped} at the 100-vertex cap; vertices median {} p10 {} p90 {}",
            worst.len(),
            percentile(&counts.iter().map(|&c| c as f64).collect::<Vec<_>>(), 0.5),
            percentile(&counts.iter().map(|&c| c as f64).collect::<Vec<_>>(), 0.1),
            percentile(&counts.iter().map(|&c| c as f64).collect::<Vec<_>>(), 0.9),
        );
        println!(
            "vertex spacing m: median {:.0} p90 {:.0} max {:.0}",
            percentile(&spacing, 0.5),
            percentile(&spacing, 0.9),
            spacing.last().copied().unwrap_or(0.0)
        );
        println!(
            "worst deviation m per activity: median {:.0} p75 {:.0} p90 {:.0} p99 {:.0} max {:.0}",
            percentile(&worst, 0.5),
            percentile(&worst, 0.75),
            percentile(&worst, 0.9),
            percentile(&worst, 0.99),
            worst.last().copied().unwrap_or(0.0)
        );
        for limit in [10.0, 25.0, 50.0, 100.0, 250.0] {
            let over = worst.iter().filter(|&&d| d > limit).count();
            println!("  over {limit:>4} m: {over:>5} activities");
        }
        println!("worst deviation by signature length");
        for (lo, hi) in [
            (0.0, 5.0),
            (5.0, 10.0),
            (10.0, 20.0),
            (20.0, 50.0),
            (50.0, 1e9),
        ] {
            let mut bucket: Vec<f64> = distance_km
                .iter()
                .filter(|(km, _)| *km >= lo && *km < hi)
                .map(|(_, d)| *d)
                .collect();
            bucket.sort_by(f64::total_cmp);
            if bucket.is_empty() {
                continue;
            }
            println!(
                "  {lo:>3.0}-{} km: {:>4} activities, median {:.0} m, p90 {:.0} m",
                if hi > 1e8 {
                    "   ".to_string()
                } else {
                    format!("{hi:<3.0}")
                },
                bucket.len(),
                percentile(&bucket, 0.5),
                percentile(&bucket, 0.9)
            );
        }
        // Metres per CSS pixel at this latitude for 512 px tiles, as the renderer zooms.
        let lat = lines
            .first()
            .and_then(|l| l.points.first())
            .map_or(46.0, |p| p.latitude);
        println!("metres per CSS pixel at latitude {lat:.1}:");
        for z in [10, 11, 12, 13, 14, 15, 16] {
            let m = 40_075_016.686 * lat.to_radians().cos() / (512.0 * 2f64.powi(z));
            println!(
                "  z{z}: {m:.2} m/px; the p90 worst deviation is {:.1} px",
                percentile(&worst, 0.9) / m
            );
        }
    }
}
