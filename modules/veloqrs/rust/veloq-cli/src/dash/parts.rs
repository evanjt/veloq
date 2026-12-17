//! The pieces the tabs are drawn from.

use std::cell::Cell as Held;

use ratatui::Frame;
use ratatui::buffer::Buffer;
use ratatui::layout::{Constraint, Flex, Layout, Rect};
use ratatui::style::{Color, Modifier, Style, Stylize};
use ratatui::symbols::Marker;
use ratatui::text::{Line, Span};
use ratatui::widgets::{
    Axis, Block, Borders, Cell, Chart, Dataset, GraphType, Paragraph, Row, Scrollbar,
    ScrollbarOrientation, ScrollbarState, Table, TableState,
};

use super::figures::NONE;
use super::palette::{Hue, Palette};

/// A titled rule above what it names, and the area left under it.
pub fn titled(paint: Palette, frame: &mut Frame, area: Rect, title: impl Into<String>) -> Rect {
    let title = Span::from(format!(" {} ", title.into())).bold();
    let block = Block::new()
        .borders(Borders::TOP)
        .border_style(Style::new().dim())
        .title(title.style(paint.fg(Hue::Accent)));
    let inner = block.inner(area);
    frame.render_widget(block, area);
    inner
}

/// One quiet line, for what is not there yet.
pub fn note(frame: &mut Frame, area: Rect, text: impl Into<String>) {
    frame.render_widget(Paragraph::new(text.into()).dim(), area);
}

/// A column of a table by its title. Words and figures take the width of the
/// widest they hold, and figures are set against their right edge.
#[derive(Clone, Copy)]
pub struct Column {
    title: &'static str,
    fill: Fill,
    /// The order a click on the title asks for.
    sort: Option<&'static str>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Fill {
    /// Takes what the others leave, down to a least width, and is cut there.
    Text(u16),
    Word,
    Figure,
}

impl Column {
    const fn of(title: &'static str, fill: Fill) -> Self {
        Self {
            title,
            fill,
            sort: None,
        }
    }

    #[must_use]
    pub const fn text(title: &'static str, least: u16) -> Self {
        Self::of(title, Fill::Text(least))
    }

    #[must_use]
    pub const fn word(title: &'static str) -> Self {
        Self::of(title, Fill::Word)
    }

    #[must_use]
    pub const fn figure(title: &'static str) -> Self {
        Self::of(title, Fill::Figure)
    }

    #[must_use]
    pub const fn sorted(mut self, order: &'static str) -> Self {
        self.sort = Some(order);
        self
    }
}

/// The widths of the columns that fit `room`. A figure cut short would read as
/// another figure, so a column that does not fit whole is left out instead.
fn fitted(columns: &[Column], rows: &[Vec<Line>], room: u16) -> Vec<Constraint> {
    let mut used = 0;
    columns
        .iter()
        .enumerate()
        .map(|(at, column)| {
            let widest = rows
                .iter()
                .filter_map(|row| row.get(at).map(Line::width))
                .chain([Line::from(column.title).width()])
                .max()
                .unwrap_or(0);
            match column.fill {
                Fill::Text(least) => Constraint::Min(least),
                _ => Constraint::Length(u16::try_from(widest).unwrap_or(u16::MAX)),
            }
        })
        .enumerate()
        .take_while(|(at, width)| {
            let (Constraint::Min(width) | Constraint::Length(width)) = *width else {
                return false;
            };
            // A column of no width still has its space on either side.
            let gap = u16::from(*at > 0);
            used = gap.saturating_add(width).saturating_add(used);
            used <= room
        })
        .map(|(_, width)| width)
        .collect()
}

/// Where a table drew what can be clicked: each row in sight and each title
/// that orders.
#[derive(Default)]
pub struct Shown {
    pub rows: Vec<(Rect, usize)>,
    pub titles: Vec<(Rect, &'static str)>,
}

/// A table. With a `place` it keeps how far it is scrolled there, fills the
/// chosen row, keeps it in sight and draws a scroll bar when it runs on.
pub fn table<C: Into<Line<'static>>>(
    paint: Palette,
    frame: &mut Frame,
    area: Rect,
    columns: &[Column],
    rows: impl IntoIterator<Item = Vec<C>>,
    place: Option<(&Held<usize>, Option<usize>)>,
) -> Shown {
    let rows: Vec<Vec<Line<'static>>> = rows
        .into_iter()
        .map(|row| row.into_iter().map(Into::into).collect())
        .collect();
    let header = u16::from(columns.iter().any(|column| !column.title.is_empty()));
    let height = usize::from(area.height.saturating_sub(header));
    let len = rows.len();
    let runs_on = place.is_some() && len > height && area.width > 2;
    let area_width = area.width - u16::from(runs_on);
    let within = Rect {
        width: area_width,
        ..area
    };
    let widths = fitted(columns, &rows, within.width);
    let held = widths.len();
    let cell = |column: &Column, line: Line<'static>| {
        Cell::from(if column.fill == Fill::Figure {
            line.right_aligned()
        } else {
            line
        })
    };
    let body = rows.into_iter().map(|row| {
        let cells = columns.iter().zip(row).take(held);
        Row::new(
            cells
                .map(|(column, line)| cell(column, line))
                .collect::<Vec<_>>(),
        )
    });
    let mut table = Table::new(body, widths.clone())
        .column_spacing(1)
        .row_highlight_style(paint.chosen());
    if header > 0 {
        let titles = columns.iter().take(held).map(|column| {
            let title = Line::from(column.title);
            let title = match column.sort {
                Some(_) => title.style(paint.fg(Hue::Accent)).underlined(),
                None => title.dim(),
            };
            cell(column, title)
        });
        table = table.header(Row::new(titles.collect::<Vec<_>>()));
    }
    let offset = place.map_or(0, |(top, _)| top.get().min(len.saturating_sub(height)));
    let mut state = TableState::new()
        .with_selected(place.and_then(|(_, chosen)| chosen))
        .with_offset(offset);
    frame.render_stateful_widget(table, within, &mut state);
    let mut shown = Shown::default();
    let Some((top, _)) = place else {
        return shown;
    };
    top.set(state.offset());
    let line = |y: u16| Rect {
        y,
        height: 1,
        ..within
    };
    shown.rows = (state.offset()..len)
        .take(height)
        .zip(area.y + header..)
        .map(|(row, y)| (line(y), row))
        .collect();
    if header > 0 && area.height > 0 {
        let cells = Layout::horizontal(widths)
            .flex(Flex::Start)
            .spacing(1)
            .split(line(area.y));
        shown.titles = cells
            .iter()
            .zip(columns)
            .filter_map(|(at, column)| Some((*at, column.sort?)))
            .collect();
    }
    if runs_on {
        let mut bar = ScrollbarState::new(len.saturating_sub(height)).position(state.offset());
        frame.render_stateful_widget(
            Scrollbar::new(ScrollbarOrientation::VerticalRight)
                .begin_symbol(None)
                .end_symbol(None),
            Rect {
                y: area.y + header,
                height: area.height - header,
                ..area
            },
            &mut bar,
        );
    }
    shown
}

/// The mean of each of `width` equal stretches of `values`, for drawing more
/// samples than there are columns.
#[must_use]
pub fn thinned(values: &[Option<f64>], width: usize) -> Vec<Option<f64>> {
    if values.len() <= width || width == 0 {
        return values.to_vec();
    }
    (0..width)
        .map(|at| {
            let stretch = &values[at * values.len() / width..(at + 1) * values.len() / width];
            let held: Vec<f64> = stretch.iter().copied().flatten().collect();
            (!held.is_empty()).then(|| held.iter().sum::<f64>() / held.len() as f64)
        })
        .collect()
}

/// The least and greatest of the values there are.
#[must_use]
pub fn bounds(values: impl IntoIterator<Item = f64>) -> Option<(f64, f64)> {
    values.into_iter().fold(None, |held, value| {
        let (low, high) = held.unwrap_or((value, value));
        Some((low.min(value), high.max(value)))
    })
}

/// A run of values as one line of blocks, a gap left blank. The lowest value is
/// the lowest block, so the line shows the shape and not the size.
#[must_use]
pub fn spark(values: &[Option<f64>], width: usize) -> String {
    const BLOCKS: [char; 8] = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
    let drawn = thinned(values, width);
    let Some((low, high)) = bounds(drawn.iter().copied().flatten()) else {
        return String::new();
    };
    drawn
        .iter()
        .map(|value| {
            value.map_or(' ', |value| {
                let share = if high > low {
                    (value - low) / (high - low)
                } else {
                    0.5
                };
                BLOCKS[((share * 7.0).round() as usize).min(7)]
            })
        })
        .collect()
}

/// A bar `share` of `width` long, and at least a sliver when there is anything.
#[must_use]
pub fn bar(share: f64, width: usize) -> String {
    let cells = (share.clamp(0.0, 1.0) * width as f64).round() as usize;
    if cells == 0 && share > 0.0 {
        "▏".to_owned()
    } else {
        "█".repeat(cells)
    }
}

/// An unbroken stretch of the line at a place, in its colour.
type Stretch = (usize, Hue, Vec<(f64, f64)>);

/// One line of a chart.
pub struct Drawn {
    pub name: String,
    /// What the legend says after the name.
    pub latest: String,
    pub hue: Hue,
    pub points: Vec<(f64, Option<f64>)>,
}

/// What tells lines apart where there is no colour.
const MARKS: [(Marker, &str); 3] = [
    (Marker::Braille, "━"),
    (Marker::Dot, "•"),
    (Marker::Block, "█"),
];

fn mark(paint: Palette, at: usize) -> (Marker, &'static str) {
    MARKS[if paint.plain() { at % MARKS.len() } else { 0 }]
}

/// Thin lines that share their axes, none of which is drawn: curves and
/// compared activities. `at` names a place along the bottom axis and `up` writes
/// a value of the side one, both only for the pointer. A gap in a line is left
/// open. A pointer over the plot has the values there named.
pub fn chart(
    paint: Palette,
    frame: &mut Frame,
    area: Rect,
    lines: &[Drawn],
    at: impl Fn(f64) -> String,
    up: impl Fn(f64) -> String,
    pointer: Option<(u16, u16)>,
) {
    let held = |pick: fn(&(f64, f64)) -> f64| {
        bounds(lines.iter().flat_map(|line| {
            line.points
                .iter()
                .filter_map(|(x, y)| y.map(|y| (*x, y)))
                .map(move |point| pick(&point))
        }))
    };
    let (Some(wide), Some((low, high))) = (held(|point| point.0), held(|point| point.1)) else {
        note(frame, area, "Nothing to draw for this period.");
        return;
    };
    let room = ((high - low) * 0.05).max(0.5);
    let (low, high) = (low - room, high + room);
    let runs: Vec<Stretch> = lines
        .iter()
        .enumerate()
        .flat_map(|(at, line)| {
            line.points
                .split(|(_, y)| y.is_none())
                .filter(|run| !run.is_empty())
                .map(move |run| {
                    let points = run.iter().filter_map(|(x, y)| y.map(|y| (*x, y))).collect();
                    (at, line.hue, points)
                })
        })
        .collect();
    let sets = runs
        .iter()
        .map(|(at, hue, points)| {
            Dataset::default()
                .marker(mark(paint, *at).0)
                .graph_type(if points.len() > 1 {
                    GraphType::Line
                } else {
                    GraphType::Scatter
                })
                .style(paint.fg(*hue))
                .data(points)
        })
        .collect();
    let chart = Chart::new(sets)
        .x_axis(Axis::default().bounds([wide.0, wide.1.max(wide.0 + f64::EPSILON)]))
        .y_axis(Axis::default().bounds([low, high]));
    frame.render_widget(chart, area);

    let Some((x, y)) = pointer else {
        return;
    };
    if !area.contains((x, y).into()) || area.width < 2 {
        return;
    }
    let place = wide.0 + f64::from(x - area.x) / f64::from(area.width - 1) * (wide.1 - wide.0);
    let nearest = |line: &Drawn| {
        line.points
            .iter()
            .filter_map(|(x, y)| y.map(|y| (*x, y)))
            .min_by(|a, b| (a.0 - place).abs().total_cmp(&(b.0 - place).abs()))
    };
    let Some(first) = lines.iter().find_map(nearest) else {
        return;
    };
    let mut said = vec![Span::from(format!("{}: ", at(first.0))).bold()];
    for line in lines {
        if let Some((_, value)) = nearest(line) {
            let name = if line.name.is_empty() {
                String::new()
            } else {
                format!("{} ", line.name)
            };
            said.push(Span::styled(
                format!("{name}{}  ", up(value)),
                paint.fg(line.hue),
            ));
        }
    }
    let buffer = frame.buffer_mut();
    rule(buffer, area, x);
    frame.render_widget(Paragraph::new(Line::from(said)), Rect { height: 1, ..area });
}

/// The pointer's column, through the cells a plot left empty.
fn rule(buffer: &mut Buffer, area: Rect, x: u16) {
    for y in area.y..area.bottom() {
        let cell = &mut buffer[(x, y)];
        if cell.symbol() == " " && !cell.modifier.contains(Modifier::REVERSED) {
            cell.set_symbol("│");
        }
    }
}

/// The line above a plot: its name quiet, the value bright and the period at the
/// right. A part that does not fit is left out, the period first.
fn header(frame: &mut Frame, area: Rect, name: &str, value: Vec<Span>, period: &str) {
    if area.is_empty() {
        return;
    }
    let mut spans = vec![Span::from(format!("{name} ")).dim()];
    spans.extend(value);
    let left = Line::from(spans);
    let line = Rect { height: 1, ..area };
    let fits = left.width() + Line::from(period).width() < usize::from(area.width);
    frame.render_widget(left, line);
    if fits {
        frame.render_widget(Line::from(period.to_owned()).dim().right_aligned(), line);
    }
}

/// Draw a plot's header over `area` and give what is left under it.
pub fn headed(frame: &mut Frame, area: Rect, name: &str, value: Vec<Span>, period: &str) -> Rect {
    header(frame, area, name, value, period);
    under_header(area)
}

/// What is below the header of a plot.
fn under_header(area: Rect) -> Rect {
    Rect {
        y: area.y.saturating_add(1).min(area.bottom()),
        height: area.height.saturating_sub(1),
        ..area
    }
}

const EIGHTHS: [&str; 9] = [" ", "▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

/// The share of its hue an area keeps at a cell `up` eighths from its base, in a
/// column `height` eighths tall: whole at the edge and fading down.
fn fade(up: usize, height: usize) -> f64 {
    if up + 8 >= height {
        1.0
    } else {
        0.10 + 0.50 * (up as f64 / height as f64).powf(1.4)
    }
}

/// The value at `place`, counted in samples. It is read between its neighbours,
/// and is none where the nearest sample is missing.
fn sample(values: &[Option<f64>], place: f64) -> Option<f64> {
    let at = place.floor() as usize;
    let near = values.get(place.round() as usize).copied().flatten()?;
    Some(match (values.get(at), values.get(at + 1)) {
        (Some(Some(a)), Some(Some(b))) => a + (b - a) * (place - at as f64),
        _ => near,
    })
}

/// The place in a run of `len` samples that column `x` of `width` stands at.
fn place(x: u16, width: u16, len: usize) -> f64 {
    let last = len.saturating_sub(1) as f64;
    if width <= 1 {
        last
    } else {
        f64::from(x) / f64::from(width - 1) * last
    }
}

/// A measure that runs on, drawn as a filled area under its header.
pub struct Measure<'a> {
    pub name: String,
    /// The newest value, as the header says it.
    pub latest: String,
    /// What the header says at the right.
    pub period: String,
    pub hue: Hue,
    /// A sample for each step of the period, none where there is a gap.
    pub values: Vec<Option<f64>>,
    /// The area fills from the zero line, up and down, rather than from below
    /// the least value.
    pub signed: bool,
    pub said: &'a dyn Fn(f64) -> String,
}

/// One area above the other over the same steps. A pointer over any of them
/// names the value of each at that step, and `step` names the step.
pub fn areas(
    paint: Palette,
    frame: &mut Frame,
    area: Rect,
    measures: &[Measure],
    step: impl Fn(usize) -> String,
    pointer: Option<(u16, u16)>,
) {
    if measures.is_empty() || area.is_empty() {
        return;
    }
    let count = measures.len();
    let gap = u16::from(usize::from(area.height) >= count * 4);
    let parts = Layout::vertical(vec![Constraint::Fill(1); count])
        .spacing(gap)
        .split(area);
    let pointed = pointer.filter(|at| area.contains((*at).into()));
    for (measure, part) in measures.iter().zip(parts.iter()) {
        let plot = under_header(*part);
        let at = pointed.map(|(x, _)| {
            let len = measure.values.len();
            (x, place(x - area.x, area.width, len).round() as usize)
        });
        let (value, period) = match at {
            Some((_, at)) => {
                let value = measure.values.get(at).copied().flatten();
                (
                    value.map_or_else(|| NONE.to_owned(), measure.said),
                    step(at),
                )
            }
            None => (measure.latest.clone(), measure.period.clone()),
        };
        let value = vec![Span::from(value).bold()];
        header(frame, *part, &measure.name, value, &period);
        fill(paint, frame.buffer_mut(), plot, measure);
        if let Some((x, _)) = at {
            rule(frame.buffer_mut(), plot, x);
        }
    }
}

fn fill(paint: Palette, buffer: &mut Buffer, area: Rect, measure: &Measure) {
    let values = thinned(&measure.values, usize::from(area.width));
    let Some((mut low, mut high)) = bounds(values.iter().copied().flatten()) else {
        return;
    };
    let rows = usize::from(area.height);
    if rows == 0 {
        return;
    }
    // One row cannot hang an area both ways, so there it fills from the least.
    let signed = measure.signed && (rows > 1 || low >= 0.0 || high <= 0.0);
    // The cells under the base line, and the eighths one unit of value takes.
    let (below, unit) = if signed {
        low = low.min(0.0) * 1.12;
        high = high.max(0.0) * 1.12;
        if high - low <= 0.0 {
            high = 1.0;
        }
        let above = (rows as f64 * high / (high - low)).round() as usize;
        let above = above.clamp(
            usize::from(high > 0.0),
            rows - usize::from(low < 0.0 && rows > 1),
        );
        let below = rows - above;
        let per = |cells: usize, span: f64| {
            if span > 0.0 {
                cells as f64 / span
            } else {
                f64::INFINITY
            }
        };
        let unit = per(above, high).min(per(below, -low));
        (below, unit * 8.0)
    } else {
        let room = match (high - low) * 0.12 {
            room if room > 0.0 => room,
            _ => (high.abs() * 0.12).max(1.0),
        };
        (low, high) = (low - room, high + room);
        (0, rows as f64 * 8.0 / (high - low))
    };
    let base = if signed { 0.0 } else { low };
    for x in 0..area.width {
        let Some(value) = sample(&values, place(x, area.width, values.len())) else {
            continue;
        };
        let value = value - base;
        if value == 0.0 {
            continue;
        }
        let height = ((value.abs() * unit).round() as usize).max(1);
        let cells = if value > 0.0 { rows - below } else { below };
        for cell in 0..cells {
            let filled = height.saturating_sub(cell * 8).min(8);
            if filled == 0 {
                break;
            }
            let colour = paint.shade(measure.hue, fade(cell * 8, height));
            let from_bottom = if value > 0.0 {
                below + cell
            } else {
                below - 1 - cell
            };
            let at = &mut buffer[(x + area.x, area.bottom() - 1 - from_bottom as u16)];
            at.set_fg(colour);
            if value > 0.0 || filled == 8 {
                at.set_symbol(EIGHTHS[filled]);
            } else {
                // No block hangs from the top of a cell, so the empty part is
                // drawn as a lower block with the colours turned about.
                at.set_symbol(EIGHTHS[8 - filled]);
                at.modifier.insert(Modifier::REVERSED);
            }
        }
    }
}

/// A total for one period.
pub struct Total {
    pub period: String,
    pub value: Option<f64>,
}

/// The widest a bar and its space are drawn.
const SLOT: usize = 10;

/// Totals as separate bars, oldest first, the newest bright and the value under
/// each where it fits. Those that do not fit the width are the oldest. A pointer
/// over a bar names its period and total.
#[allow(clippy::too_many_arguments)]
pub fn bars(
    paint: Palette,
    frame: &mut Frame,
    area: Rect,
    name: &str,
    hue: Hue,
    totals: &[Total],
    span: &str,
    said: impl Fn(f64) -> String,
    under: impl Fn(f64) -> String,
    pointer: Option<(u16, u16)>,
) {
    if area.is_empty() || totals.is_empty() {
        return;
    }
    let shown = &totals[totals.len().saturating_sub(usize::from(area.width))..];
    let slot = (usize::from(area.width) / shown.len()).min(SLOT) as u16;
    let wide = slot.saturating_sub(1).max(1);
    let newest = shown.iter().rposition(|total| total.value.is_some());
    let pointed = pointer
        .filter(|at| area.contains((*at).into()))
        .map(|(x, _)| usize::from((x - area.x) / slot))
        .filter(|at| *at < shown.len());
    let (value, period) = match pointed.or(newest) {
        Some(at) => (
            shown[at].value.map_or_else(|| NONE.to_owned(), &said),
            if pointed.is_some() {
                shown[at].period.as_str()
            } else {
                span
            },
        ),
        None => (NONE.to_owned(), span),
    };
    header(frame, area, name, vec![Span::from(value).bold()], period);

    let below = under_header(area);
    let numbered = below.height > 1;
    let rows = usize::from(below.height - u16::from(numbered));
    let most = shown
        .iter()
        .filter_map(|total| total.value)
        .fold(0.0, f64::max);
    let buffer = frame.buffer_mut();
    for (at, total) in shown.iter().enumerate() {
        let Some(value) = total.value else {
            continue;
        };
        let left = below.x + at as u16 * slot;
        let bright = newest == Some(at);
        let colour = paint.shade(hue, if bright { 1.0 } else { 0.55 });
        let height = if value > 0.0 {
            ((value / most * (rows * 8) as f64).round() as usize).max(1)
        } else {
            0
        };
        for cell in 0..rows {
            let filled = height.saturating_sub(cell * 8).min(8);
            if filled == 0 {
                break;
            }
            let y = below.y + (rows - 1 - cell) as u16;
            for x in left..left + wide {
                buffer[(x, y)].set_symbol(EIGHTHS[filled]).set_fg(colour);
            }
        }
        let text = under(value);
        if numbered && Line::from(text.as_str()).width() < usize::from(slot) {
            let style = if bright {
                Style::new().fg(paint.of(hue)).bold()
            } else {
                Style::new().dim()
            };
            buffer.set_string(left, below.bottom() - 1, text, style);
        }
    }
}

/// Where an attempt lies against the range the engine holds the others in.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Off {
    No,
    Slow,
    Fast,
}

/// One timed attempt.
pub struct Attempt {
    /// Unix seconds.
    pub at: f64,
    pub secs: f64,
    /// The engine's record.
    pub best: bool,
    pub off: Off,
}

/// A point of the engine's trend of attempt times and its spread.
#[derive(Clone, Copy)]
pub struct Spread {
    pub at: f64,
    pub value: f64,
    pub lower: f64,
    pub upper: f64,
}

/// Attempts over time, a faster one higher: a dot for each and a star for the
/// best, over the trend and its spread where there is one. An attempt past the
/// engine's range sits at the edge with a flag. A pointer names the nearest
/// attempt's time and day.
#[allow(clippy::too_many_arguments)]
pub fn attempts(
    paint: Palette,
    frame: &mut Frame,
    area: Rect,
    name: &str,
    dots: &[Attempt],
    trend: &[Spread],
    said: impl Fn(f64) -> String,
    day: impl Fn(f64) -> String,
    pointer: Option<(u16, u16)>,
) {
    let Some((first, last)) = bounds(dots.iter().map(|dot| dot.at)) else {
        return;
    };
    let plot = under_header(area);
    let column = |at: f64| {
        let share = if last > first {
            (at - first) / (last - first)
        } else {
            0.5
        };
        (share * f64::from(plot.width.saturating_sub(1))).round() as u16
    };
    let pointed = pointer
        .filter(|at| area.contains((*at).into()))
        .and_then(|(x, _)| {
            dots.iter()
                .min_by_key(|dot| (plot.x + column(dot.at)).abs_diff(x))
                .map(|dot| (x, dot))
        });
    let newest = dots.iter().max_by(|a, b| a.at.total_cmp(&b.at));
    let (value, period) = match pointed {
        Some((_, dot)) => (said(dot.secs), day(dot.at)),
        None => (
            newest.map_or_else(String::new, |dot| said(dot.secs)),
            format!("{} – {}", day(first), day(last)),
        ),
    };
    header(frame, area, name, vec![Span::from(value).bold()], &period);
    if plot.is_empty() {
        return;
    }

    let inside = dots
        .iter()
        .filter(|dot| dot.off == Off::No)
        .map(|dot| dot.secs);
    let spread = trend.iter().flat_map(|point| [point.lower, point.upper]);
    let Some((low, high)) =
        bounds(inside.chain(spread)).or_else(|| bounds(dots.iter().map(|dot| dot.secs)))
    else {
        return;
    };
    let room = ((high - low) * 0.05).max(1.0);
    let (low, high) = (low - room, high + room);
    // How far down a time sits, as a share of the plot.
    let down = |secs: f64| ((secs - low) / (high - low)).clamp(0.0, 1.0);

    band(paint, frame.buffer_mut(), plot, (first, last), trend, down);
    let buffer = frame.buffer_mut();
    // The star last, so no other dot covers it.
    for dot in dots
        .iter()
        .filter(|dot| !dot.best)
        .chain(dots.iter().filter(|dot| dot.best))
    {
        let (row, flag) = match dot.off {
            Off::No => (
                (down(dot.secs) * f64::from(plot.height - 1)).round() as u16,
                "●",
            ),
            Off::Fast => (0, "▲"),
            Off::Slow => (plot.height - 1, "▼"),
        };
        let cell = &mut buffer[(plot.x + column(dot.at), plot.y + row)];
        if paint.fades() && matches!(cell.symbol(), "▀" | "▄" | "█") {
            let behind = cell.fg;
            cell.set_bg(behind);
        }
        if dot.best {
            cell.set_symbol("★").set_fg(Color::Reset);
            cell.modifier.insert(Modifier::BOLD);
        } else {
            cell.set_symbol(flag).set_fg(paint.of(Hue::Speed));
        }
    }
    if let Some((x, _)) = pointed {
        rule(buffer, plot, x);
    }
}

/// The trend and its spread, two rows to a cell with 24-bit colour, and else
/// shaded cells and a line.
fn band(
    paint: Palette,
    buffer: &mut Buffer,
    plot: Rect,
    (first, last): (f64, f64),
    trend: &[Spread],
    down: impl Fn(f64) -> f64,
) {
    let halves = f64::from(plot.height) * 2.0;
    for x in 0..plot.width {
        let at = first + (last - first) * f64::from(x) / f64::from(plot.width.max(2) - 1);
        let Some(here) = between(trend, at) else {
            continue;
        };
        let line = down(here.value) * (halves - 1.0) + 0.5;
        let fast = down(here.lower) * (halves - 1.0);
        let slow = down(here.upper) * (halves - 1.0) + 1.0;
        // Whether a half row is on the trend, or else within its spread.
        let half = |row: u16| {
            let middle = f64::from(row) + 0.5;
            if (middle - line).abs() <= 0.5 {
                Some(true)
            } else {
                (middle >= fast && middle <= slow).then_some(false)
            }
        };
        for y in 0..plot.height {
            let (top, bottom) = (half(y * 2), half(y * 2 + 1));
            let cell = &mut buffer[(plot.x + x, plot.y + y)];
            if paint.fades() {
                let shade = |on: bool| paint.shade(Hue::Speed, if on { 0.62 } else { 0.24 });
                match (top.map(shade), bottom.map(shade)) {
                    (Some(a), Some(b)) if a == b => {
                        cell.set_symbol("█").set_fg(a);
                    }
                    (Some(a), Some(b)) => {
                        cell.set_symbol("▀").set_fg(a).set_bg(b);
                    }
                    (Some(a), None) => {
                        cell.set_symbol("▀").set_fg(a);
                    }
                    (None, Some(b)) => {
                        cell.set_symbol("▄").set_fg(b);
                    }
                    (None, None) => {}
                }
            } else if top == Some(true) || bottom == Some(true) {
                cell.set_symbol("━").set_fg(paint.of(Hue::Speed));
            } else if top.is_some() || bottom.is_some() {
                cell.set_symbol("░").set_fg(paint.of(Hue::Speed));
            }
        }
    }
}

/// The trend at `at`, none outside the time it spans.
fn between(trend: &[Spread], at: f64) -> Option<Spread> {
    let next = trend.iter().position(|point| point.at >= at)?;
    let after = &trend[next];
    if next == 0 {
        return (after.at <= at).then_some(*after);
    }
    let before = &trend[next - 1];
    let share = (at - before.at) / (after.at - before.at).max(f64::EPSILON);
    let mix = |a: f64, b: f64| a + (b - a) * share;
    Some(Spread {
        at,
        value: mix(before.value, after.value),
        lower: mix(before.lower, after.lower),
        upper: mix(before.upper, after.upper),
    })
}

/// The names of a chart's lines, each in its colour.
#[must_use]
pub fn legend(paint: Palette, lines: &[Drawn]) -> Line<'static> {
    Line::from(
        lines
            .iter()
            .enumerate()
            .flat_map(|(at, line)| {
                let name = format!("{} {}", line.name, line.latest);
                [
                    Span::styled(format!("{} ", mark(paint, at).1), paint.fg(line.hue)),
                    Span::from(format!("{}  ", name.trim_end())),
                ]
            })
            .collect::<Vec<_>>(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_column_that_does_not_fit_whole_is_left_out() {
        let columns = [
            Column::text("Muscle", 6),
            Column::figure("Volume"),
            Column::figure("Reps"),
        ];
        let rows = [["calves", "15,400 kg", "96"].map(Line::from).to_vec()];
        let full = [
            Constraint::Min(6),
            Constraint::Length(9),
            Constraint::Length(4),
        ];
        assert_eq!(fitted(&columns, &rows, 21), full);
        assert_eq!(fitted(&columns, &rows, 20), full[..2]);
        assert_eq!(fitted(&columns, &rows, 15), full[..1]);
        assert_eq!(
            fitted(&columns, &[], 18),
            [
                Constraint::Min(6),
                Constraint::Length(6),
                Constraint::Length(4),
            ]
        );
    }

    #[test]
    fn a_spark_spans_its_own_range_and_leaves_gaps_blank() {
        assert_eq!(spark(&[Some(1.0), None, Some(8.0)], 10), "▁ █");
        assert_eq!(spark(&[Some(5.0), Some(5.0)], 10).chars().count(), 2);
        assert_eq!(spark(&[None, None], 10), "");
        assert_eq!(spark(&[], 10), "");
    }

    #[test]
    fn more_samples_than_columns_are_averaged_into_them() {
        let values: Vec<Option<f64>> = (0..10).map(|at| Some(f64::from(at))).collect();
        assert_eq!(thinned(&values, 2), [Some(2.0), Some(7.0)]);
        assert_eq!(
            thinned(&[Some(1.0), None, None, None], 2),
            [Some(1.0), None]
        );
    }

    #[test]
    fn a_bar_shows_a_sliver_of_a_small_share_and_nothing_of_none() {
        assert_eq!(bar(0.5, 4), "██");
        assert_eq!(bar(0.01, 4), "▏");
        assert_eq!(bar(0.0, 4), "");
        assert_eq!(bar(f64::NAN, 4), "");
    }
}
