//! The terminal dashboard over a scripted phone: what each tab draws, and what
//! it says and does as the link drops, returns and ends.

mod answers;
mod copy;
mod phone;

use std::time::Duration;

use phone::{Desk, Phone, quick};
use ratatui::crossterm::event::{KeyCode, KeyEvent, KeyModifiers, MouseEventKind};
use serde_json::json;
use veloq_cli::dash::link::Pace;
use veloq_cli::dash::palette::{Depth, Hue, Palette};
use veloq_cli::dash::tabs::TABS;
use veloq_link::client::Error;
use veloq_link::request::Farewell;

const BACKGROUND: &str = "in the background on the phone";
const CLOSED: &str = "seems closed";

/// Each tab's key with figures its answers hold, as the terminal shows them.
const DRAWN: [(char, &[&str]); 12] = [
    (
        '1',
        &[
            "Fitness 54",
            "Form -7",
            "5h 20m",
            "142.3 km",
            "+12%",
            "Jun 2024",
        ],
    ),
    (
        '2',
        &[
            "Quarry loop",
            "41.2 km",
            "151 bpm",
            "Lap 1",
            "Mill bank",
            "Heart rate",
        ],
    ),
    ('3', &["262 W", "+6 W", "4:12 /km", "HRV", "Weight", "71.4"]),
    ('4', &["Mill bank", "3:58", "Canal path", "-4 bpm", "+28%"]),
    ('5', &["20m", "280 W", "3.9 W/kg", "18:42", "1,120 m/h"]),
    ('6', &["Mill bank", "14", "840 m", "3:58"]),
    ('7', &["Long tempo", "Quarry loop", "320", "400"]),
    ('8', &["Endurance", "5h 00m", "62%"]),
    ('9', &["305 W", "285 W", "+20 W"]),
    ('0', &["quadriceps", "12.5", "5,400 kg", "Leg day"]),
    ('-', &["Compare", "Space"]),
    ('=', &["2023", "1,204", "Desk laptop", "Garmin"]),
];

#[test]
fn each_tab_draws_the_figures_of_its_answers() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    for (key, figures) in DRAWN {
        desk.press(KeyCode::Char(key));
        for figure in figures {
            desk.until(figure);
        }
    }
}

/// Scenario: a phone with nothing in its library, and one whose answers lack
/// every member a tab reads, on the smallest terminal supported and on one too
/// small to hold the tab bar.
/// Expected behaviour: every tab draws.
#[test]
fn an_empty_library_draws_every_tab() {
    for answers in [answers::empty(), answers::hollow()] {
        for (width, height) in [(80, 24), (12, 4), (1, 1)] {
            let phone = Phone::with(answers.clone());
            let mut desk = Desk::open(&phone, width, height);
            for (key, _) in DRAWN {
                desk.press(KeyCode::Char(key));
                desk.settle();
                desk.press(KeyCode::Down);
                desk.press(KeyCode::Enter);
                desk.settle();
                desk.press(KeyCode::Esc);
            }
        }
    }
}

/// Scenario: the phone answers the calendar with only the days that hold
/// something.
/// Expected behaviour: each is drawn under its own weekday.
#[test]
fn a_day_is_drawn_under_its_weekday() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 80, 24);
    desk.press(KeyCode::Char('7'));
    desk.until("Mon");
    let screen = desk.screen();
    let right_of = |line: &str, text: &str| {
        let line = screen.lines().find(|each| each.contains(line)).unwrap();
        let before = line.split_once(text).unwrap().0;
        before.chars().count() + text.chars().count()
    };
    assert_eq!(
        right_of("Mon", "Tue"),
        right_of("10 Jun ", "88"),
        "{screen}"
    );
    assert_eq!(right_of("Mon", "Thu"), right_of("10 Jun ", "○"), "{screen}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_tab_is_named_in_the_bar_while_it_is_open_on_eighty_columns() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 80, 24);
    for tab in TABS {
        desk.until(tab.title());
        assert!(
            desk.row(0).contains(tab.title()),
            "{} is not in the bar: {}",
            tab.title(),
            desk.row(0)
        );
        desk.press(KeyCode::Tab);
    }
}

/// Scenario: the insights read, the slowest of the summary, has not answered.
/// Expected behaviour: the totals are drawn without it.
#[test]
fn the_summary_draws_its_totals_before_the_insights_read_answers() {
    let phone = Phone::with(answers::library());
    phone.hold_back("insights.data");
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until("142.3 km");
    assert!(!desk.screen().contains("(grey)"), "{}", desk.screen());
    phone.hold_back("");
    desk.until("(grey)");
}

#[test]
fn an_idle_dashboard_keeps_asking_what_moved() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 80, 24);
    desk.until("142.3 km");
    let before = phone.count("sync.changes");
    desk.until_true("five more polls", |_| {
        phone.count("sync.changes") >= before + 5
    });
}

#[test]
fn a_change_the_open_tab_reads_reloads_it_and_another_does_not() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until("142.3 km");
    desk.until("Fitness 54");
    let read = phone.count("fitness.screen");

    phone.moved(&["strength"]);
    let polls = phone.count("sync.changes");
    desk.until_true("the change is seen", |_| {
        phone.count("sync.changes") > polls + 2
    });
    assert_eq!(phone.count("fitness.screen"), read);

    phone.answer("fitness.screen", answers::fitness_screen(98_700.0));
    phone.moved(&["activities"]);
    desk.until("98.7 km");
}

/// Scenario: the phone ends the link as the app leaves the front, does not
/// answer while it is away, and comes back with another figure.
/// Expected behaviour: a line says Veloq is in the background and the tab stays
/// drawn; once the phone is back the line goes and the tab reads again.
#[test]
fn a_phone_in_the_background_is_named_and_its_return_reloads_the_tab() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until("142.3 km");

    phone.leave(Error::Lost(Some(Farewell::Background)), Error::TimedOut);
    desk.until(BACKGROUND);
    let dials = phone.dials();
    desk.until_true("three more dials", |_| phone.dials() >= dials + 3);
    assert!(desk.screen().contains(BACKGROUND), "{}", desk.screen());
    assert!(desk.screen().contains("142.3 km"), "{}", desk.screen());

    phone.answer("fitness.screen", answers::fitness_screen(98_700.0));
    phone.come_back();
    desk.until("98.7 km");
    assert!(!desk.screen().contains(BACKGROUND), "{}", desk.screen());
}

#[test]
fn a_phone_that_stops_answering_seems_closed_and_the_tab_stays() {
    for lost in [Error::TimedOut, Error::Lost(None)] {
        let phone = Phone::with(answers::library());
        let mut desk = Desk::open(&phone, 120, 40);
        desk.until("142.3 km");

        phone.leave(lost, Error::TimedOut);
        desk.until(CLOSED);
        assert!(desk.screen().contains("142.3 km"), "{}", desk.screen());

        phone.come_back();
        desk.until_gone(CLOSED);
    }
}

/// Scenario: the phone answers at the relay and no path between the two opens.
/// Expected behaviour: the line says so, and does not call Veloq closed.
#[test]
fn a_phone_that_answers_with_no_path_to_it_is_not_called_closed() {
    let phone = Phone::with(answers::library());
    phone.leave(Error::NoPath, Error::NoPath);
    let mut desk = Desk::open(&phone, 80, 24);
    desk.until("no path to it opened");
    assert!(!desk.screen().contains(CLOSED), "{}", desk.screen());
    phone.come_back();
    desk.until_gone("no path to it opened");
    desk.until("142.3 km");
}

#[test]
fn a_dashboard_started_with_veloq_closed_waits_and_fills_once_it_opens() {
    let phone = Phone::with(answers::library());
    phone.leave(Error::NeverJoined, Error::NeverJoined);
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until(CLOSED);
    desk.press(KeyCode::Char('3'));
    desk.until("Fitness and fatigue");
    phone.come_back();
    desk.until("262 W");
    assert!(!desk.screen().contains(CLOSED), "{}", desk.screen());
}

/// Scenario: a dial that never ends.
/// Expected behaviour: tabs still open, and closing returns with the dial still
/// under way.
#[test]
fn tabs_open_and_quitting_returns_while_a_dial_hangs() {
    let phone = Phone::with(answers::library());
    phone.hang();
    let mut desk = Desk::open(&phone, 80, 24);
    desk.until_true("the dial starts", |_| phone.dials() == 1);
    desk.press(KeyCode::Char('6'));
    desk.until("Sections and routes");
    desk.press(KeyCode::Char('q'));
    assert!(desk.quitting());
    desk.close();
    assert!(phone.hanging());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn control_c_quits() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 80, 24);
    desk.key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
    assert!(desk.quitting());
}

#[test]
fn a_link_removed_on_the_phone_stops_the_retries_for_good() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until("142.3 km");
    phone.leave(Error::Lost(Some(Farewell::Removed)), Error::TimedOut);
    desk.until("veloq pair");
    let dials = phone.dials();
    desk.press(KeyCode::Char('c'));
    desk.idle(60);
    assert_eq!(phone.dials(), dials);
    assert!(desk.screen().contains("142.3 km"), "{}", desk.screen());
}

#[test]
fn a_connection_ended_on_the_phone_waits_for_the_athlete_to_reconnect() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until("142.3 km");
    phone.leave(Error::Lost(Some(Farewell::Disconnected)), Error::TimedOut);
    desk.until("ended on the phone");
    let dials = phone.dials();
    desk.idle(60);
    assert_eq!(phone.dials(), dials);

    phone.come_back();
    desk.press(KeyCode::Char('c'));
    desk.until_gone("ended on the phone");
    desk.until_true("the phone is dialled", |_| phone.dials() > dials);
}

/// Scenario: one read the phone takes longer over than an ask waits, on a link
/// that still answers.
/// Expected behaviour: the read is named as unanswered, and the connection is
/// kept rather than dialled again.
#[test]
fn a_read_that_times_out_on_a_live_link_keeps_the_connection() {
    let phone = Phone::with(answers::library());
    phone.refuse("fitness.bestEfforts", Error::TimedOut);
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until("142.3 km");
    desk.press(KeyCode::Char('5'));
    desk.until("did not answer in time");
    assert_eq!(phone.dials(), 1);
}

#[test]
fn the_sections_tab_pages_to_the_last_section_and_opens_one_with_its_attempts() {
    let phone = Phone::with(answers::library());
    phone.sections(303);
    let mut desk = Desk::open(&phone, 120, 40);
    desk.press(KeyCode::Char('6'));
    for last in [
        "Section 99 ",
        "Section 199 ",
        "Section 299 ",
        "Section 302 ",
    ] {
        desk.settle();
        desk.press(KeyCode::End);
        desk.until(last);
    }
    desk.press(KeyCode::Enter);
    desk.until("Evening spin");
    desk.until("4:05");
    let opened = phone.params("section.detail").pop().unwrap();
    assert_eq!(opened["id"], "section-302");
}

#[test]
fn a_search_asks_the_phone_for_the_words_typed() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 80, 24);
    desk.press(KeyCode::Char('2'));
    desk.until("Quarry loop");
    desk.press(KeyCode::Char('/'));
    for letter in "q1".chars() {
        desk.press(KeyCode::Char(letter));
    }
    desk.press(KeyCode::Enter);
    desk.until_true("the search is asked", |_| {
        phone
            .params("feed.page")
            .iter()
            .any(|params| params["needle"] == "q1")
    });
}

#[test]
fn two_activities_marked_in_the_feed_are_compared_on_one_grid() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.press(KeyCode::Char('2'));
    desk.until("Quarry loop");
    desk.press(KeyCode::Char(' '));
    desk.press(KeyCode::Down);
    desk.press(KeyCode::Char(' '));
    desk.press(KeyCode::Char('-'));
    desk.until("Speed");
    desk.until("Evening spin");
    let asked = phone.params("compare.series").pop().unwrap();
    assert_eq!(asked["ids"], json!(["i1", "i2"]));
}

#[test]
fn the_athletes_units_are_the_phones() {
    let phone = Phone::with(answers::library());
    phone.answer("settings.profile", json!({ "unitSystem": "imperial" }));
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until("88.4 mi");
}

/// The dashboard writes nothing, whatever is opened.
#[test]
fn only_reads_are_asked() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    for (key, _) in DRAWN {
        desk.press(KeyCode::Char(key));
        desk.settle();
        desk.press(KeyCode::Enter);
        desk.settle();
    }
    for method in phone.methods() {
        let row = veloq_cli::methods::find(&method).unwrap_or_else(|| panic!("no {method}"));
        assert!(!row.write, "{method} writes");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_polls_fit_inside_the_wait_a_lost_phone_is_given() {
    let pace = Pace::default();
    assert!(pace.slice < pace.poll);
    assert!(pace.poll < pace.poll_wait);
    assert!(quick().slice < Duration::from_millis(50));
}

/// The tabs holding a series, each with a colour its plot is drawn in.
const PLOTTED: [(char, &[Hue]); 10] = [
    ('1', &[Hue::Fitness, Hue::Fatigue, Hue::Form]),
    ('2', &[Hue::HeartRate, Hue::Power, Hue::Elevation]),
    ('3', &[Hue::Fitness, Hue::Fatigue, Hue::Form]),
    ('6', &[Hue::Speed]),
    ('7', &[Hue::Fitness]),
    ('8', &[Hue::Zone(0), Hue::Zone(1)]),
    ('9', &[Hue::Power]),
    ('0', &[Hue::Strength]),
    ('-', &[Hue::Series(0), Hue::Series(1)]),
    ('=', &[Hue::Series(0)]),
];

#[test]
fn each_tab_with_a_series_draws_a_plot_in_its_colour() {
    let palette = Palette::default();
    for (width, height) in [(120, 40), (80, 24)] {
        let phone = Phone::with(answers::library());
        let mut desk = Desk::open(&phone, width, height);
        desk.press(KeyCode::Char('2'));
        desk.settle();
        desk.press(KeyCode::Char(' '));
        desk.press(KeyCode::Down);
        desk.press(KeyCode::Char(' '));
        for (key, hues) in PLOTTED {
            desk.press(KeyCode::Char(key));
            desk.settle();
            if key == '6' {
                desk.press(KeyCode::Enter);
                desk.settle();
            }
            for hue in hues {
                assert!(
                    desk.plots(palette.of(*hue)),
                    "no {hue:?} plot on tab {key} at {width}x{height}:\n{}",
                    desk.screen()
                );
            }
        }
    }
}

#[test]
fn a_click_on_a_tab_opens_it_and_on_a_row_opens_that_row() {
    let phone = Phone::with(answers::library());
    phone.sections(30);
    let mut desk = Desk::open(&phone, 120, 40);
    desk.settle();
    let tab = desk.find("6 Sections");
    desk.click(tab);
    desk.settle();
    let row = desk.find("Section 7 ");
    desk.click(row);
    desk.until("Evening spin");
    assert_eq!(
        phone.params("section.detail").pop().unwrap()["id"],
        "section-7"
    );
}

#[test]
fn a_click_on_a_column_title_sorts_by_it() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.press(KeyCode::Char('2'));
    desk.until("Quarry loop");
    let title = desk.find("Distance");
    desk.click(title);
    desk.until("longest first");
    desk.until_true("the order is asked", |_| {
        phone
            .params("feed.page")
            .iter()
            .any(|params| params["sort"]["key"] == "distance")
    });
}

#[test]
fn the_wheel_scrolls_what_is_under_the_pointer() {
    let phone = Phone::with(answers::library());
    phone.sections(30);
    let mut desk = Desk::open(&phone, 120, 40);
    desk.press(KeyCode::Char('2'));
    desk.settle();
    desk.mouse(MouseEventKind::ScrollDown, (100, 20));
    desk.press(KeyCode::Char(' '));
    desk.press(KeyCode::Char('-'));
    desk.until("1 marked");
    desk.press(KeyCode::Char('2'));
    assert!(desk.row(desk.find("●").1).contains("Quarry loop"));
    desk.press(KeyCode::Char(' '));
    let list = desk.find("11 Jun");
    desk.mouse(MouseEventKind::ScrollDown, list);
    desk.press(KeyCode::Char(' '));
    assert!(desk.row(desk.find("●").1).contains("Evening spin"));
}

#[test]
fn hovering_a_plot_names_the_value_there() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.press(KeyCode::Char('3'));
    desk.settle();
    assert!(
        !desk.screen().contains("12 Jun: Fitness 54"),
        "{}",
        desk.screen()
    );
    let (_, top) = desk.find("Fatigue ");
    desk.mouse(MouseEventKind::Moved, (0, top + 2));
    // The pointer names the day at the right of each area, and its value.
    desk.until_true("the day under the pointer", |screen| {
        let named = |start: &str| {
            screen
                .lines()
                .any(|row| row.starts_with(start) && row.trim_end().ends_with("11 Jun"))
        };
        named("Fitness 30") && named("Fatigue 95") && named("Form -65")
    });
    desk.mouse(MouseEventKind::Moved, (0, 0));
    desk.until_gone("11 Jun");
}

/// Scenario: a terminal that asks for no colour.
/// Expected behaviour: nothing drawn carries one.
#[test]
fn no_colour_draws_no_colour() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.paint(Palette::new(Depth::None, false));
    for (key, _) in DRAWN {
        desk.press(KeyCode::Char(key));
        desk.settle();
        assert!(!desk.coloured(), "tab {key}:\n{}", desk.screen());
    }
}

#[test]
fn a_turn_with_no_news_and_no_input_draws_no_frame() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.settle();
    desk.until("Fitness 54");
    let before = phone.count("sync.changes");
    desk.until_true("the neighbours answer", |_| {
        phone.count("status.library") > 0
    });
    for _ in 0..20 {
        desk.rendered();
    }
    let drawn = (0..20).filter(|_| desk.rendered()).count();
    assert_eq!(drawn, 0);
    assert!(phone.count("sync.changes") > before);
}

#[test]
fn the_neighbouring_tabs_are_asked_for_while_the_link_is_idle() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 120, 40);
    desk.until_true("the neighbours are asked", |_| {
        phone.count("feed.page") > 0 && phone.count("status.library") > 0
    });
    desk.idle(20);
    assert_eq!(phone.count("fitness.zones"), 0);
}

#[test]
fn a_key_turns_the_mouse_off_and_on() {
    let phone = Phone::with(answers::library());
    let mut desk = Desk::open(&phone, 80, 24);
    assert!(desk.wants_mouse());
    desk.press(KeyCode::Char('m'));
    assert!(!desk.wants_mouse());
    desk.press(KeyCode::Char('m'));
    assert!(desk.wants_mouse());
}

/// Whether a cell holds part of an area or a bar. An area that hangs below its
/// zero line ends in a lower block drawn reversed.
fn filled(row: &str, x: usize) -> bool {
    row.chars()
        .nth(x)
        .is_some_and(|mark| ('▁'..='█').contains(&mark))
}

/// The rows of the plot under the line that starts with `name`, to the next
/// header or titled rule, without the blank rows around them.
fn plot_under(desk: &Desk, name: &str) -> Vec<String> {
    let rows: Vec<String> = desk
        .screen()
        .lines()
        .skip_while(|row| !row.starts_with(name))
        .skip(1)
        .take_while(|row| {
            !row.contains('─') && !row.starts_with(|mark: char| mark.is_ascii_alphabetic())
        })
        .map(str::to_owned)
        .collect();
    let blank = |row: &String| row.trim().is_empty();
    let from = rows.iter().position(|row| !blank(row)).unwrap_or(0);
    let to = rows
        .iter()
        .rposition(|row| !blank(row))
        .map_or(0, |at| at + 1);
    rows[from..to].to_vec()
}

/// The first and last columns any of `rows` draws in.
fn ends(rows: &[String]) -> (usize, usize) {
    let drawn = |row: &String| {
        row.chars()
            .enumerate()
            .filter(|(_, mark)| *mark != ' ')
            .map(|(x, _)| x)
            .collect::<Vec<_>>()
    };
    let columns: Vec<usize> = rows.iter().flat_map(drawn).collect();
    (
        *columns.iter().min().expect("a plot"),
        *columns.iter().max().expect("a plot"),
    )
}

fn on_fitness(wellness: serde_json::Value) -> Desk {
    let mut answers = answers::library();
    answers.insert("fitness.wellness", wellness);
    let mut desk = Desk::open(&Phone::with(answers), 120, 40);
    desk.press(KeyCode::Char('3'));
    desk.settle();
    desk
}

#[test]
fn fitness_is_drawn_as_areas_and_in_no_dotted_cell() {
    let mut desk = Desk::open(&Phone::with(answers::library()), 120, 40);
    desk.press(KeyCode::Char('3'));
    desk.settle();
    let screen = desk.screen();
    let dotted = screen
        .chars()
        .any(|mark| ('\u{2801}'..='\u{28ff}').contains(&mark));
    assert!(!dotted, "{screen}");
    for name in ["Fitness ", "Fatigue ", "Form "] {
        let rows = plot_under(&desk, name);
        assert!(
            rows.iter().any(|row| row.contains('█')),
            "no area under {name}:\n{screen}"
        );
    }
}

#[test]
fn form_below_zero_fills_downward_from_the_zero_line() {
    let mut wellness = answers::library()["fitness.wellness"].clone();
    wellness["form"] = json!([20.0, -20.0]);
    let desk = on_fitness(wellness);
    let rows = plot_under(&desk, "Form ");
    let (left, right) = ends(&rows);
    let (top, bottom) = (&rows[0], &rows[rows.len() - 1]);
    assert!(
        filled(top, left) && !filled(bottom, left),
        "{}",
        desk.screen()
    );
    assert!(
        filled(bottom, right) && !filled(top, right),
        "{}",
        desk.screen()
    );
}

#[test]
fn a_missing_day_leaves_its_column_empty() {
    let mut wellness = answers::library()["fitness.wellness"].clone();
    wellness["days"][0]["date"] = json!("2024-06-10");
    let desk = on_fitness(wellness);
    let rows = plot_under(&desk, "Fitness ");
    let (left, right) = ends(&rows);
    let bottom = &rows[rows.len() - 1];
    assert!(
        filled(bottom, left) && filled(bottom, right),
        "{}",
        desk.screen()
    );
    let middle = usize::midpoint(left, right);
    assert!(
        rows.iter().all(|row| !filled(row, middle)),
        "{}",
        desk.screen()
    );
}

#[test]
fn weekly_load_draws_one_bar_for_each_week() {
    let mut desk = Desk::open(&Phone::with(answers::library()), 120, 40);
    desk.until("Weekly load");
    desk.settle();
    let (left, top) = desk.find("Weekly load");
    let rows: Vec<String> = desk
        .screen()
        .lines()
        .skip(usize::from(top) + 1)
        .map(|row| row.chars().skip(usize::from(left)).take(55).collect())
        .collect();
    let values = rows
        .iter()
        .position(|row| row.split_whitespace().eq(["280", "320"]))
        .unwrap_or_else(|| panic!("no values under the bars:\n{}", desk.screen()));
    let base = &rows[values - 1];
    let bars = base.split(' ').filter(|run| !run.is_empty()).count();
    assert_eq!(bars, 2, "{}", desk.screen());
}

/// The attempts of the opened section, with the engine's trend when `trend`.
fn opened_section(trend: bool) -> Desk {
    let mut answers = answers::library();
    if !trend {
        let held = answers.get_mut("section.performance").unwrap();
        held["trendCurves"]["forwardTime"] = json!(null);
    }
    let mut desk = Desk::open(&Phone::with(answers), 120, 40);
    desk.press(KeyCode::Char('6'));
    desk.settle();
    desk.press(KeyCode::Enter);
    desk.settle();
    desk
}

#[test]
fn a_section_with_a_trend_draws_its_band_under_its_attempts() {
    let desk = opened_section(true);
    let screen = desk.screen();
    assert!(screen.contains('★') && screen.contains('●'), "{screen}");
    assert!(screen.contains(['▀', '▄', '█']), "{screen}");
}

#[test]
fn a_section_with_no_trend_draws_its_attempts_alone() {
    let desk = opened_section(false);
    let screen = desk.screen();
    assert!(screen.contains('★') && screen.contains('●'), "{screen}");
    assert!(!screen.contains(['▀', '▄', '█', '░', '━']), "{screen}");
}

#[test]
fn every_strength_pair_is_named_whole_on_eighty_columns() {
    let mut answers = answers::library();
    let pair = |left: &str, right: &str| {
        json!({
            "leftSlug": left,
            "rightSlug": right,
            "leftWeightedSets": 128.0,
            "rightWeightedSets": 110.5,
            "status": "imbalanced",
        })
    };
    let strength = answers.get_mut("strength.screen").unwrap();
    strength["summary"]["balance"] =
        json!([pair("quadriceps", "hamstring"), pair("chest", "upper-back")]);
    let mut desk = Desk::open(&Phone::with(answers), 80, 24);
    desk.press(KeyCode::Char('0'));
    desk.settle();
    for name in ["Quadriceps, hamstring", "Chest, upper back"] {
        assert!(desk.screen().contains(name), "{}", desk.screen());
    }
}
