//! Scanners that place a number, a unit or a target in a line, and the tokeniser built on them.

use super::*;
use std::collections::HashSet;

pub(super) type Matcher = fn(&[char], usize) -> Option<usize>;

pub(super) fn find_all(c: &[char], matcher: Matcher) -> Vec<(usize, usize)> {
    let mut spans = Vec::new();
    let mut i = 0;
    while i < c.len() {
        match matcher(c, i) {
            Some(end) if end > i => {
                spans.push((i, end));
                i = end;
            }
            _ => i += 1,
        }
    }
    spans
}

pub(super) fn is_word_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

pub(super) fn boundary(c: &[char], i: usize) -> bool {
    let before = i > 0 && is_word_char(c[i - 1]);
    let after = c.get(i).is_some_and(|&ch| is_word_char(ch));
    before != after
}

pub(super) fn skip_ws(c: &[char], mut i: usize) -> usize {
    while c.get(i).is_some_and(|ch| ch.is_whitespace()) {
        i += 1;
    }
    i
}

pub(super) fn digits(c: &[char], i: usize) -> Option<usize> {
    let mut j = i;
    while c.get(j).is_some_and(char::is_ascii_digit) {
        j += 1;
    }
    (j > i).then_some(j)
}

pub(super) fn lit(c: &[char], i: usize, s: &str) -> Option<usize> {
    let mut j = i;
    for ch in s.chars() {
        if c.get(j) != Some(&ch) {
            return None;
        }
        j += 1;
    }
    Some(j)
}

pub(super) fn is_digit_at(c: &[char], i: usize) -> bool {
    c.get(i).is_some_and(char::is_ascii_digit)
}

pub(super) fn is_lower_at(c: &[char], i: usize) -> bool {
    c.get(i).is_some_and(char::is_ascii_lowercase)
}

/// `\d+(\.\d+)?`
pub(super) fn number(c: &[char], i: usize) -> Option<usize> {
    let end = digits(c, i)?;
    if c.get(end) == Some(&'.')
        && let Some(frac) = digits(c, end + 1)
    {
        return Some(frac);
    }
    Some(end)
}

/// `\d+:\d\d`
pub(super) fn clock(c: &[char], i: usize) -> Option<usize> {
    let end = digits(c, i)?;
    if c.get(end) == Some(&':') && is_digit_at(c, end + 1) && is_digit_at(c, end + 2) {
        Some(end + 3)
    } else {
        None
    }
}

/// A clock, or a range of two.
pub(super) fn clock_range(c: &[char], i: usize) -> Option<usize> {
    let first = clock(c, i)?;
    let j = skip_ws(c, first);
    if c.get(j) == Some(&'-')
        && let Some(second) = clock(c, skip_ws(c, j + 1))
    {
        return Some(second);
    }
    Some(first)
}

pub(super) fn parse(c: &[char], start: usize, end: usize) -> f64 {
    c[start..end]
        .iter()
        .collect::<String>()
        .parse()
        .unwrap_or(f64::INFINITY)
}

/// The longest spelling from `table` at `i`, as its end. A word that ends in a letter
/// with another letter straight after it is a longer word, not this unit.
pub(super) fn spelling(c: &[char], i: usize, table: Spellings) -> Option<usize> {
    let mut best: Option<usize> = None;
    for &(base, optional) in table {
        let Some(mut end) = lit(c, i, base) else {
            continue;
        };
        for ch in optional.chars() {
            if c.get(end) == Some(&ch) {
                end += 1;
            }
        }
        let text = &c[i..end];
        let last = text.iter().rposition(|&ch| ch != '.').map(|k| text[k]);
        if last.is_some_and(|ch| ch.is_ascii_alphabetic()) && letter_follows(c, end) {
            continue;
        }
        if best.is_none_or(|b| end > b) {
            best = Some(end);
        }
    }
    best
}

pub(super) fn phrase(c: &[char], i: usize, alternatives: &[&str]) -> Option<usize> {
    if !boundary(c, i) {
        return None;
    }
    alternatives.iter().find_map(|alt| {
        let end = lit(c, i, alt)?;
        boundary(c, end).then_some(end)
    })
}

pub(super) fn warm_up(c: &[char], i: usize) -> Option<usize> {
    phrase(
        c,
        i,
        &[
            "w/u",
            "wu",
            "warmup",
            "warm up",
            "warm-up",
            "warming up",
            "warming-up",
        ],
    )
}

pub(super) fn cool_down(c: &[char], i: usize) -> Option<usize> {
    phrase(
        c,
        i,
        &[
            "c/d",
            "cd",
            "cooldown",
            "cool down",
            "cool-down",
            "cooling down",
            "cooling-down",
        ],
    )
}

pub(super) fn calm(c: &[char], i: usize) -> Option<usize> {
    phrase(
        c,
        i,
        &[
            "retour au calme",
            "vuelta a la calma",
            "retorno à calma",
            "volta à calma",
        ],
    )
}

pub(super) fn with_slash(c: &[char], i: usize) -> Option<usize> {
    if boundary(c, i) {
        lit(c, i, "w/")
    } else {
        None
    }
}

/// `r2'` and `r: 90s` as a rest.
pub(super) fn rest_prefix(c: &[char], i: usize) -> Option<usize> {
    if !boundary(c, i) || c.get(i) != Some(&'r') {
        return None;
    }
    let mut j = i + 1;
    if c.get(j) == Some(&':') {
        j += 1;
    }
    j = skip_ws(c, j);
    is_digit_at(c, j).then_some(j)
}

pub(super) fn two_apostrophes(c: &[char], i: usize) -> Option<usize> {
    lit(c, i, "''")
}

/// `digit by digit` as a repeat sign, matched from the first digit to just before the second.
pub(super) fn by_sign(c: &[char], i: usize) -> Option<usize> {
    if !is_digit_at(c, i) {
        return None;
    }
    let j = skip_ws(c, i + 1);
    if j == i + 1 {
        return None;
    }
    let k = lit(c, j, "by")?;
    let m = skip_ws(c, k);
    (m > k && is_digit_at(c, m)).then_some(m)
}

/// A decimal comma, as in `1,5km`: the comma between the digits.
pub(super) fn decimal_comma(c: &[char], i: usize) -> Option<usize> {
    if !is_digit_at(c, i) || c.get(i + 1) != Some(&',') || !is_digit_at(c, i + 2) {
        return None;
    }
    for fraction in [2, 1] {
        if (0..fraction).all(|k| is_digit_at(c, i + 2 + k)) {
            let mut j = skip_ws(c, i + 2 + fraction);
            let mut run = String::new();
            while is_lower_at(c, j) {
                run.push(c[j]);
                j += 1;
            }
            if ["km", "k", "h", "mi", "std"].contains(&run.as_str()) {
                return Some(i + 2 + fraction);
            }
        }
    }
    None
}

/// `@4:30/km`, `5:00-5:30 min per mile`, `3:45/100m pace`.
pub(super) fn clock_pace(c: &[char], i: usize) -> Option<usize> {
    let mut j = i;
    if c.get(j) == Some(&'@') {
        j += 1;
    }
    j = skip_ws(c, j);
    j = clock_range(c, j)?;
    j = skip_ws(c, j);
    if let Some(end) = lit(c, j, "min") {
        j = end;
    }
    j = skip_ws(c, j);
    j = if c.get(j) == Some(&'/') {
        j + 1
    } else {
        skip_ws(c, lit(c, j, "per")?)
    };
    j = if let Some(end) = lit(c, j, "km").or_else(|| lit(c, j, "mi")) {
        end
    } else {
        let hundred = lit(c, j, "100")?;
        lit(c, skip_ws(c, hundred), "m")?
    };
    let k = skip_ws(c, j);
    Some(lit(c, k, "pace").unwrap_or(j))
}

/// `@4:30`, a pace with its unit left off.
pub(super) fn at_clock(c: &[char], i: usize) -> Option<usize> {
    if c.get(i) != Some(&'@') {
        return None;
    }
    clock_range(c, skip_ws(c, i + 1))
}

/// `75%`, `85-90% ftp`.
pub(super) fn percent(c: &[char], i: usize) -> Option<usize> {
    let mut j = number(c, i)?;
    let k = skip_ws(c, j);
    if c.get(k) == Some(&'-')
        && let Some(end) = number(c, skip_ws(c, k + 1))
        && c.get(skip_ws(c, end)) == Some(&'%')
    {
        j = end;
    }
    j = skip_ws(c, j);
    if c.get(j) != Some(&'%') {
        return None;
    }
    j += 1;
    let mut k = skip_ws(c, j);
    if let Some(end) = lit(c, k, "of") {
        let after = skip_ws(c, end);
        if after > end {
            k = after;
        }
    }
    for threshold in [
        "ftp", "lthr", "hrmax", "maxhr", "max hr", "mas", "vma", "fcm", "css", "hfmax",
    ] {
        if let Some(end) = lit(c, k, threshold)
            && boundary(c, end)
        {
            return Some(end);
        }
    }
    Some(j)
}

/// `150bpm`, `200-250w`, `90rpm`.
pub(super) fn rated_unit(c: &[char], i: usize) -> Option<usize> {
    let mut j = digits(c, i)?;
    let k = skip_ws(c, j);
    if c.get(k) == Some(&'-')
        && let Some(end) = digits(c, skip_ws(c, k + 1))
        && rate_word(c, skip_ws(c, end)).is_some()
    {
        j = end;
    }
    rate_word(c, skip_ws(c, j))
}

pub(super) fn rate_word(c: &[char], i: usize) -> Option<usize> {
    let mut j = i;
    let mut run = String::new();
    while is_lower_at(c, j) {
        run.push(c[j]);
        j += 1;
    }
    ["bpm", "watt", "watts", "w", "rpm", "spm"]
        .contains(&run.as_str())
        .then_some(j)
}

/// `zone 2`, `z3-4`, `rpe 7/10`, `hr under 150`.
pub(super) fn zone(c: &[char], i: usize) -> Option<usize> {
    if i > 0 && (c[i - 1].is_ascii_digit() || c[i - 1] == '.') {
        return None;
    }
    if i > 1 && c[i - 2].is_ascii_digit() && c[i - 1].is_whitespace() {
        return None;
    }
    if !boundary(c, i) {
        return None;
    }
    for word in [
        "zone", "zona", "level", "rpe", "hr", "fc", "hf", "puls", "z", "l",
    ] {
        if let Some(end) = lit(c, i, word)
            && let Some(done) = zone_rest(c, end)
        {
            return Some(done);
        }
    }
    None
}

pub(super) fn zone_rest(c: &[char], from: usize) -> Option<usize> {
    let start = skip_ws(c, from);
    let mut number_starts = vec![start];
    for qualifier in ["under", "below", "over", "above", "max", "<", ">"] {
        if let Some(end) = lit(c, start, qualifier) {
            number_starts.insert(0, skip_ws(c, end));
            break;
        }
    }
    for at in number_starts {
        let Some(first) = digits(c, at) else {
            continue;
        };
        // The optional "/10", then the optional second end of a range, each tried taken first.
        let mut after_scale = Vec::new();
        let slash = skip_ws(c, first);
        if c.get(slash) == Some(&'/')
            && let Some(end) = lit(c, skip_ws(c, slash + 1), "10")
        {
            after_scale.push(end);
        }
        after_scale.push(first);
        for base in after_scale {
            let dash = skip_ws(c, base);
            let mut ends = Vec::new();
            if c.get(dash) == Some(&'-') {
                let from = skip_ws(c, dash + 1);
                let with_zone = lit(c, from, "zone").map(|end| skip_ws(c, end));
                let with_z = lit(c, from, "z");
                for candidate in [with_zone, with_z, Some(from)].into_iter().flatten() {
                    if let Some(end) = digits(c, candidate) {
                        ends.push(end);
                    }
                }
            }
            ends.push(base);
            for end in ends {
                if !(is_digit_at(c, end) || c.get(end) == Some(&':') || is_lower_at(c, end)) {
                    return Some(end);
                }
            }
        }
    }
    None
}

pub(super) fn vo2(c: &[char], i: usize) -> Option<usize> {
    if !boundary(c, i) {
        return None;
    }
    let base = lit(c, i, "vo2")?;
    if let Some(end) = lit(c, base, "max")
        && boundary(c, end)
    {
        return Some(end);
    }
    boundary(c, base).then_some(base)
}

pub(super) fn distance_unit(c: &[char], i: usize) -> Option<usize> {
    let mut j = i;
    while is_lower_at(c, j) {
        j += 1;
    }
    let run: String = c[i..j].iter().collect();
    ["km", "k", "mile", "miles", "mi"]
        .contains(&run.as_str())
        .then_some(j)
}

pub(super) fn pace_word(c: &[char], i: usize) -> Option<usize> {
    let after_race = lit(c, i, "race").map(|end| skip_ws(c, end));
    [after_race, Some(i)].into_iter().flatten().find_map(|at| {
        ["pace", "effort", "ritmo", "allure"]
            .iter()
            .find_map(|word| lit(c, at, word))
    })
}

/// `@ 5km pace`, `at 10k effort`, `im 70.3km tempo`.
pub(super) fn race_distance_at(c: &[char], i: usize) -> Option<usize> {
    let after = if c.get(i) == Some(&'@') {
        i + 1
    } else {
        let end = ["at", "op", "im"].iter().find_map(|w| lit(c, i, w))?;
        if !boundary(c, i) || !boundary(c, end) {
            return None;
        }
        end
    };
    let n = number(c, skip_ws(c, after))?;
    let unit = distance_unit(c, skip_ws(c, n))?;
    let mut k = unit;
    while c.get(k).is_some_and(|ch| ch.is_whitespace() || *ch == '-') {
        k += 1;
    }
    Some(
        pace_word(c, k)
            .or_else(|| lit(c, k, "tempo"))
            .unwrap_or(unit),
    )
}

/// `5km pace`, `10 k effort` that is not the work of a repeat.
pub(super) fn race_distance_pace(c: &[char], i: usize) -> Option<usize> {
    if i > 0 && (c[i - 1] == 'x' || c[i - 1].is_ascii_digit() || c[i - 1] == '.') {
        return None;
    }
    if i > 1 && c[i - 2] == 'x' && c[i - 1].is_whitespace() {
        return None;
    }
    let n = number(c, i)?;
    let unit = distance_unit(c, skip_ws(c, n))?;
    let mut k = unit;
    while c.get(k).is_some_and(|ch| ch.is_whitespace() || *ch == '-') {
        k += 1;
    }
    pace_word(c, k)
}

/// A one-sided `at`/`on` send-off such as `on 2:00`.
pub(super) fn on_number(c: &[char], i: usize) -> Option<usize> {
    if !boundary(c, i) {
        return None;
    }
    let end = lit(c, i, "on")?;
    let j = skip_ws(c, end);
    (j > end && is_digit_at(c, j)).then_some(j)
}

/// `@1:30` not followed by a pace unit.
pub(super) fn send_off_clock(c: &[char], i: usize) -> Option<usize> {
    if c.get(i) != Some(&'@') {
        return None;
    }
    let end = clock(c, skip_ws(c, i + 1))?;
    let mut j = skip_ws(c, end);
    if c.get(j) == Some(&'-')
        && let Some(second) = clock(c, skip_ws(c, j + 1))
    {
        j = skip_ws(c, second);
    }
    if c.get(j) == Some(&'/') || lit(c, j, "per").is_some() {
        None
    } else {
        Some(end)
    }
}

pub(super) fn empty_brackets(c: &[char], i: usize) -> Option<usize> {
    if c.get(i) != Some(&'(') {
        return None;
    }
    let j = skip_ws(c, i + 1);
    (c.get(j) == Some(&')')).then_some(j + 1)
}

pub(super) fn lonely_dash(c: &[char], i: usize) -> Option<usize> {
    let alone = c.get(i) == Some(&'-')
        && i > 0
        && c[i - 1].is_whitespace()
        && c.get(i + 1).is_some_and(|ch| ch.is_whitespace());
    alone.then_some(i + 1)
}

pub(super) fn range_dash(c: &[char], i: usize) -> bool {
    match c[i] {
        '-' => is_digit_at(c, skip_ws(c, i + 1)) || (i > 0 && range_digit_before(c, i)),
        _ => false,
    }
}

pub(super) fn range_digit_before(c: &[char], i: usize) -> bool {
    let mut j = i;
    while j > 0 && c[j - 1].is_whitespace() {
        j -= 1;
    }
    j > 0 && c[j - 1].is_ascii_digit()
}

pub(super) fn ascii_words(c: &[char]) -> HashSet<String> {
    let mut words = HashSet::new();
    let mut current = String::new();
    for &ch in c {
        if ch.is_ascii_lowercase() {
            current.push(ch);
        } else if !current.is_empty() {
            words.insert(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        words.insert(current);
    }
    words
}

pub(super) fn has(words: &[&str], exact: &[&str], parts: &[&str]) -> bool {
    words
        .iter()
        .any(|w| exact.contains(w) || parts.iter().any(|p| w.contains(p)))
}

pub(super) fn rest_strength(words: &[&str]) -> Option<Strength> {
    if has(words, REST_STRONG, REST_STRONG_PARTS)
        || has(words, BETWEEN, &[])
        || words.contains(&"with")
    {
        Some(Strength::Strong)
    } else if has(words, REST_WEAK, &[]) {
        Some(Strength::Weak)
    } else {
        None
    }
}

pub(super) fn warm_cool(words: &[&str]) -> bool {
    has(words, WARM_COOL, WARM_COOL_PARTS)
}

pub(super) fn words_of(toks: &[Tok]) -> Vec<&str> {
    toks.iter()
        .filter_map(|t| match &t.kind {
            TokKind::Word(w) => Some(w.as_str()),
            _ => None,
        })
        .collect()
}

pub(super) fn numbers_of(toks: &[Tok]) -> Vec<&Tok> {
    toks.iter().filter(|t| t.is_number()).collect()
}

/// A number with its unit at `i`, as a token kind and the end.
pub(super) fn quantity(c: &[char], i: usize) -> (TokKind, usize) {
    if let Some(found) = hours_minutes(c, i).or_else(|| minutes_seconds(c, i)) {
        return found;
    }
    let end = number(c, i).unwrap_or(i + 1);
    let value = parse(c, i, end);
    let thousands = thousands_point(c, i, end);
    let units: [(Spellings, Option<f64>, bool); 8] = [
        (HOURS, Some(3600.0), true),
        (MINUTES, Some(60.0), true),
        (SECONDS, Some(1.0), true),
        (KILOMETRES, Some(1000.0), false),
        (MILES, Some(MILE_METRES), false),
        (YARDS, Some(YARD_METRES), false),
        (METRES, Some(1.0), false),
        (BARE_M, None, false),
    ];
    for (table, scale, is_time) in units {
        let start = skip_ws(c, end);
        let Some(unit_end) = spelling(c, start, table) else {
            continue;
        };
        let value = if thousands && !is_time && scale.is_none_or(|s| s <= 1.0) {
            value * 1000.0
        } else {
            value
        };
        return match scale {
            Some(scale) if is_time => (TokKind::Quantity(Some(value * scale), None), unit_end),
            Some(scale) => (TokKind::Quantity(None, Some(value * scale)), unit_end),
            None => (TokKind::M(value), unit_end),
        };
    }
    (TokKind::Number(value), end)
}

/// `1.000`: a point and exactly three digits after one to three digits that do not start
/// with a zero, which in front of a metre or yard unit is a thousands sign.
pub(super) fn thousands_point(c: &[char], i: usize, end: usize) -> bool {
    let Some(whole) = digits(c, i) else {
        return false;
    };
    (1..=3).contains(&(whole - i)) && c[i] != '0' && c.get(whole) == Some(&'.') && end - whole == 4
}

/// A letter follows that is not the "x" of a repeat sign.
pub(super) fn letter_follows(c: &[char], i: usize) -> bool {
    if !is_lower_at(c, i) {
        return false;
    }
    if c[i] == 'x' {
        let j = skip_ws(c, i + 1);
        return !(is_digit_at(c, j) || c.get(j) == Some(&'('));
    }
    true
}

/// `1h30`, `1 hr 30 min`.
pub(super) fn hours_minutes(c: &[char], i: usize) -> Option<(TokKind, usize)> {
    let hours_end = digits(c, i)?;
    let unit_start = skip_ws(c, hours_end);
    let mut unit_ends = Vec::new();
    for (base, optional) in [("hour", "s"), ("hr", "s"), ("h", "")] {
        if let Some(end) = lit(c, unit_start, base) {
            if lit(c, end, optional).is_some() && !optional.is_empty() {
                unit_ends.push(end + 1);
            }
            unit_ends.push(end);
        }
    }
    for unit_end in unit_ends {
        let from = skip_ws(c, unit_end);
        let Some(run) = digits(c, from) else {
            continue;
        };
        for length in [2, 1] {
            if run - from < length {
                continue;
            }
            let at = from + length;
            let ok = |p: usize| !(is_lower_at(c, p) || is_digit_at(c, p));
            let spaces = skip_ws(c, at) - at;
            let mut end = None;
            'group: for k in (0..=spaces).rev() {
                let p = at + k;
                let mut tails = Vec::new();
                if let Some(e) = lit(c, p, "min") {
                    if c.get(e) == Some(&'s') {
                        tails.push(e + 1);
                    }
                    tails.push(e);
                }
                if let Some(e) = lit(c, p, "m") {
                    tails.push(e);
                }
                if let Some(e) = lit(c, p, "'") {
                    tails.push(e);
                }
                for tail in tails {
                    if ok(tail) {
                        end = Some(tail);
                        break 'group;
                    }
                }
            }
            let end = end.or_else(|| ok(at).then_some(at));
            if let Some(end) = end {
                let h = parse(c, i, hours_end);
                let m = parse(c, from, at);
                return Some((TokKind::Quantity(Some(h * 3600.0 + m * 60.0), None), end));
            }
        }
    }
    None
}

/// `5'30`, `2min30s`.
pub(super) fn minutes_seconds(c: &[char], i: usize) -> Option<(TokKind, usize)> {
    let minutes_end = digits(c, i)?;
    let marker = skip_ws(c, minutes_end);
    let after_marker = lit(c, marker, "'").or_else(|| lit(c, marker, "min"))?;
    let from = skip_ws(c, after_marker);
    let run = digits(c, from)?;
    for length in [2, 1] {
        if run - from < length {
            continue;
        }
        let at = from + length;
        let ok = |p: usize| !(is_lower_at(c, p) || is_digit_at(c, p) || c.get(p) == Some(&'\''));
        let spaces = skip_ws(c, at) - at;
        for k in (0..=spaces).rev() {
            let p = at + k;
            for tail in [lit(c, p, "\""), lit(c, p, "sec"), lit(c, p, "s")]
                .into_iter()
                .flatten()
                .chain(std::iter::once(p))
            {
                if ok(tail) {
                    let m = parse(c, i, minutes_end);
                    let s = parse(c, from, at);
                    return Some((TokKind::Quantity(Some(m * 60.0 + s), None), tail));
                }
            }
        }
    }
    None
}

pub(super) fn is_letter(ch: char) -> bool {
    ch.is_alphanumeric() && !ch.is_ascii_digit()
}

pub(super) fn tokenise(text: &Text) -> Res<Vec<Tok>> {
    let c = &text.chars;
    let mut toks: Vec<Tok> = Vec::new();
    let mut i = 0;
    let push = |toks: &mut Vec<Tok>, kind: TokKind, start: usize, end: usize| {
        let (s, e) = text.span(start, end);
        toks.push(Tok {
            kind,
            start: s,
            end: e,
        });
    };
    while i < c.len() {
        let ch = c[i];
        if ch.is_whitespace() {
            i += 1;
        } else if ch.is_ascii_digit() {
            if let Some(end) = digits(c, i)
                && c.get(end) == Some(&':')
                && is_digit_at(c, end + 1)
            {
                return unread();
            }
            let (kind, end) = quantity(c, i);
            push(&mut toks, kind, i, end);
            i = end;
        } else if ch == 'x'
            && toks.last().is_some_and(Tok::is_number)
            && (is_digit_at(c, skip_ws(c, i + 1)) || c.get(skip_ws(c, i + 1)) == Some(&'('))
        {
            push(&mut toks, TokKind::Times, i, i + 1);
            i += 1;
        } else if ch == '(' || ch == ')' {
            let kind = if ch == '(' {
                TokKind::Open
            } else {
                TokKind::Close
            };
            push(&mut toks, kind, i, i + 1);
            i += 1;
        } else if matches!(ch, ',' | ';' | '+' | '/') {
            push(&mut toks, TokKind::Sep(ch), i, i + 1);
            i += 1;
        } else if is_letter(ch) {
            let mut end = i;
            loop {
                while c.get(end).is_some_and(|&l| is_letter(l)) {
                    end += 1;
                }
                if c.get(end) == Some(&'-') && c.get(end + 1).is_some_and(|&l| is_letter(l)) {
                    end += 1;
                } else {
                    break;
                }
            }
            let mut word: String = c[i..end].iter().collect();
            if matches!(toks.last(), Some(t) if t.kind == TokKind::Times) {
                return unread();
            }
            let counted = toks.len() > 1
                && matches!(toks[toks.len() - 1].kind, TokKind::Number(_))
                && toks[toks.len() - 2].kind == TokKind::Times;
            if THEN.contains(&word.as_str()) {
                push(&mut toks, TokKind::Sep(','), i, end);
            } else if !(counted && COUNT_WORDS.contains(&word.as_str())) {
                if counted {
                    for counter in COUNT_WORDS {
                        if !counter.is_ascii()
                            && let Some(rest) = word.strip_prefix(counter)
                        {
                            word = rest.to_string();
                        }
                    }
                }
                if !word.is_empty() {
                    push(&mut toks, TokKind::Word(word), i, end);
                }
            }
            i = end;
        } else {
            i += 1;
        }
    }
    Ok(toks)
}
