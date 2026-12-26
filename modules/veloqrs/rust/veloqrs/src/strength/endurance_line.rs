//! Reads one typed line of a run, bike or swim workout into steps, or leaves it as text.
//!
//! A step is a kind (work or rest), a time or a distance, and the words of the part of the line it
//! came from. Every number has to be placed: a number the reader cannot place keeps the whole line
//! as text. A target (a pace, a zone, a percentage, watts, a heart rate) is recognised so that its
//! digits are not read as a duration. A target the reader can place for the sport is the step's
//! target, and every other one stays in the step's words. No word for intensity sets anything, and
//! the result is never stored: the reader runs on the stored text each time.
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

use std::rc::Rc;
use unicode_normalization::UnicodeNormalization;

use crate::persistence::plan_steps::{Cadence, Target};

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

/// Which part of a session a step's words name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndurancePart {
    Main,
    WarmUp,
    CoolDown,
}

/// One step read from a line. With neither a time nor a distance it waits for the athlete.
#[derive(Debug, Clone, PartialEq)]
pub struct EnduranceStep {
    pub kind: EnduranceStepKind,
    pub secs: Option<f64>,
    pub metres: Option<f64>,
    /// The words of the part of the line this step came from, targets included.
    pub text: String,
    /// The one target the step's own words name, `None` when they name none, more than one, or
    /// one the reader cannot place for the sport. A rest that shares its work's words has none.
    pub target: Option<Target>,
    /// The one cadence the step's own words name.
    pub cadence: Option<Cadence>,
    pub part: EndurancePart,
}

/// What one typed line is.
#[derive(Debug, Clone, PartialEq)]
pub enum EnduranceLineReading {
    Steps(Vec<EnduranceStep>),
    Text,
}

/// A line read with its repeats kept, one level deep: a repeat inside a repeat is expanded into
/// the outer one's steps. Expanded, it is the same steps [`read_endurance_line`] answers.
#[derive(Debug, Clone, PartialEq)]
pub enum EnduranceItem {
    Step(EnduranceStep),
    Repeat {
        count: u32,
        steps: Vec<EnduranceStep>,
    },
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

/// Reads a line as [`read_endurance_line`] does, keeping its repeats. `None` when it stays text.
#[must_use]
pub fn read_endurance_items(
    line: &str,
    sport: EnduranceSport,
    units: DistanceUnits,
) -> Option<Vec<EnduranceItem>> {
    if line.chars().count() > MAX_LINE_CHARS {
        return None;
    }
    let reader = Reader {
        sport,
        metric: units == DistanceUnits::Metric,
        line: line.chars().collect(),
    };
    reader.items(line).ok()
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

mod scan;
mod targets;
mod words;
use scan::*;
use words::*;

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

/// A placed step: its kind, size and words, and whether the words are its own. A rest written
/// inside its work's part shares the work's words, and so none of the work's targets.
type Flat = (Kind, Size, Rc<str>, bool);

/// A placed step or a repeat of placed steps, one level deep.
enum Grouped {
    Step(Flat),
    Repeat(usize, Vec<Flat>),
}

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
        let nodes = self.nodes(line)?;
        let mut steps: Vec<Flat> = Vec::new();
        expand(&nodes, &mut steps)?;
        Ok(steps.into_iter().map(|flat| self.step(flat)).collect())
    }

    fn items(&self, line: &str) -> Res<Vec<EnduranceItem>> {
        let nodes = self.nodes(line)?;
        Ok(group(&nodes)?
            .into_iter()
            .map(|grouped| match grouped {
                Grouped::Step(flat) => EnduranceItem::Step(self.step(flat)),
                Grouped::Repeat(count, steps) => EnduranceItem::Repeat {
                    count: u32::try_from(count).unwrap_or(u32::MAX),
                    steps: steps.into_iter().map(|flat| self.step(flat)).collect(),
                },
            })
            .collect())
    }

    fn step(&self, (kind, (secs, metres), text, own): Flat) -> EnduranceStep {
        let (target, cadence) = if own {
            targets::read(&text, self.sport)
        } else {
            (None, None)
        };
        EnduranceStep {
            kind: match kind {
                Kind::Work => EnduranceStepKind::Work,
                Kind::Rest => EnduranceStepKind::Rest,
            },
            secs,
            metres,
            target,
            cadence,
            part: targets::part(&text),
            text: text.to_string(),
        }
    }

    /// The line as nodes, held to the step cap and to one step with a size.
    fn nodes(&self, line: &str) -> Res<Vec<Node>> {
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
            .any(|(_, size, _, _)| size.0.is_some() || size.1.is_some())
        {
            return unread();
        }
        Ok(nodes)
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

/// One pass of a repeat's work, its inner repeats expanded.
fn repeat_body(repeat: &Repeat) -> Res<Vec<Flat>> {
    let mut body: Vec<Flat> = Vec::new();
    match &repeat.body {
        Some(inner) => expand(inner, &mut body)?,
        None => body.push((Kind::Work, repeat.work, repeat.text.clone(), true)),
    }
    Ok(body)
}

/// A repeat's rest, which waits when the line gives it no size.
fn repeat_rest(repeat: &Repeat) -> Flat {
    let own = repeat
        .rest_text
        .as_ref()
        .is_some_and(|rest| **rest != *repeat.text);
    let text = repeat
        .rest_text
        .clone()
        .unwrap_or_else(|| repeat.text.clone());
    (Kind::Rest, repeat.rest.unwrap_or(NO_SIZE), text, own)
}

fn expand(nodes: &[Node], out: &mut Vec<Flat>) -> Res<()> {
    for node in nodes {
        match node {
            Node::Step(kind, size, text) => out.push((*kind, *size, text.clone(), true)),
            Node::Repeat(repeat) => {
                let body = repeat_body(repeat)?;
                let rest = repeat_rest(repeat);
                for i in 0..repeat.count {
                    out.extend(body.iter().cloned());
                    let last = i == repeat.count - 1;
                    if repeat.body.is_some() && repeat.rest.is_none() {
                        continue;
                    }
                    if repeat.rest.is_none() || repeat.between {
                        if !last {
                            out.push(rest.clone());
                        }
                    } else {
                        out.push(rest.clone());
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

/// The nodes with each repeat kept as one repeat of its pass. A rest that falls only between
/// passes makes a repeat of one pass fewer, then the last pass alone, so the steps expand to
/// exactly what [`expand`] gives.
fn group(nodes: &[Node]) -> Res<Vec<Grouped>> {
    let mut out = Vec::new();
    for node in nodes {
        match node {
            Node::Step(kind, size, text) => {
                out.push(Grouped::Step((*kind, *size, text.clone(), true)));
            }
            Node::Repeat(repeat) => {
                let mut body = repeat_body(repeat)?;
                if repeat.body.is_some() && repeat.rest.is_none() {
                    push_repeat(&mut out, repeat.count, body);
                } else if repeat.rest.is_none() || repeat.between {
                    let mut pass = body.clone();
                    pass.push(repeat_rest(repeat));
                    push_repeat(&mut out, repeat.count.saturating_sub(1), pass);
                    out.extend(body.into_iter().map(Grouped::Step));
                } else {
                    body.push(repeat_rest(repeat));
                    push_repeat(&mut out, repeat.count, body);
                }
            }
        }
    }
    Ok(out)
}

fn push_repeat(out: &mut Vec<Grouped>, count: usize, pass: Vec<Flat>) {
    match count {
        0 => {}
        1 => out.extend(pass.into_iter().map(Grouped::Step)),
        _ => out.push(Grouped::Repeat(count, pass)),
    }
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
