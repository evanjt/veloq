//! The resume ladder that spaces one backfill pass from the next.
//!
//! Scenario: a pass ends partial because the connection went away. Nothing
//! outside the engine schedules the retry any more, so the ladder decides when
//! the next pass is attempted, and it has to climb, cap, and stop for good once
//! the library has been fully asked.
//!
//! The loop is driven with its sleep, its queue read, its connectivity read and
//! its attempt handed in, so the schedule is exercised without waiting on it.
//! Every seed lays a different world: a queue that drains or does not, reads
//! that fail for a moment, offline and held rungs, and the pause, the destroyed
//! engine and the empty queue that end the climb.

use std::cell::RefCell;
use std::time::Duration;
use veloqrs::net::elevation_backfill::{RESUME_WAITS, resume_ladder_with_hold};

const RUNGS: usize = 40;
const SEEDS: u64 = 400;

/// What one rung found when it woke.
struct Rung {
    wait: Duration,
    queue: u64,
    unreadable: bool,
    offline: bool,
    held: bool,
    paused: bool,
    engine_gone: bool,
    attempts_so_far: usize,
}

struct World {
    state: u64,
    queue: u64,
    attempts: usize,
    rungs: Vec<Rung>,
}

impl World {
    fn draw(&mut self, per_hundred: u64) -> bool {
        self.state ^= self.state << 13;
        self.state ^= self.state >> 7;
        self.state ^= self.state << 17;
        self.state % 100 < per_hundred
    }

    fn current(&self) -> &Rung {
        self.rungs.last().expect("a rung has woken")
    }
}

/// Runs the ladder in a seeded world and returns what each rung found, with
/// whether the climb ended by itself rather than by the sleep refusing.
fn climb(seed: u64) -> (Vec<Rung>, bool) {
    let world = RefCell::new(World {
        state: seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1,
        queue: 50 + seed % 200,
        attempts: 0,
        rungs: Vec::new(),
    });
    let mut refused = false;
    resume_ladder_with_hold(
        |wait| {
            let mut w = world.borrow_mut();
            if w.rungs.len() >= RUNGS {
                refused = true;
                return false;
            }
            let rung = Rung {
                wait,
                queue: w.queue,
                unreadable: w.draw(15),
                offline: w.draw(25),
                held: w.draw(15),
                paused: w.draw(2),
                engine_gone: w.draw(2),
                attempts_so_far: w.attempts,
            };
            w.rungs.push(rung);
            true
        },
        || {
            let w = world.borrow();
            match w.rungs.last() {
                Some(rung) if rung.unreadable => None,
                _ => Some(w.queue),
            }
        },
        || world.borrow().current().offline,
        || world.borrow().current().paused,
        || world.borrow().current().engine_gone,
        || world.borrow().current().held,
        || {
            let mut w = world.borrow_mut();
            w.attempts += 1;
            if w.draw(50) {
                let taken = 1 + w.state % 60;
                w.queue = w.queue.saturating_sub(taken);
            }
        },
    );
    (world.into_inner().rungs, refused)
}

#[test]
fn every_wait_is_a_rung_or_a_follow_up_and_none_exceeds_five_minutes() {
    for seed in 1..=SEEDS {
        let (rungs, _) = climb(seed);
        for rung in &rungs {
            assert!(
                rung.wait == Duration::ZERO || RESUME_WAITS.contains(&rung.wait),
                "seed {seed}: a wait of {:?} is no rung",
                rung.wait
            );
            assert!(
                rung.wait <= Duration::from_secs(300),
                "seed {seed}: {:?}",
                rung.wait
            );
        }
    }
}

/// The climb starts again only when the queue has been seen to shrink. The
/// rung that follows a drained pass waits nothing; a drain that a failed read
/// hid is found by the next readable rung and restarts the climb from there.
#[test]
fn the_climb_starts_again_only_when_the_queue_was_seen_to_shrink() {
    for seed in 1..=SEEDS {
        let (rungs, _) = climb(seed);
        for i in 1..rungs.len() {
            let (before, after) = (&rungs[i - 1], &rungs[i]);
            let followed_at_once = after.wait == Duration::ZERO;
            if followed_at_once {
                assert!(
                    !before.unreadable && after.queue < before.queue,
                    "seed {seed}: rung {} followed at once and nothing was seen to drain",
                    i + 1
                );
            }
            if after.wait < before.wait && !followed_at_once {
                let earlier = rungs[..i - 1]
                    .iter()
                    .rev()
                    .find(|r| !r.unreadable)
                    .map_or(rungs[0].queue, |r| r.queue);
                assert!(
                    !before.unreadable && before.queue < earlier,
                    "seed {seed}: rung {} fell to {:?} from {:?} and no shrink was seen",
                    i + 1,
                    after.wait,
                    before.wait
                );
            }
        }
    }
}

#[test]
fn a_climb_that_moves_nothing_reaches_the_cap_and_rests_there() {
    let rest = RESUME_WAITS[RESUME_WAITS.len() - 1];
    let mut checked = 0;
    for seed in 1..=SEEDS {
        let (rungs, _) = climb(seed);
        for i in RESUME_WAITS.len() + 1..rungs.len() {
            let window = &rungs[i - RESUME_WAITS.len() - 1..i];
            let still = window
                .iter()
                .all(|r| r.wait != Duration::ZERO && r.attempts_so_far == rungs[i].attempts_so_far);
            if still {
                assert_eq!(
                    rungs[i].wait,
                    rest,
                    "seed {seed}: rung {} left the cap",
                    i + 1
                );
                checked += 1;
            }
        }
    }
    assert!(checked > 0, "no seed sat at the cap");
}

/// An offline or held rung sends nothing and still climbs; any other rung that
/// the climb survives attempts exactly once.
#[test]
fn a_surviving_rung_attempts_unless_it_is_offline_or_held() {
    for seed in 1..=SEEDS {
        let (rungs, _) = climb(seed);
        for (i, pair) in rungs.windows(2).enumerate() {
            let [rung, next] = pair else { unreachable!() };
            let sent = next.attempts_so_far - rung.attempts_so_far;
            let expected = usize::from(!rung.offline && !rung.held);
            assert_eq!(
                sent,
                expected,
                "seed {seed}: rung {} sent {sent} with offline={} held={}",
                i + 1,
                rung.offline,
                rung.held
            );
        }
    }
}

/// Only an empty queue, a destroyed engine and a pause end the climb. A queue
/// that cannot be read is not an empty one, and nothing the ladder counts, its
/// rungs or the cap, ends it on its own.
#[test]
fn only_an_empty_queue_a_gone_engine_or_a_pause_ends_the_climb() {
    let mut ended_by = [0usize; 3];
    for seed in 1..=SEEDS {
        let (rungs, refused) = climb(seed);
        let (last, survived) = rungs.split_last().expect("a first rung");
        for (i, rung) in survived.iter().enumerate() {
            let empty = !rung.unreadable && rung.queue == 0;
            assert!(
                !empty && !rung.engine_gone && !rung.paused,
                "seed {seed}: rung {} ended nothing but the climb went on",
                i + 1
            );
        }
        if refused {
            assert_eq!(rungs.len(), RUNGS, "seed {seed}");
        } else {
            let empty = !last.unreadable && last.queue == 0;
            assert!(
                empty || last.engine_gone || last.paused,
                "seed {seed}: the climb ended on a rung with no reason"
            );
            ended_by[0] += usize::from(empty);
            ended_by[1] += usize::from(last.engine_gone);
            ended_by[2] += usize::from(last.paused);
        }
    }
    assert!(
        ended_by.iter().all(|n| *n > 0),
        "a way to end went unexercised: {ended_by:?}"
    );
}
