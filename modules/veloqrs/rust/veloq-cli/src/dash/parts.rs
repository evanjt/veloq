//! The pieces the tabs are drawn from.

use std::cell::Cell as Held;

use ratatui::Frame;
use ratatui::layout::{Constraint, Flex, Layout, Rect};
use ratatui::style::{Style, Stylize};
use ratatui::symbols::Marker;
use ratatui::text::{Line, Span};
use ratatui::widgets::{
    Axis, Block, Borders, Cell, Chart, Dataset, GraphType, Paragraph, Row, Scrollbar,
    ScrollbarOrientation, ScrollbarState, Table, TableState,
};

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

/// Lines over one pair of axes. `at` names a place along the bottom axis and
/// `up` writes a value of the side one. A gap in a line is left open. A pointer
/// over the plot has the values there named.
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
    let across = [at(wide.0), at(wide.1)];
    let sides = [up(low + room), up(high - room)];
    let side = sides
        .iter()
        .map(|label| Line::from(label.as_str()).width())
        .chain([Line::from(across[0].as_str()).width().saturating_sub(1)])
        .max()
        .unwrap_or(0);
    let chart = Chart::new(sets)
        .x_axis(
            Axis::default()
                .bounds([wide.0, wide.1.max(wide.0 + f64::EPSILON)])
                .labels(across)
                .style(Style::new().dim()),
        )
        .y_axis(
            Axis::default()
                .bounds([low, high])
                .labels(sides)
                .style(Style::new().dim()),
        );
    frame.render_widget(chart, area);

    let left = area
        .x
        .saturating_add(u16::try_from(side).unwrap_or(u16::MAX))
        .saturating_add(1);
    let Some((x, y)) = pointer else {
        return;
    };
    if !area.contains((x, y).into()) || left + 1 >= area.right() {
        return;
    }
    let x = x.max(left);
    let share = f64::from(x - left) / f64::from(area.right() - 1 - left);
    let place = wide.0 + share * (wide.1 - wide.0);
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
    for row in area.y..area.bottom().saturating_sub(2) {
        if buffer[(x, row)].symbol() == " " {
            buffer[(x, row)].set_symbol("│");
        }
    }
    frame.render_widget(
        Paragraph::new(Line::from(said)),
        Rect {
            x: left,
            width: area.right() - left,
            height: 1,
            ..area
        },
    );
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
