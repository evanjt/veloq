//! Scenario: the ranking clamps the signed change into a 0..1 score, so two
//! very different slowdowns score the same.
//! Expected behaviour: the signed fraction travels beside the score, with the
//! comparison it came from, and is absent when nothing was compared.

use super::improvement_signal;
use crate::FfiImprovementBasis;
use crate::stats::trend::DatedTime;

const DAY: i64 = 86_400;

/// One effort a day, the first on day ten.
fn daily(times: &[f64]) -> Vec<DatedTime> {
    times
        .iter()
        .enumerate()
        .map(|(day, &time)| DatedTime {
            date: (10 + day as i64) * DAY,
            time,
        })
        .collect()
}

const SIX: [[f64; 6]; 5] = [
    [100.0, 100.0, 100.0, 86.0, 86.0, 86.0],
    [100.0, 100.0, 100.0, 100.0, 100.0, 100.0],
    [100.0, 100.0, 100.0, 114.0, 114.0, 114.0],
    [100.0, 100.0, 100.0, 250.0, 250.0, 250.0],
    [100.0, 100.0, 100.0, 300.0, 300.0, 300.0],
];

/// Seven efforts: the oldest compared is the sixth from the newest, not the
/// first.
#[test]
fn the_window_names_the_oldest_effort_it_compared() {
    let signal = improvement_signal(&daily(&[90.0, 100.0, 100.0, 100.0, 86.0, 86.0, 86.0]));
    assert_eq!(signal.since, Some(11 * DAY));
}

#[test]
fn six_efforts_keep_the_signed_change_the_score_clamps_away() {
    let want = [
        (0.14, 0.57),
        (0.0, 0.5),
        (-0.14, 0.43),
        (-1.5, 0.0),
        (-2.0, 0.0),
    ];
    for (times, (change, score)) in SIX.iter().zip(want) {
        let signal = improvement_signal(&daily(times));
        assert!((signal.change.unwrap() - change).abs() < 1e-9, "{times:?}");
        assert!((signal.score - score).abs() < 1e-9, "{times:?}");
        assert_eq!(signal.basis, Some(FfiImprovementBasis::MedianOfThree));
        assert_eq!(signal.since, Some(10 * DAY));
    }
}

#[test]
fn three_to_five_efforts_compare_first_with_last() {
    for times in [vec![100.0, 90.0, 80.0], vec![100.0, 90.0, 95.0, 85.0, 80.0]] {
        let signal = improvement_signal(&daily(&times));
        assert!((signal.change.unwrap() - 0.2).abs() < 1e-9);
        assert_eq!(signal.since, Some(10 * DAY));
        assert_eq!(signal.basis, Some(FfiImprovementBasis::FirstToLast));
        assert!((signal.score - 0.6).abs() < 1e-9);
    }
}

#[test]
fn nothing_compared_is_absent_not_zero() {
    for times in [vec![], vec![100.0], vec![100.0, 90.0]] {
        let signal = improvement_signal(&daily(&times));
        assert_eq!(signal.change, None);
        assert_eq!(signal.since, None);
        assert_eq!(signal.basis, None);
        assert_eq!(signal.score, 0.5);
    }
}
