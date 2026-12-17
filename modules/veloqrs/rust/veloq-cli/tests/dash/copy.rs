//! The answers the dashboard keeps on this computer: what it draws with the
//! phone away, how the phone replaces them, and what ends them.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use ratatui::crossterm::event::KeyCode;
use serde_json::json;
use veloq_cli::copy::{HeldCopy, beside, erase};
use veloq_link::client::Error;
use veloq_link::pairing::LINK_TTL_SECS;
use veloq_link::request::Farewell;

use crate::answers;
use crate::phone::{Desk, NOW, Phone};

const SECRET: [u8; 32] = [7; 32];
const DAY: i64 = 86_400;

/// A computer with a folder for its pairing and the copy beside it.
struct Computer(tempfile::TempDir);

impl Computer {
    fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }

    fn copy(&self) -> PathBuf {
        beside(&self.0.path().join("pairing.json"))
    }

    fn desk_under(&self, secret: &[u8; 32], phone: &Arc<Phone>, now: i64) -> Desk {
        let copy = HeldCopy::open(self.copy(), secret, now).unwrap();
        Desk::over(phone, Some(copy), now, 120, 40)
    }

    fn desk(&self, phone: &Arc<Phone>, now: i64) -> Desk {
        self.desk_under(&SECRET, phone, now)
    }

    /// The dashboard opened at `now` with no phone to be reached.
    fn desk_alone(&self, now: i64) -> Desk {
        self.desk(&away(), now)
    }
}

fn away() -> Arc<Phone> {
    let phone = Phone::with(answers::library());
    phone.leave(Error::NeverJoined, Error::NeverJoined);
    phone
}

fn files(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .map(|entry| entry.unwrap().path())
        .collect()
}

#[test]
fn a_tab_drawn_once_is_drawn_again_with_the_phone_away_and_says_when_it_was_read() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.press(KeyCode::Char('2'));
    desk.until("151 bpm");
    desk.settle();
    assert!(!desk.screen().contains("Read from"), "{}", desk.screen());
    desk.close();

    let mut desk = computer.desk_alone(NOW + 2 * DAY);
    desk.press(KeyCode::Char('2'));
    for figure in ["Quarry loop", "41.2 km", "151 bpm", "Lap 1", "Mill bank"] {
        desk.until(figure);
    }
    desk.until("Read from the phone 12 Jun 2024 09:00.");
    desk.until("seems closed");

    desk.press(KeyCode::Char('6'));
    desk.until("Waiting for the phone");
    assert!(!desk.screen().contains("Read from"), "{}", desk.screen());
}

/// Scenario: a ride lands on the phone while the dashboard is open on another
/// tab, and the phone then goes away.
/// Expected behaviour: the closed tab's answer was replaced with no tab opened,
/// the next dashboard draws the new figure, and what was never drawn is not asked.
#[test]
fn a_change_the_phone_names_replaces_the_answers_held() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.until("142.3 km");
    desk.press(KeyCode::Char('0'));
    desk.until("quadriceps");
    desk.settle();

    phone.answer("fitness.screen", answers::fitness_screen(98_700.0));
    let before = phone.count("fitness.screen");
    phone.moved(&["activities"]);
    desk.until_true("the closed tab is asked again", |_| {
        phone.count("fitness.screen") > before
    });
    desk.idle(20);
    assert_eq!(phone.count("fitness.bestEfforts"), 0);
    desk.close();

    let mut desk = computer.desk_alone(NOW + DAY);
    desk.until("98.7 km");
}

/// Scenario: the tabs beside the open one are answered ahead of being opened,
/// and one of them is then opened.
/// Expected behaviour: the copy holds the opened one and not the other.
#[test]
fn an_answer_asked_for_ahead_is_kept_once_its_tab_is_opened() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.settle();
    desk.press(KeyCode::Char('3'));
    desk.until_true("both neighbours answer", |_| {
        phone.count("feed.page") > 0 && phone.count("activity.streams") > 0
    });
    desk.idle(20);
    let copy = HeldCopy::open(computer.copy(), &SECRET, NOW).unwrap();
    assert_eq!(copy.read("activity.streams:i1"), None);

    let asked = phone.count("activity.streams");
    desk.press(KeyCode::Char('2'));
    desk.settle();
    assert_eq!(phone.count("activity.streams"), asked);
    assert!(copy.read("activity.streams:i1").is_some());
}

#[test]
fn a_link_removed_on_the_phone_leaves_no_copy() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.until("142.3 km");
    assert!(!files(&computer.copy()).is_empty());

    phone.leave(Error::Lost(Some(Farewell::Removed)), Error::TimedOut);
    desk.until("veloq pair");
    desk.idle(20);
    assert!(!computer.copy().exists());
}

#[test]
fn nothing_of_an_answer_is_on_disk_in_the_clear() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.press(KeyCode::Char('2'));
    desk.until("151 bpm");
    desk.settle();

    let kept = files(&computer.copy());
    assert!(kept.len() > 4, "{kept:?}");
    for path in kept {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let bytes = fs::read(&path).unwrap();
        for word in ["Quarry loop", "feed.page", "cards", "library", "readAt"] {
            assert!(!name.contains(word), "{word} names {name}");
            assert!(
                !bytes
                    .windows(word.len())
                    .any(|part| part == word.as_bytes()),
                "{word} is readable in {name}"
            );
        }
    }
}

/// Scenario: the dashboard is opened again with nothing changed on the phone.
/// Expected behaviour: the phone is told what is held and sends nothing again,
/// and the answer counts as read now.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_answer_that_still_stands_is_not_sent_again_and_is_read_now() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.until("Fitness 54");
    desk.settle();
    desk.close();

    let mut desk = computer.desk(&phone, NOW + DAY);
    desk.until("Fitness 54");
    desk.settle();
    assert!(phone.stood("insights.data"));
    assert!(!desk.screen().contains("Read from"), "{}", desk.screen());
    desk.close();

    let mut desk = computer.desk_alone(NOW + 2 * DAY);
    desk.until("Read from the phone 13 Jun 2024 09:00.");
}

/// Scenario: an activity is removed on the phone while the dashboard is closed.
/// Expected behaviour: the next connection drops what was held about it, and
/// its name is drawn nowhere once the phone is away again.
#[test]
fn an_activity_removed_on_the_phone_is_dropped_from_the_copy() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.press(KeyCode::Char('2'));
    desk.until("151 bpm");
    desk.settle();
    desk.close();
    let copy = HeldCopy::open(computer.copy(), &SECRET, NOW).unwrap();
    assert!(copy.read("activity.streams:i1").is_some());
    assert!(copy.read("activity.intervals:i1").is_some());

    phone.removed("i1");
    phone.answer("feed.page", json!({ "cards": [], "matchedCount": 0 }));
    let mut desk = computer.desk(&phone, NOW + DAY);
    desk.settle();
    desk.press(KeyCode::Char('2'));
    desk.until("No activity matches");
    desk.close();
    assert_eq!(copy.read("activity.streams:i1"), None);
    assert_eq!(copy.read("activity.intervals:i1"), None);
}

#[test]
fn another_library_on_the_phone_empties_the_copy() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.press(KeyCode::Char('6'));
    desk.until("Mill bank");
    desk.settle();
    desk.close();

    phone.another_library("restored");
    let mut desk = computer.desk(&phone, NOW + DAY);
    desk.until("142.3 km");
    desk.settle();
    desk.close();

    let mut desk = computer.desk_alone(NOW + DAY);
    desk.until("142.3 km");
    desk.press(KeyCode::Char('6'));
    desk.until("Waiting for the phone");
}

/// Scenario: the link was last up longer ago than a link lasts, or the pairing
/// the copy was sealed under was replaced by another.
/// Expected behaviour: the copy is deleted before anything is drawn from it. A
/// link used within its lifetime keeps it.
#[test]
fn a_lapsed_link_and_another_pairing_take_the_copy_with_them() {
    let opened = [
        (SECRET, NOW + LINK_TTL_SECS, true),
        (SECRET, NOW + LINK_TTL_SECS + 1, false),
        ([8; 32], NOW, false),
    ];
    for (secret, now, kept) in opened {
        let computer = Computer::new();
        let phone = Phone::with(answers::library());
        let mut desk = computer.desk(&phone, NOW);
        desk.until("142.3 km");
        desk.close();

        let mut desk = computer.desk_under(&secret, &away(), now);
        desk.until("seems closed");
        assert_eq!(computer.copy().exists(), kept);
        assert_eq!(desk.screen().contains("142.3 km"), kept);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_damaged_answer_is_dropped_and_the_others_still_open() {
    let computer = Computer::new();
    let mut copy = HeldCopy::open(computer.copy(), &SECRET, NOW).unwrap();
    copy.set_place(veloq_cli::copy::Place {
        epoch: "library".into(),
        revision: 1,
        linked_at: NOW,
    });
    let held = veloq_cli::copy::Held {
        value: json!({ "figure": 1.5 }),
        digest: "ab".into(),
        read_at: NOW,
    };
    copy.write("fitness.bestEfforts:90", None, &held);
    let before = files(&computer.copy());
    copy.write("fitness.bestEfforts:365", None, &held);
    let added = files(&computer.copy())
        .into_iter()
        .find(|path| !before.contains(path))
        .unwrap();
    for damage in [&b""[..], b"short", &[0; 64]] {
        fs::write(&added, damage).unwrap();
        assert_eq!(copy.read("fitness.bestEfforts:365"), None);
        assert!(!added.exists());
    }
    // One answer's file under another's name is not that other's answer.
    fs::copy(before.iter().find(|path| **path != added).unwrap(), &added).unwrap();
    assert_eq!(copy.read("fitness.bestEfforts:365"), None);
    assert_eq!(copy.read("fitness.bestEfforts:90"), Some(held));
    assert_eq!(copy.place().epoch, "library");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn live_answers_are_never_kept() {
    let computer = Computer::new();
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.press(KeyCode::Char('='));
    desk.until("1,204");
    desk.settle();
    desk.close();
    let copy = HeldCopy::open(computer.copy(), &SECRET, NOW).unwrap();
    assert!(copy.read("settings.profile").is_some());
    assert_eq!(copy.read("status.library"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn deleting_a_copy_that_is_not_there_is_no_error() {
    let computer = Computer::new();
    assert_eq!(erase(&computer.copy()), Ok(()));
    let phone = Phone::with(answers::library());
    let mut desk = computer.desk(&phone, NOW);
    desk.until("142.3 km");
    desk.close();
    assert_eq!(erase(&computer.copy()), Ok(()));
    assert!(!computer.copy().exists());
}
