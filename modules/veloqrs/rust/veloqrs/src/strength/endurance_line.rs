//! Reads one typed line of a run, bike or swim workout into steps, or leaves it as text.
//!
//! A step is a kind (work or rest), a time or a distance, and the words of the part of the line it
//! came from. Every number has to be placed: a number the reader cannot place keeps the whole line
//! as text. A target (a pace, a zone, a percentage, watts, a heart rate) is recognised so that its
//! digits are not read as a duration, and stays in the step's words. No word for intensity sets
//! anything, and the result is never stored: the reader runs on the stored text each time.
//!
//! The rules, by example:
//! - "4x8min hard, 2min easy" is four 8 minute work steps, each followed by a 2 minute rest.
//! - A bare number reads by sport and size: "4x400" is metres on a run and a swim, minutes on a
//!   bike only when the size is a plausible interval.
//! - "50m" is minutes or metres by sport and size, and is text when the size is unclear.
//! - A rest word sets a rest only inside or after a repeat. A weak word such as "easy" is a rest
//!   only when it is no longer than the work. The part after the last repeat is its rest unless the
//!   line says "between", the part has no size, or a bracketed set has its own rest.
//! - A send-off, a range, a ladder, a chain of repeats, a part named as inside another part and a
//!   second sport all stay text.
//!
//! The word lists cover the app's locales and are read in every language at once, so a line reads
//! the same after the athlete changes language.

use std::collections::HashSet;
use std::rc::Rc;
use unicode_normalization::UnicodeNormalization;

const MILE_METRES: f64 = 1609.344;
const YARD_METRES: f64 = 0.9144;
/// A line longer than this stays text: a workout line is a sentence, not a document.
const MAX_LINE_CHARS: usize = 400;
/// The most steps one line expands into.
const MAX_STEPS: usize = 600;

/// The sport a line is read for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnduranceSport {
    Run,
    Bike,
    Swim,
}

/// The athlete's distance units. A bare number of swim lengths is read as metres only in metric.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DistanceUnits {
    Metric,
    Imperial,
}

/// Whether a step is work or the rest after it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnduranceStepKind {
    Work,
    Rest,
}

/// One step read from a line. With neither a time nor a distance it waits for the athlete.
#[derive(Debug, Clone, PartialEq)]
pub struct EnduranceStep {
    pub kind: EnduranceStepKind,
    pub secs: Option<f64>,
    pub metres: Option<f64>,
    /// The words of the part of the line this step came from, targets included.
    pub text: String,
}

/// What one typed line is.
#[derive(Debug, Clone, PartialEq)]
pub enum EnduranceLineReading {
    Steps(Vec<EnduranceStep>),
    Text,
}

/// Reads a line for a sport in the athlete's units.
#[must_use]
pub fn read_endurance_line(
    line: &str,
    sport: EnduranceSport,
    units: DistanceUnits,
) -> EnduranceLineReading {
    if line.chars().count() > MAX_LINE_CHARS {
        return EnduranceLineReading::Text;
    }
    let reader = Reader {
        sport,
        metric: units == DistanceUnits::Metric,
        line: line.chars().collect(),
    };
    match reader.read(line) {
        Ok(steps) => EnduranceLineReading::Steps(steps),
        Err(Unread) => EnduranceLineReading::Text,
    }
}

/// The line stays text.
struct Unread;
type Res<T> = Result<T, Unread>;

fn unread<T>() -> Res<T> {
    Err(Unread)
}

/// A time in seconds and a distance in metres, either of which may be absent.
type Size = (Option<f64>, Option<f64>);
const NO_SIZE: Size = (None, None);

const REST_STRONG: &[&str] = &[
    "rest",
    "rec",
    "recovery",
    "recover",
    "recoveries",
    "jog",
    "jogging",
    "walk",
    "walking",
    "float",
    "off",
    "break",
    "ri",
    "pause",
    "pausa",
    "pauze",
    "erholung",
    "traben",
    "récup",
    "recup",
    "récupération",
    "repos",
    "trot",
    "marche",
    "descanso",
    "recuperación",
    "trote",
    "recupero",
    "riposo",
    "corsetta",
    "rust",
    "herstel",
    "dribbel",
    "hvile",
    "hvil",
    "przerwa",
    "odpoczynek",
    "trucht",
    "truchtu",
    "recuperação",
];
const REST_STRONG_PARTS: &[&str] = &[
    "pause",
    "レスト",
    "休憩",
    "休息",
    "リカバリー",
    "ジョグ",
    "つなぎ",
    "回復",
    "恢复",
    "慢跑",
];
const REST_WEAK: &[&str] = &[
    "easy", "locker", "souple", "footing", "suave", "lento", "rustig", "roligt", "rolig", "leve",
    "wolno",
];
/// A stop, as against an easy stretch. As the last part of a line it has no clear place.
const STOP: &[&str] = &[
    "rest",
    "break",
    "pause",
    "pausa",
    "pauze",
    "repos",
    "descanso",
    "riposo",
    "rust",
    "hvile",
    "hvil",
    "przerwa",
    "odpoczynek",
    "ri",
];
const STOP_PARTS: &[&str] = &["レスト", "休憩", "休息"];
const BETWEEN: &[&str] = &[
    "between", "zwischen", "entre", "tra", "fra", "tussen", "mellem", "między",
];
const WARM_COOL: &[&str] = &[
    "warmup",
    "cooldown",
    "einlaufen",
    "einfahren",
    "aufwärmen",
    "auslaufen",
    "ausfahren",
    "échauffement",
    "echauffement",
    "calentamiento",
    "enfriamiento",
    "riscaldamento",
    "defaticamento",
    "inlopen",
    "uitlopen",
    "infietsen",
    "uitfietsen",
    "opvarmning",
    "nedkøling",
    "afjog",
    "rozgrzewka",
    "schłodzenie",
    "aquecimento",
    "desaquecimento",
    "iifahre",
    "usfahre",
];
const WARM_COOL_PARTS: &[&str] = &["アップ", "ダウン", "热身", "放松", "冷身"];
const SPORT_NAMES: &[&[&str]] = &[
    &["bike", "ride", "cycle", "cycling"],
    &["run", "running"],
    &["swim", "swimming"],
];
/// A part named as lying inside another part: the line is not a list of steps.
const INSIDE: &[&str] = &[
    "last",
    "final",
    "first",
    "incl",
    "including",
    "includes",
    "inc",
    "within",
    "middle",
    "letzte",
    "letzten",
    "davon",
    "inkl",
    "darin",
    "dont",
    "derniers",
    "dernières",
    "inclus",
    "últimos",
    "ultimos",
    "incluyendo",
    "ultimi",
    "inclusi",
    "laatste",
    "waarvan",
    "inclusief",
    "sidste",
    "heraf",
    "ostatnie",
    "incluindo",
];
const INSIDE_PARTS: &[&str] = &["ラスト", "うち", "最後", "最后", "其中", "包括"];
const THEN: &[&str] = &[
    "then", "dann", "puis", "luego", "poi", "daarna", "potem", "depois", "derefter",
];
const COUNT_WORDS: &[&str] = &["本", "組", "组", "次", "回", "reps", "times"];

/// Unit spellings, in the order they are tried: a base, then characters each optional in turn.
type Spellings = &'static [(&'static str, &'static str)];
const HOURS: Spellings = &[
    ("hour", "s"),
    ("hr", "s"),
    ("h", ""),
    ("std", "."),
    ("stunde", "n"),
    ("uur", ""),
    ("godz", "."),
    ("heure", "s"),
    ("hora", "s"),
    ("時間", ""),
    ("小时", ""),
];
const MINUTES: Spellings = &[
    ("minute", "s"),
    ("minuten", ""),
    ("minutter", ""),
    ("minuti", ""),
    ("minuto", "s"),
    ("minuty", ""),
    ("minut", ""),
    ("min", "s."),
    ("'", ""),
    ("分钟", ""),
    ("分間", ""),
    ("分", ""),
];
const SECONDS: Spellings = &[
    ("second", "s"),
    ("sekunden", ""),
    ("sekunder", ""),
    ("sekund", ""),
    ("seconde", "s"),
    ("secondi", ""),
    ("segundo", "s"),
    ("sec", "s."),
    ("sek", "."),
    ("seg", "."),
    ("s", ""),
    ("\"", ""),
    ("秒", ""),
];
const KILOMETRES: Spellings = &[
    ("kilometre", "s"),
    ("kilometer", "s"),
    ("kilómetro", "s"),
    ("kilometro", "s"),
    ("quilómetro", "s"),
    ("quilômetro", "s"),
    ("quilometro", "s"),
    ("chilometro", ""),
    ("chilometri", ""),
    ("km", "s"),
    ("k", ""),
    ("公里", ""),
    ("キロ", ""),
];
const MILES: Spellings = &[
    ("mile", "s"),
    ("milla", "s"),
    ("milha", "s"),
    ("miglio", ""),
    ("miglia", ""),
    ("mi", ""),
];
const YARDS: Spellings = &[("yard", "s"), ("yd", "s")];
const METRES: Spellings = &[
    ("metre", "s"),
    ("meter", "s"),
    ("metro", "s"),
    ("metri", ""),
    ("metrów", ""),
    ("米", ""),
];
const BARE_M: Spellings = &[("m", "")];

#[derive(Clone, Copy, PartialEq)]
enum Strength {
    Strong,
    Weak,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Work,
    Rest,
}

#[derive(Clone, PartialEq)]
enum TokKind {
    /// A number with a unit: seconds, metres.
    Quantity(Option<f64>, Option<f64>),
    /// A number with a bare "m".
    M(f64),
    /// A number with no unit.
    Number(f64),
    Times,
    Open,
    Close,
    Sep(char),
    Word(String),
}

#[derive(Clone)]
struct Tok {
    kind: TokKind,
    /// The span of the token in the line as typed.
    start: usize,
    end: usize,
}

impl Tok {
    fn is_number(&self) -> bool {
        matches!(
            self.kind,
            TokKind::Quantity(..) | TokKind::M(_) | TokKind::Number(_)
        )
    }
}

/// A node of the read line: a step or a repeat of steps.
#[derive(Clone)]
enum Node {
    Step(Kind, Size, Rc<str>),
    Repeat(Box<Repeat>),
}

#[derive(Clone)]
struct Repeat {
    count: usize,
    body: Option<Vec<Node>>,
    work: Size,
    bare: bool,
    rest: Option<Size>,
    between: bool,
    text: Rc<str>,
    rest_text: Option<Rc<str>>,
}

type Flat = (Kind, Size, Rc<str>);

/// Text being rewritten, each character remembering where it was in the line as typed.
struct Text {
    chars: Vec<char>,
    origin: Vec<usize>,
}

impl Text {
    fn replace(&mut self, spans: &[(usize, usize)], with: &str) {
        if spans.is_empty() {
            return;
        }
        let mut chars = Vec::with_capacity(self.chars.len());
        let mut origin = Vec::with_capacity(self.chars.len());
        let mut at = 0;
        for &(start, end) in spans {
            chars.extend_from_slice(&self.chars[at..start]);
            origin.extend_from_slice(&self.origin[at..start]);
            for ch in with.chars() {
                chars.push(ch);
                origin.push(self.origin[start]);
            }
            at = end;
        }
        chars.extend_from_slice(&self.chars[at..]);
        origin.extend_from_slice(&self.origin[at..]);
        self.chars = chars;
        self.origin = origin;
    }

    fn sub(&mut self, matcher: Matcher, with: &str) {
        let spans = find_all(&self.chars, matcher);
        self.replace(&spans, with);
    }

    fn span(&self, start: usize, end: usize) -> (usize, usize) {
        (self.origin[start], self.origin[end - 1] + 1)
    }
}

type Matcher = fn(&[char], usize) -> Option<usize>;

fn find_all(c: &[char], matcher: Matcher) -> Vec<(usize, usize)> {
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

fn is_word_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

fn boundary(c: &[char], i: usize) -> bool {
    let before = i > 0 && is_word_char(c[i - 1]);
    let after = c.get(i).is_some_and(|&ch| is_word_char(ch));
    before != after
}

fn skip_ws(c: &[char], mut i: usize) -> usize {
    while c.get(i).is_some_and(|ch| ch.is_whitespace()) {
        i += 1;
    }
    i
}

fn digits(c: &[char], i: usize) -> Option<usize> {
    let mut j = i;
    while c.get(j).is_some_and(char::is_ascii_digit) {
        j += 1;
    }
    (j > i).then_some(j)
}

fn lit(c: &[char], i: usize, s: &str) -> Option<usize> {
    let mut j = i;
    for ch in s.chars() {
        if c.get(j) != Some(&ch) {
            return None;
        }
        j += 1;
    }
    Some(j)
}

fn is_digit_at(c: &[char], i: usize) -> bool {
    c.get(i).is_some_and(char::is_ascii_digit)
}

fn is_lower_at(c: &[char], i: usize) -> bool {
    c.get(i).is_some_and(char::is_ascii_lowercase)
}

/// `\d+(\.\d+)?`
fn number(c: &[char], i: usize) -> Option<usize> {
    let end = digits(c, i)?;
    if c.get(end) == Some(&'.')
        && let Some(frac) = digits(c, end + 1)
    {
        return Some(frac);
    }
    Some(end)
}

/// `\d+:\d\d`
fn clock(c: &[char], i: usize) -> Option<usize> {
    let end = digits(c, i)?;
    if c.get(end) == Some(&':') && is_digit_at(c, end + 1) && is_digit_at(c, end + 2) {
        Some(end + 3)
    } else {
        None
    }
}

/// A clock, or a range of two.
fn clock_range(c: &[char], i: usize) -> Option<usize> {
    let first = clock(c, i)?;
    let j = skip_ws(c, first);
    if c.get(j) == Some(&'-')
        && let Some(second) = clock(c, skip_ws(c, j + 1))
    {
        return Some(second);
    }
    Some(first)
}

fn parse(c: &[char], start: usize, end: usize) -> f64 {
    c[start..end]
        .iter()
        .collect::<String>()
        .parse()
        .unwrap_or(f64::INFINITY)
}

/// The longest spelling from `table` at `i`, as its end. A word that ends in a letter
/// with another letter straight after it is a longer word, not this unit.
fn spelling(c: &[char], i: usize, table: Spellings) -> Option<usize> {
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

fn phrase(c: &[char], i: usize, alternatives: &[&str]) -> Option<usize> {
    if !boundary(c, i) {
        return None;
    }
    alternatives.iter().find_map(|alt| {
        let end = lit(c, i, alt)?;
        boundary(c, end).then_some(end)
    })
}

fn warm_up(c: &[char], i: usize) -> Option<usize> {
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

fn cool_down(c: &[char], i: usize) -> Option<usize> {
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

fn calm(c: &[char], i: usize) -> Option<usize> {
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

fn with_slash(c: &[char], i: usize) -> Option<usize> {
    if boundary(c, i) {
        lit(c, i, "w/")
    } else {
        None
    }
}

/// `r2'` and `r: 90s` as a rest.
fn rest_prefix(c: &[char], i: usize) -> Option<usize> {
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

fn two_apostrophes(c: &[char], i: usize) -> Option<usize> {
    lit(c, i, "''")
}

/// `digit by digit` as a repeat sign, matched from the first digit to just before the second.
fn by_sign(c: &[char], i: usize) -> Option<usize> {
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
fn decimal_comma(c: &[char], i: usize) -> Option<usize> {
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
fn clock_pace(c: &[char], i: usize) -> Option<usize> {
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
fn at_clock(c: &[char], i: usize) -> Option<usize> {
    if c.get(i) != Some(&'@') {
        return None;
    }
    clock_range(c, skip_ws(c, i + 1))
}

/// `75%`, `85-90% ftp`.
fn percent(c: &[char], i: usize) -> Option<usize> {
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
fn rated_unit(c: &[char], i: usize) -> Option<usize> {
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

fn rate_word(c: &[char], i: usize) -> Option<usize> {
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
fn zone(c: &[char], i: usize) -> Option<usize> {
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

fn zone_rest(c: &[char], from: usize) -> Option<usize> {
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

fn vo2(c: &[char], i: usize) -> Option<usize> {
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

fn distance_unit(c: &[char], i: usize) -> Option<usize> {
    let mut j = i;
    while is_lower_at(c, j) {
        j += 1;
    }
    let run: String = c[i..j].iter().collect();
    ["km", "k", "mile", "miles", "mi"]
        .contains(&run.as_str())
        .then_some(j)
}

fn pace_word(c: &[char], i: usize) -> Option<usize> {
    let after_race = lit(c, i, "race").map(|end| skip_ws(c, end));
    [after_race, Some(i)].into_iter().flatten().find_map(|at| {
        ["pace", "effort", "ritmo", "allure"]
            .iter()
            .find_map(|word| lit(c, at, word))
    })
}

/// `@ 5km pace`, `at 10k effort`, `im 70.3km tempo`.
fn race_distance_at(c: &[char], i: usize) -> Option<usize> {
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
fn race_distance_pace(c: &[char], i: usize) -> Option<usize> {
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
fn on_number(c: &[char], i: usize) -> Option<usize> {
    if !boundary(c, i) {
        return None;
    }
    let end = lit(c, i, "on")?;
    let j = skip_ws(c, end);
    (j > end && is_digit_at(c, j)).then_some(j)
}

/// `@1:30` not followed by a pace unit.
fn send_off_clock(c: &[char], i: usize) -> Option<usize> {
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

fn empty_brackets(c: &[char], i: usize) -> Option<usize> {
    if c.get(i) != Some(&'(') {
        return None;
    }
    let j = skip_ws(c, i + 1);
    (c.get(j) == Some(&')')).then_some(j + 1)
}

fn lonely_dash(c: &[char], i: usize) -> Option<usize> {
    let alone = c.get(i) == Some(&'-')
        && i > 0
        && c[i - 1].is_whitespace()
        && c.get(i + 1).is_some_and(|ch| ch.is_whitespace());
    alone.then_some(i + 1)
}

fn range_dash(c: &[char], i: usize) -> bool {
    match c[i] {
        '-' => is_digit_at(c, skip_ws(c, i + 1)) || (i > 0 && range_digit_before(c, i)),
        _ => false,
    }
}

fn range_digit_before(c: &[char], i: usize) -> bool {
    let mut j = i;
    while j > 0 && c[j - 1].is_whitespace() {
        j -= 1;
    }
    j > 0 && c[j - 1].is_ascii_digit()
}

fn ascii_words(c: &[char]) -> HashSet<String> {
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

fn has(words: &[&str], exact: &[&str], parts: &[&str]) -> bool {
    words
        .iter()
        .any(|w| exact.contains(w) || parts.iter().any(|p| w.contains(p)))
}

fn rest_strength(words: &[&str]) -> Option<Strength> {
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

fn warm_cool(words: &[&str]) -> bool {
    has(words, WARM_COOL, WARM_COOL_PARTS)
}

fn words_of(toks: &[Tok]) -> Vec<&str> {
    toks.iter()
        .filter_map(|t| match &t.kind {
            TokKind::Word(w) => Some(w.as_str()),
            _ => None,
        })
        .collect()
}

fn numbers_of(toks: &[Tok]) -> Vec<&Tok> {
    toks.iter().filter(|t| t.is_number()).collect()
}

/// A number with its unit at `i`, as a token kind and the end.
fn quantity(c: &[char], i: usize) -> (TokKind, usize) {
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
fn thousands_point(c: &[char], i: usize, end: usize) -> bool {
    let Some(whole) = digits(c, i) else {
        return false;
    };
    (1..=3).contains(&(whole - i)) && c[i] != '0' && c.get(whole) == Some(&'.') && end - whole == 4
}

/// A letter follows that is not the "x" of a repeat sign.
fn letter_follows(c: &[char], i: usize) -> bool {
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
fn hours_minutes(c: &[char], i: usize) -> Option<(TokKind, usize)> {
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
fn minutes_seconds(c: &[char], i: usize) -> Option<(TokKind, usize)> {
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

fn is_letter(ch: char) -> bool {
    ch.is_alphanumeric() && !ch.is_ascii_digit()
}

fn tokenise(text: &Text) -> Res<Vec<Tok>> {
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

struct Reader {
    sport: EnduranceSport,
    metric: bool,
    line: Vec<char>,
}

impl Reader {
    /// What "50m" means: minutes or metres, by sport and size.
    fn metres_or_minutes(&self, value: f64, count: f64) -> Res<Size> {
        match self.sport {
            EnduranceSport::Run => {
                if value <= 20.0 {
                    return Ok((Some(value * 60.0), None));
                }
                if value >= 100.0 && value % 50.0 == 0.0 {
                    return Ok((None, Some(value)));
                }
            }
            EnduranceSport::Bike => {
                if value <= 180.0 && value * count <= 180.0 {
                    return Ok((Some(value * 60.0), None));
                }
            }
            EnduranceSport::Swim => {
                if value % 25.0 == 0.0 {
                    return Ok((None, Some(value)));
                }
            }
        }
        unread()
    }

    /// A repeat's number with no unit.
    fn bare_rep(&self, value: f64, count: f64) -> Res<Size> {
        match self.sport {
            EnduranceSport::Run => {
                if (100.0..=5000.0).contains(&value) && value % 50.0 == 0.0 {
                    return Ok((None, Some(value)));
                }
            }
            EnduranceSport::Bike => {
                if ((2.0..=8.0).contains(&value) && value * count <= 90.0)
                    || ((9.0..=30.0).contains(&value) && count <= 5.0)
                {
                    return Ok((Some(value * 60.0), None));
                }
            }
            EnduranceSport::Swim => {
                if self.metric && value >= 25.0 && value % 25.0 == 0.0 {
                    return Ok((None, Some(value)));
                }
            }
        }
        unread()
    }

    fn measure(&self, tok: &Tok, count: Option<f64>, standalone: bool) -> Res<Size> {
        match tok.kind {
            TokKind::Quantity(secs, metres) => Ok((secs, metres)),
            TokKind::M(value) => {
                self.metres_or_minutes(value, count.filter(|&n| n != 0.0).unwrap_or(1.0))
            }
            TokKind::Number(value) => {
                if let Some(count) = count {
                    return self.bare_rep(value, count);
                }
                if standalone
                    && self.sport == EnduranceSport::Swim
                    && self.metric
                    && value >= 25.0
                    && value % 25.0 == 0.0
                {
                    return Ok((None, Some(value)));
                }
                unread()
            }
            _ => unread(),
        }
    }

    /// The rest's size. A bare rest takes the work's unit, and never exceeds the work.
    fn rest_measure(&self, tok: &Tok, work: Size, bare_work: bool) -> Res<Size> {
        let TokKind::Number(value) = tok.kind else {
            return self.measure(tok, None, false);
        };
        let (secs, metres) = work;
        if let Some(secs) = secs {
            let whole_minutes = secs % 60.0 == 0.0;
            let scale = if whole_minutes { 60.0 } else { 1.0 };
            if value * scale <= secs && (whole_minutes || !bare_work) {
                return Ok((Some(value * scale), None));
            }
        } else if let Some(metres) = metres
            && value <= metres
            && ((self.sport == EnduranceSport::Run && value >= 100.0 && value % 50.0 == 0.0)
                || (self.sport == EnduranceSport::Swim
                    && self.metric
                    && value >= 25.0
                    && value % 25.0 == 0.0))
        {
            return Ok((None, Some(value)));
        }
        unread()
    }

    fn plausible_rest(rest: Size, work: Size) -> bool {
        if let (Some(r), Some(w)) = (rest.0, work.0) {
            return r <= w;
        }
        if let (Some(r), Some(w)) = (rest.1, work.1) {
            return r <= w;
        }
        rest.0.is_some_and(|r| r <= 300.0)
    }

    fn text_of(&self, lo: usize, hi: usize) -> Rc<str> {
        let hi = hi.min(self.line.len());
        let lo = lo.min(hi);
        let text: String = self.line[lo..hi].iter().collect();
        Rc::from(text.trim())
    }

    /// Items split at separators, read in order, as a list of steps and repeats.
    fn sequence(&self, toks: &[Tok], grouped: bool, lo: usize, hi: usize) -> Res<Vec<Node>> {
        let mut items: Vec<&[Tok]> = Vec::new();
        let mut seps: Vec<&Tok> = Vec::new();
        let mut depth = 0_i32;
        let mut begin = 0;
        for (k, t) in toks.iter().enumerate() {
            match t.kind {
                TokKind::Open => depth += 1,
                TokKind::Close => {
                    depth -= 1;
                    if depth < 0 {
                        return unread();
                    }
                }
                _ => {}
            }
            if matches!(t.kind, TokKind::Sep(_)) && depth == 0 {
                items.push(&toks[begin..k]);
                seps.push(t);
                begin = k + 1;
            }
        }
        if depth != 0 {
            return unread();
        }
        items.push(&toks[begin..]);
        let mut out: Vec<Node> = Vec::new();
        let mut open: Option<usize> = None;
        for (index, item) in items.iter().enumerate() {
            let sep = if index > 0 {
                match seps[index - 1].kind {
                    TokKind::Sep(ch) => Some(ch),
                    _ => None,
                }
            } else {
                None
            };
            let item_lo = if index > 0 { seps[index - 1].end } else { lo };
            let item_hi = if index < seps.len() {
                seps[index].start
            } else {
                hi
            };
            let text = self.text_of(item_lo, item_hi);
            let numbers = numbers_of(item);
            let words = words_of(item);
            if item.iter().any(|t| t.kind == TokKind::Times) {
                let repeat = self.repeat(item, &text)?;
                let closed = repeat.rest.is_some();
                out.push(Node::Repeat(Box::new(repeat)));
                open = if closed { None } else { Some(out.len() - 1) };
                continue;
            }
            if sep == Some('/')
                && grouped
                && open.is_none()
                && matches!(out.last(), Some(Node::Step(Kind::Work, ..)))
                && numbers.len() == 1
                && !matches!(numbers[0].kind, TokKind::Number(_))
            {
                let size = self.measure(numbers[0], None, false)?;
                out.push(Node::Step(Kind::Rest, size, text));
                continue;
            }
            if sep == Some('/')
                && !grouped
                && open.is_none()
                && matches!(out.last(), Some(Node::Step(Kind::Work, ..)))
                && numbers.len() == 1
                && !matches!(numbers[0].kind, TokKind::Number(_))
                && rest_strength(&words).is_none()
            {
                // Two parts of one session with a slash between them: the next part.
                let size = self.measure(numbers[0], None, true)?;
                out.push(Node::Step(Kind::Work, size, text));
                continue;
            }
            if sep == Some('/')
                && (open.is_none()
                    || numbers.len() != 1
                    || matches!(numbers[0].kind, TokKind::Number(_))
                    || matches!(open.and_then(|k| repeat_at(&out, k)), Some(r) if r.bare))
            {
                return unread();
            }
            if let Some(slot) = open.take() {
                if numbers.is_empty() {
                    if rest_strength(&words).is_some() {
                        continue;
                    }
                } else if numbers.len() == 1 && !warm_cool(&words) {
                    let strength = if sep == Some('/') {
                        Some(Strength::Strong)
                    } else {
                        rest_strength(&words)
                    };
                    let ends_on_rest = matches!(
                        repeat_at(&out, slot)
                            .and_then(|r| r.body.as_ref())
                            .and_then(|b| b.last()),
                        Some(Node::Step(Kind::Rest, ..))
                    );
                    if ends_on_rest && !has(&words, BETWEEN, &[]) {
                        // The set already ends on its rest, so this is the next step.
                        if strength != Some(Strength::Weak) {
                            return unread();
                        }
                        let size = self.measure(numbers[0], None, true)?;
                        out.push(Node::Step(Kind::Work, size, text));
                        continue;
                    }
                    if strength.is_none() {
                        return unread();
                    }
                    let Some(repeat) = repeat_at(&out, slot) else {
                        return unread();
                    };
                    let rest = if repeat.body.is_none() {
                        self.rest_measure(numbers[0], repeat.work, repeat.bare)?
                    } else {
                        self.measure(numbers[0], None, false)?
                    };
                    if strength == Some(Strength::Weak) && !Self::plausible_rest(rest, repeat.work)
                    {
                        return unread();
                    }
                    if let Some(Node::Repeat(repeat)) = out.get_mut(slot) {
                        repeat.rest = Some(rest);
                        repeat.rest_text = Some(text.clone());
                        repeat.between = has(&words, BETWEEN, &[]);
                        close_inner(repeat);
                    }
                    continue;
                }
            }
            if numbers.is_empty() {
                if warm_cool(&words) {
                    out.push(Node::Step(Kind::Work, NO_SIZE, text));
                }
                continue;
            }
            if numbers.len() > 1 {
                return unread();
            }
            // Inside brackets a part with a rest word is the rest; elsewhere an easy part is the session.
            let kind = if grouped && rest_strength(&words).is_some() {
                Kind::Rest
            } else {
                Kind::Work
            };
            if !grouped && index == items.len() - 1 && index > 0 && has(&words, STOP, STOP_PARTS) {
                return unread();
            }
            let size = self.measure(numbers[0], None, true)?;
            out.push(Node::Step(kind, size, text));
        }
        Ok(out)
    }

    fn repeat(&self, item: &[Tok], text: &Rc<str>) -> Res<Repeat> {
        let x = item
            .iter()
            .position(|t| t.kind == TokKind::Times)
            .unwrap_or(0);
        if item[x + 1..].iter().any(|t| t.kind == TokKind::Times)
            && item.get(x + 1).is_none_or(|t| t.kind != TokKind::Open)
        {
            return unread();
        }
        let (before, after) = (&item[..x], &item[x + 1..]);
        let (Some(left), Some(first)) = (before.last(), after.first()) else {
            return unread();
        };
        if before[..before.len() - 1].iter().any(Tok::is_number) {
            return unread();
        }
        let mut body = None;
        let (count, tail, work, bare);
        match (&left.kind, &first.kind) {
            (TokKind::Number(n), TokKind::Open) => {
                count = *n;
                let mut depth = 0_i32;
                let mut end = 0;
                for (k, t) in after.iter().enumerate() {
                    end = k;
                    match t.kind {
                        TokKind::Open => depth += 1,
                        TokKind::Close => depth -= 1,
                        _ => {}
                    }
                    if depth == 0 {
                        break;
                    }
                }
                if end < 1 {
                    return unread();
                }
                let inner = &after[1..end];
                let lo = first.end;
                let hi = after[end].start;
                let read = self.sequence(inner, true, lo, hi)?;
                if !read
                    .iter()
                    .any(|node| matches!(node, Node::Repeat(_) | Node::Step(Kind::Work, ..)))
                {
                    return unread();
                }
                body = Some(read);
                tail = &after[end + 1..];
                work = NO_SIZE;
                bare = false;
            }
            (TokKind::Number(n), _) if first.is_number() => {
                count = *n;
                tail = &after[1..];
                work = self.measure(first, Some(count), false)?;
                bare = matches!(first.kind, TokKind::Number(_));
            }
            (TokKind::Quantity(..) | TokKind::M(_), TokKind::Number(n)) => {
                count = *n;
                tail = &after[1..];
                work = self.measure(left, Some(count), false)?;
                bare = false;
            }
            _ => return unread(),
        }
        let Some(times) = (2..=50_u8).find(|&k| (f64::from(k) - count).abs() < f64::EPSILON) else {
            return unread();
        };
        let mut node = Repeat {
            count: usize::from(times),
            body,
            work,
            bare,
            rest: None,
            between: false,
            text: text.clone(),
            rest_text: None,
        };
        let numbers = numbers_of(tail);
        let words = words_of(tail);
        if tail.iter().any(|t| t.kind == TokKind::Times) || numbers.len() > 1 {
            return unread();
        }
        if let Some(rest_tok) = numbers.first() {
            let bracketed = tail.iter().any(|t| t.kind == TokKind::Open);
            if !(bracketed || rest_strength(&words).is_some()) {
                return unread();
            }
            node.rest = Some(if node.body.is_none() {
                self.rest_measure(rest_tok, work, bare)?
            } else {
                self.measure(rest_tok, None, false)?
            });
            node.rest_text = Some(text.clone());
            node.between = has(&words, BETWEEN, &[]);
        }
        close_inner(&mut node);
        Ok(node)
    }

    fn read(&self, line: &str) -> Res<Vec<EnduranceStep>> {
        let mut text = normalise(line);
        text.sub(warm_up, " warmup ");
        text.sub(cool_down, " cooldown ");
        text.sub(calm, " cooldown ");
        text.sub(with_slash, " with ");
        text.sub(rest_prefix, " rest ");
        let words = ascii_words(&text.chars);
        if SPORT_NAMES
            .iter()
            .filter(|names| names.iter().any(|n| words.contains(*n)))
            .count()
            > 1
        {
            return unread();
        }
        let joined: String = text.chars.iter().collect();
        if INSIDE.iter().any(|w| words.contains(*w))
            || INSIDE_PARTS.iter().any(|p| joined.contains(p))
        {
            return unread();
        }
        if self.sport == EnduranceSport::Swim && !find_all(&text.chars, send_off_clock).is_empty() {
            return unread();
        }
        let spans = find_all(&text.chars, by_sign);
        let spans: Vec<(usize, usize)> = spans.iter().map(|&(s, e)| (s + 1, e)).collect();
        text.replace(&spans, " x ");
        if self.sport == EnduranceSport::Swim && (words.contains("on") || words.contains("off")) {
            return unread();
        }
        if !find_all(&text.chars, on_number).is_empty() {
            return unread();
        }
        let commas = find_all(&text.chars, decimal_comma);
        let commas: Vec<(usize, usize)> = commas.iter().map(|&(s, _)| (s + 1, s + 2)).collect();
        text.replace(&commas, ".");
        let c = &text.chars;
        if (0..c.len())
            .any(|i| is_digit_at(c, i) && c.get(i + 1) == Some(&',') && is_digit_at(c, i + 2))
        {
            return unread();
        }
        for target in [
            clock_pace as Matcher,
            at_clock,
            percent,
            rated_unit,
            zone,
            vo2,
            race_distance_at,
            race_distance_pace,
        ] {
            text.sub(target, " ");
        }
        text.sub(empty_brackets, " ");
        text.sub(lonely_dash, ",");
        let c = &text.chars;
        if (0..c.len()).any(|i| range_dash(c, i)) {
            return unread();
        }
        let toks = tokenise(&text)?;
        let nodes = self.sequence(&toks, false, 0, self.line.len())?;
        let mut steps: Vec<Flat> = Vec::new();
        expand(&nodes, &mut steps)?;
        if !steps
            .iter()
            .any(|(_, size, _)| size.0.is_some() || size.1.is_some())
        {
            return unread();
        }
        Ok(steps
            .into_iter()
            .map(|(kind, (secs, metres), text)| EnduranceStep {
                kind: match kind {
                    Kind::Work => EnduranceStepKind::Work,
                    Kind::Rest => EnduranceStepKind::Rest,
                },
                secs,
                metres,
                text: text.to_string(),
            })
            .collect())
    }
}

fn repeat_at(nodes: &[Node], index: usize) -> Option<&Repeat> {
    match nodes.get(index) {
        Some(Node::Repeat(repeat)) => Some(repeat),
        _ => None,
    }
}

/// The set's own rest follows its last inner repeat, so that repeat's rest is between only.
fn close_inner(node: &mut Repeat) {
    if node.rest.is_some()
        && let Some(body) = node.body.as_mut()
        && let Some(Node::Repeat(last)) = body.last_mut()
    {
        last.between = true;
    }
}

fn expand(nodes: &[Node], out: &mut Vec<Flat>) -> Res<()> {
    for node in nodes {
        match node {
            Node::Step(kind, size, text) => out.push((*kind, *size, text.clone())),
            Node::Repeat(repeat) => {
                let mut body: Vec<Flat> = Vec::new();
                match &repeat.body {
                    Some(inner) => expand(inner, &mut body)?,
                    None => body.push((Kind::Work, repeat.work, repeat.text.clone())),
                }
                let rest_text = repeat
                    .rest_text
                    .clone()
                    .unwrap_or_else(|| repeat.text.clone());
                for i in 0..repeat.count {
                    out.extend(body.iter().cloned());
                    let last = i == repeat.count - 1;
                    if repeat.body.is_some() && repeat.rest.is_none() {
                        continue;
                    }
                    if repeat.rest.is_none() || repeat.between {
                        if !last {
                            out.push((
                                Kind::Rest,
                                repeat.rest.unwrap_or(NO_SIZE),
                                rest_text.clone(),
                            ));
                        }
                    } else if let Some(rest) = repeat.rest {
                        out.push((Kind::Rest, rest, rest_text.clone()));
                    }
                    if out.len() > MAX_STEPS {
                        return unread();
                    }
                }
            }
        }
        if out.len() > MAX_STEPS {
            return unread();
        }
    }
    Ok(())
}

fn normalise(line: &str) -> Text {
    let mut chars = Vec::new();
    let mut origin = Vec::new();
    for (index, original) in line.chars().enumerate() {
        for composed in std::iter::once(original).nfkc() {
            for lower in composed.to_lowercase() {
                chars.push(match lower {
                    '×' | '*' => 'x',
                    '’' | '′' => '\'',
                    '″' | '”' | '“' => '"',
                    '、' => ',',
                    '。' => ' ',
                    other => other,
                });
                origin.push(index);
            }
        }
    }
    let mut text = Text { chars, origin };
    text.sub(two_apostrophes, "\"");
    text
}

#[cfg(test)]
#[path = "tests/endurance_line.rs"]
mod tests;
