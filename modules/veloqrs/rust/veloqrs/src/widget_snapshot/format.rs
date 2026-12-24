//! Numbers, distances, durations and dates as the widget prints them, in the
//! separators, units and words the app hands over in its context.

use super::{FfiWidgetContext, M_TO_FT, fill, int_text, translate, write_date};
use crate::clock::{Clock, day_count};
use crate::units::{KM_TO_MI, MAX_DURATION_SECONDS};

/// A number already written with a point and no grouping, rewritten with the
/// locale's decimal separator and grouped as the locale groups it.
pub(super) fn number_text(ascii: &str, ctx: &FfiWidgetContext) -> String {
    let words = &ctx.numbers;
    let (sign, unsigned) = match ascii.strip_prefix('-') {
        Some(rest) => ("-", rest),
        None => ("", ascii),
    };
    let (whole, fraction) = match unsigned.split_once('.') {
        Some((whole, fraction)) => (whole, Some(fraction)),
        None => (unsigned, None),
    };
    let minimum = words.minimum_grouping_digits.max(1) as usize;
    let grouped = if words.group.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || whole.len() < 3 + minimum
    {
        whole.to_string()
    } else {
        let mut out = String::new();
        for (i, digit) in whole.chars().enumerate() {
            if i > 0 && (whole.len() - i) % 3 == 0 {
                out.push_str(&words.group);
            }
            out.push(digit);
        }
        out
    };
    match fraction {
        Some(fraction) => {
            let decimal = if words.decimal.is_empty() {
                "."
            } else {
                &words.decimal
            };
            format!("{sign}{grouped}{decimal}{fraction}")
        }
        None => format!("{sign}{grouped}"),
    }
}

/// The CLDR cardinal category the app's translator picks for `count` in
/// `locale`'s language, for the languages the app ships and counts below a
/// million, where the only rules that differ are these. The operands are the
/// integer part and whether a decimal is shown, as `set_count` writes it.
pub(super) fn plural_category(locale: &str, count: f64) -> &'static str {
    let language = locale.split(['-', '_']).next().unwrap_or("");
    let whole = count.fract() == 0.0;
    let i = count.trunc().abs() as u64;
    match language {
        "ja" | "zh" => "other",
        // One for anything under two: 0, 1 and 1.5.
        "fr" | "pt" => {
            if i <= 1 {
                "one"
            } else {
                "other"
            }
        }
        // One for 1, and for a fraction whose integer part is 0 or 1.
        "da" => {
            if count == 1.0 || (!whole && i <= 1) {
                "one"
            } else {
                "other"
            }
        }
        "pl" => {
            if !whole {
                "other"
            } else if i == 1 {
                "one"
            } else if (2..=4).contains(&(i % 10)) && !(12..=14).contains(&(i % 100)) {
                "few"
            } else {
                "many"
            }
        }
        _ => {
            if whole && i == 1 {
                "one"
            } else {
                "other"
            }
        }
    }
}

/// A week's time in the units the app passes: "45 s", "30 min", "1 h 30 min",
/// seconds dropped once there is a whole minute, as they are once there are
/// hours. A unit the context lacks is written with its SI symbol.
pub(super) fn duration_human(ctx: &FfiWidgetContext, seconds: f64) -> String {
    let total = if seconds.is_finite() && seconds > 0.0 {
        seconds.min(MAX_DURATION_SECONDS).round() as u64
    } else {
        0
    };
    if total < 60 {
        return fill(ctx, "units.secondsValue", &[("value", total.to_string())])
            .unwrap_or_else(|| format!("{total} s"));
    }
    let minutes = total / 60;
    if minutes < 60 {
        return fill(ctx, "units.minutesValue", &[("value", minutes.to_string())])
            .unwrap_or_else(|| format!("{minutes} min"));
    }
    let (hours, minutes) = (minutes / 60, minutes % 60);
    if minutes == 0 {
        return fill(ctx, "units.hoursValue", &[("value", hours.to_string())])
            .unwrap_or_else(|| format!("{hours} h"));
    }
    let slots = [
        ("hours", hours.to_string()),
        ("minutes", minutes.to_string()),
    ];
    fill(ctx, "units.hoursMinutes", &slots).unwrap_or_else(|| format!("{hours} h {minutes} min"))
}

/// `toFixed(1)`: an exact tie rounds away from zero, where Rust's own
/// formatting rounds it to even and would print 1.25 km as "1.2 km".
pub(super) fn fixed1(v: f64) -> String {
    let quarter = v * 4.0;
    if quarter.fract() == 0.0 && (quarter as i64) % 2 != 0 {
        return format!("{:.1}", v + 0.05 * v.signum());
    }
    format!("{v:.1}")
}

/// "500 m" and "1.5 km", or "800 ft" and "0.9 mi".
pub(super) fn format_distance(meters: f64, ctx: &FfiWidgetContext) -> String {
    let is_metric = ctx.is_metric;
    if !meters.is_finite() || meters < 0.0 {
        return if is_metric { "0 m" } else { "0 ft" }.to_string();
    }
    if is_metric {
        if meters < 1000.0 {
            return format!("{} m", number_text(&int_text(meters), ctx));
        }
        return format!("{} km", number_text(&fixed1(meters / 1000.0), ctx));
    }
    let miles = meters / 1000.0 * KM_TO_MI;
    if miles < 0.25 {
        return format!("{} ft", number_text(&int_text(meters * M_TO_FT), ctx));
    }
    format!("{} mi", number_text(&fixed1(miles), ctx))
}

/// "Today", "Yesterday", a weekday within the week, then a short date, with
/// the year once it is not this one. Calendar days on the wall clock, so a ride
/// yesterday at 4 pm reads as yesterday at 8 am today.
pub(super) fn relative_date_label(
    wall_seconds: f64,
    clock: Clock,
    ctx: &FfiWidgetContext,
) -> String {
    if !wall_seconds.is_finite() || wall_seconds <= 0.0 {
        return String::new();
    }
    let Some(date) = chrono::DateTime::from_timestamp(wall_seconds as i64, 0) else {
        return String::new();
    };
    let Some(now) = chrono::DateTime::from_timestamp(clock.now_wall_seconds, 0) else {
        return String::new();
    };
    let (date, now) = (date.date_naive(), now.date_naive());
    let diff = (now - date).num_days();
    use chrono::Datelike;
    if diff == 0 {
        return translate(ctx, "time.today").to_string();
    }
    if diff == 1 {
        return translate(ctx, "time.yesterday").to_string();
    }
    if diff < 7 {
        let weekday = date.weekday().num_days_from_sunday() as usize;
        if let Some(name) = ctx.dates.weekdays.get(weekday) {
            return name.clone();
        }
        return date.format("%Y-%m-%d").to_string();
    }
    let pattern = if veloq_link::window::year_differs(day_count(date), day_count(now)) {
        &ctx.dates.month_day_year
    } else {
        &ctx.dates.month_day
    };
    write_date(pattern, date).unwrap_or_else(|| date.format("%Y-%m-%d").to_string())
}
