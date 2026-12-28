//! Notification facts read from committed rows: milestones, section findings, strength records and the pooled builders.

use super::*;

/// The smallest FTP step, in watts, that is a milestone until the athlete sets
/// another.
pub(super) const MIN_FTP_STEP_WATTS: u32 = 5;

/// The fitness step an activity caused, read from committed rows.
///
/// FTP is the eFTP step the engine recorded for this very activity, from the
/// accepted figure before it to the figure after it, when that is
/// the athlete's FTP step setting or more (five watts unless changed). The figures are the activity's own, not a
/// trend over wellness days, so the push and the activity screen state the
/// same step. A step is announced once: after [`record_milestone`] no other
/// activity of that day announces one, and the same activity still reads it, so
/// building its notification twice gives the same answer.
///
/// Pace is the critical speed of a run or the CSS of a swim, from the snapshot
/// before to the one that names this activity as having moved it, when it rose
/// by more than the trend's deadband. It is stated as the new pace and the time
/// gained over the athlete's unit, each rounded as the screens print a pace.
/// A snapshot that names no activity is stated for none.
#[cfg(test)]
pub fn fitness_milestone_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Option<Highlight> {
    pending_milestone(conn, activity_id, &NotificationGate::default())
        .map(|(highlight, _, _)| highlight)
}

/// The step an activity announced: which family's, the day it began, and the
/// activity that carried it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MilestoneMark {
    pub family: &'static str,
    pub step_day: String,
    pub activity_id: String,
}

pub(super) fn announced_step(
    conn: &rusqlite::Connection,
    family: &str,
) -> Option<(String, String)> {
    let key = format!(
        "{}{family}",
        crate::persistence::settings_keys::FITNESS_MILESTONE_ANNOUNCED_PREFIX
    );
    let value = crate::persistence::settings::setting_from(conn, &key).ok()??;
    let (day, who) = value.split_once('|')?;
    Some((day.to_string(), who.to_string()))
}

/// Whether the step that began on `step_day` is still owed to `activity_id`:
/// nothing announced it, a step before it was the last announced, or this
/// activity is the one that announced it.
pub(super) fn step_is_pending(
    conn: &rusqlite::Connection,
    family: &str,
    step_day: &str,
    activity_id: &str,
) -> bool {
    match announced_step(conn, family) {
        None => true,
        Some((day, who)) => day.as_str() < step_day || (day == step_day && who == activity_id),
    }
}

/// Write down that `mark.activity_id` announced its step.
pub fn record_milestone(conn: &rusqlite::Connection, mark: &MilestoneMark) -> rusqlite::Result<()> {
    let key = format!(
        "{}{}",
        crate::persistence::settings_keys::FITNESS_MILESTONE_ANNOUNCED_PREFIX,
        mark.family
    );
    let value = format!("{}|{}", mark.step_day, mark.activity_id);
    crate::persistence::settings::set_settings_on(conn, &[(key, value)]).map(|_| ())
}

pub(super) fn pending_milestone(
    conn: &rusqlite::Connection,
    activity_id: &str,
    gate: &NotificationGate,
) -> Option<(Highlight, MilestoneMark, MilestoneFacts)> {
    let (sport, date): (String, i64) = conn
        .query_row(
            "SELECT sport_type, date FROM activity_metrics WHERE activity_id = ?",
            [activity_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    let day = chrono::DateTime::from_timestamp(date, 0)?.date_naive();
    let step =
        crate::persistence::fitness::derivations::pooled::activity_fitness_step(conn, activity_id)?;
    let step_day = day.format("%Y-%m-%d").to_string();
    let (highlight, family, facts) = if crate::sport::is_cycling(&sport) {
        let change = step.after - step.before;
        if change < f64::from(preferences::Significance::on(conn).ftp_step_watts) {
            return None;
        }
        (
            Highlight::FtpMilestone {
                current_watts: u16::try_from(step.after.round() as i64).ok()?,
                change_watts: change.round() as u32,
            },
            "cycling",
            MilestoneFacts::Ftp {
                before_watts: step.before,
                after_watts: step.after,
                day: step_day.clone(),
            },
        )
    } else {
        let swim = crate::sport::is_swimming(&sport);
        (
            pace_step(conn, &step, swim)?,
            if swim { "swim" } else { "run" },
            MilestoneFacts::Pace {
                swim,
                before_metres_per_second: step.before,
                after_metres_per_second: step.after,
                day: step_day.clone(),
            },
        )
    };
    let gated = match family {
        "cycling" => MilestoneFamily::Ftp,
        "swim" => MilestoneFamily::SwimPace,
        _ => MilestoneFamily::RunPace,
    };
    if !gate.allows_family(gated) || !step_is_pending(conn, family, &step_day, activity_id) {
        return None;
    }
    Some((
        highlight,
        MilestoneMark {
            family,
            step_day,
            activity_id: activity_id.to_string(),
        },
        facts,
    ))
}

/// A critical speed step as the pace the athlete reads: the new pace with its
/// unit and the whole seconds it gained, both as the printed paces round them.
/// `None` for a step inside the deadband or one that lost time.
pub(super) fn pace_step(
    conn: &rusqlite::Connection,
    step: &crate::persistence::fitness::derivations::ActivityFitnessStep,
    swim: bool,
) -> Option<Highlight> {
    use crate::persistence::fitness::derivations::pooled::PACE_STEP_MPS;
    if step.after - step.before <= PACE_STEP_MPS {
        return None;
    }
    let metric = crate::persistence::settings::unit_system_on(conn) != "imperial";
    let (pace, saved) = crate::units::pace_step_change(step.before, step.after, swim, metric)?;
    Some(Highlight::PaceMilestone {
        swim,
        current: format!("{pace} {}", crate::units::pace_unit_label(swim, metric)),
        saved_seconds: u32::try_from(saved).ok()?,
    })
}

/// How this activity did against usual on one section: its own time in its
/// direction against the median of the three efforts before it in that
/// direction and within the trend's reach of it, the usual a route's "faster
/// than usual" is judged by, and the gap in whole seconds. `1` faster, `-1` slower; `None` with too few efforts
/// or a gap inside the deadband or under a second, which claims nothing.
pub(super) fn against_usual_on(
    perf: &crate::types::SectionPerformanceResult,
    activity_id: &str,
) -> Option<(i8, u32)> {
    let mine = perf
        .records
        .iter()
        .position(|r| r.activity_id == activity_id)?;
    let this = &perf.records[mine];
    // An outing both ways is filed under its first direction and still holds a
    // lap the other way, which counts toward that way's usual.
    let reverse = this.direction == "reverse";
    let time_this_way = |r: &crate::SectionPerformanceRecord| {
        if reverse {
            r.best_reverse_time
        } else {
            r.best_forward_time
        }
    };
    let dated = |r: &crate::SectionPerformanceRecord| {
        time_this_way(r)
            // A zero is no time at all and would read as faster than any usual.
            .filter(|t| t.is_finite() && *t > 0.0)
            .map(|time| crate::stats::trend::DatedTime {
                date: r.activity_date.0,
                time,
            })
    };
    let this_effort = dated(this)?;
    // The records run oldest first, so what came after this activity is not
    // part of the usual it was judged against.
    let earlier: Vec<crate::stats::trend::DatedTime> =
        perf.records[..mine].iter().filter_map(dated).collect();
    let gap = crate::stats::trend::gap_to_usual(
        &earlier,
        this_effort,
        crate::persistence::sections::ranking::TREND_DEADBAND,
    )?;
    let whole = gap.abs().round();
    (whole >= 1.0).then_some((if gap < 0.0 { 1 } else { -1 }, whole as u32))
}

/// What this activity did on every section it matched.
///
/// Takes the sections and a way to ask for one section's performances, so the
/// same walk serves a lock holder and a pooled reader and the two cannot
/// drift apart. The performances are those of the activity's own sport, and
/// the section named first is the one most traversed in that sport, ties by
/// id: a run is not announced on the section rides visit most.
pub(super) fn section_findings_from(
    sections: &[crate::sections::Section],
    activity_id: &str,
    mut performances: impl FnMut(&str) -> crate::types::SectionPerformanceResult,
) -> SectionFindings {
    let mut ranked: Vec<(
        &crate::sections::Section,
        crate::types::SectionPerformanceResult,
    )> = sections
        .iter()
        .map(|section| (section, performances(&section.id)))
        .collect();
    let visits = |perf: &crate::types::SectionPerformanceResult| -> u32 {
        perf.records.iter().map(|r| r.lap_count).sum()
    };
    ranked.sort_by(|(a, pa), (b, pb)| visits(pb).cmp(&visits(pa)).then_with(|| a.id.cmp(&b.id)));
    let mut prs = SectionFindings::default();
    let mut first = true;
    for (section, perf) in &ranked {
        if perf.records.iter().any(|r| r.activity_id == activity_id) {
            prs.total += 1;
        }
        match against_usual_on(perf, activity_id) {
            Some((1, _)) => prs.faster += 1,
            Some((_, gap)) => {
                prs.slower += 1;
                let name = section.name.clone().unwrap_or_default();
                if prs.first_slower.is_none() && !name.is_empty() {
                    prs.first_slower = Some((name, gap));
                }
            }
            None => {}
        }
        let Some((reverse, comparison)) = section_pr_comparison(perf, activity_id) else {
            continue;
        };
        let standing = comparison.standing();
        let improvement = standing.gain.round() as u32;
        let estimated = standing.estimated;
        let name = section.name.clone().unwrap_or_default();
        prs.count += 1;
        if first {
            first = false;
            prs.first_named = !name.is_empty();
            prs.first_name = name.clone();
            prs.first_improvement_seconds = Some(improvement).filter(|s| *s > 0);
            prs.first_estimated = estimated;
            prs.first_attempts = section_attempts(perf, activity_id);
        }
        prs.facts.push(SectionFacts {
            section_id: section.id.clone(),
            named: !name.is_empty(),
            reverse,
            lap_time: comparison.lap_time,
            lap_estimated: comparison.lap_estimated,
            rival_time: comparison.rival_time,
            rival_activity_id: comparison.rival_activity_id,
            rival_estimated: comparison.rival_estimated,
            laps: perf
                .records
                .iter()
                .find(|r| r.activity_id == activity_id)
                .map_or(0, |r| r.lap_count),
            visits: visits(perf),
        });
    }
    prs
}

/// How long after an activity arrives a section it completed still counts as
/// found by it, and how long before it every other traversal must have
/// arrived. A detection run follows an arrival by seconds to minutes; a
/// restore stores a whole library inside one such span, and a re-cut of the
/// catalogue comes long after, and neither found anything.
pub(crate) const NEW_SECTION_WINDOW_SECS: i64 = 3600;

/// A stored timestamp as seconds: RFC 3339 as the engine stamps it, or
/// SQLite's own `datetime('now')` form.
pub(super) fn stamp_seconds(stamp: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(stamp)
        .map(|at| at.timestamp())
        .ok()
        .or_else(|| {
            chrono::NaiveDateTime::parse_from_str(stamp, "%Y-%m-%d %H:%M:%S")
                .ok()
                .map(|at| at.and_utc().timestamp())
        })
}

/// The first of `sections` this activity found: a detected section created
/// within the window after the activity arrived, every other traversal of
/// which had arrived at least the window before it.
pub(super) fn new_section_from(
    conn: &rusqlite::Connection,
    sections: &[crate::sections::Section],
    activity_id: &str,
) -> Option<(String, bool)> {
    let arrived: i64 = conn
        .query_row(
            "SELECT created_at FROM activities WHERE id = ?",
            [activity_id],
            |row| row.get::<_, Option<i64>>(0),
        )
        .ok()??;
    sections.iter().find_map(|section| {
        if section.section_type != crate::sections::SectionType::Auto {
            return None;
        }
        let created = stamp_seconds(&section.created_at)?;
        if !(arrived..=arrived + NEW_SECTION_WINDOW_SECS).contains(&created) {
            return None;
        }
        let latest_other: Option<i64> = conn
            .query_row(
                "SELECT MAX(a.created_at) FROM section_activities sa
                 JOIN activities a ON a.id = sa.activity_id
                 WHERE sa.section_id = ?1 AND sa.activity_id != ?2",
                [&section.id, activity_id],
                |row| row.get(0),
            )
            .ok()?;
        if latest_other.is_none_or(|other| other > arrived - NEW_SECTION_WINDOW_SECS) {
            return None;
        }
        let name = section.name.clone().unwrap_or_default();
        let named = !name.is_empty();
        Some((name, named))
    })
}

/// The primary muscle groups of a session's active sets, as the strength
/// screen counts them, in the order they are listed.
pub(super) fn primary_muscles(sets: &[crate::fit::FitExerciseSet]) -> Vec<String> {
    crate::strength::muscles::aggregate_muscle_groups(sets)
        .into_iter()
        .filter(|m| m.intensity == 2)
        .map(|m| m.slug)
        .collect()
}

/// The volume record a strength session set, as a finding: its total, then
/// one of its `primary` groups, then its month's total, as
/// [`crate::strength::records::volume_record`] judges them.
pub(super) fn strength_record_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    primary: &[String],
) -> Option<Highlight> {
    let record = crate::strength::records::volume_record_pooled(conn, activity_id, primary)?;
    let day = |seconds: i64| chrono::DateTime::from_timestamp(seconds, 0).map(|d| d.date_naive());
    Some(Highlight::StrengthRecord {
        scope: record.scope,
        on: day(record.on)?,
        since: record.since.and_then(day),
    })
}

/// What a strength session is worth a push for, from its stored exercise sets.
///
/// With `announce_records`, a volume record the session set; otherwise, and
/// when it set none, the primary groups of its active sets, if
/// `announce_muscles`. `None` for a
/// session with no stored sets or none that works a primary group.
pub fn strength_highlight_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    announce_records: bool,
    announce_muscles: bool,
) -> Option<Highlight> {
    let sets = crate::persistence::strength::pooled::exercise_sets(conn, activity_id).ok()?;
    let muscles = primary_muscles(&sets);
    if announce_records && let Some(record) = strength_record_pooled(conn, activity_id, &muscles) {
        return Some(record);
    }
    (announce_muscles && !muscles.is_empty()).then_some(Highlight::StrengthMuscles { muscles })
}

/// The volume record a strength session set, worded whole as its push words
/// it, for the screen the push opens. Shown whichever categories the athlete
/// announces. `None` for any other sport, for a session that set none, and
/// before the app has stored a template bundle.
pub fn strength_record_sentence_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> Option<String> {
    if !sport_of_metrics(conn, activity_id).is_some_and(|sport| crate::sport::is_strength(&sport)) {
        return None;
    }
    let sets = crate::persistence::strength::pooled::exercise_sets(conn, activity_id).ok()?;
    let record = strength_record_pooled(conn, activity_id, &primary_muscles(&sets))?;
    let stored = crate::persistence::settings::notification_templates_from(conn).ok()??;
    highlight_sentence(&record, &templates_from_stored(&stored)?)
}

pub(super) fn sport_of_metrics(conn: &rusqlite::Connection, activity_id: &str) -> Option<String> {
    conn.query_row(
        "SELECT sport_type FROM activity_metrics WHERE activity_id = ?",
        [activity_id],
        |row| row.get(0),
    )
    .ok()
}

/// The notification highlight, read from committed SQLite rows.
///
/// A push can arrive while a sync page commits. Every read uses committed rows
/// so the handler does not wait for the engine lock.
#[cfg(test)]
pub fn resolve_highlight_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    gate: &NotificationGate,
) -> Highlight {
    resolve_highlight_marked_pooled(conn, activity_id, gate).highlight
}

/// [`resolve_highlight_pooled`] with the step the sentence announces, when it
/// is a fitness milestone, so the caller that posts it can [`record_milestone`],
/// and the figures the finding was judged on, read off the same connection.
pub fn resolve_highlight_marked_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    gate: &NotificationGate,
) -> Resolved {
    // The family the ride is in switches the PR and faster rungs off when the
    // athlete scoped that kind away from it. The sport is the one already
    // read, so the check costs no query. A strength session reads the same
    // scoped gate, so its record follows the Strength choice too.
    let metrics_sport = sport_of_metrics(conn, activity_id);
    let scoped_gate = metrics_sport
        .as_deref()
        .map(|sport| gate.for_family(crate::FfiSportFamily::of(sport)));
    let gate = scoped_gate.as_ref().unwrap_or(gate);
    let mut facts = ClaimFacts::gated(gate);
    // A strength session has no track, route or fitness step to announce. What
    // it has is a volume record, under the PR kind like a route or section
    // PR, and otherwise the muscles it worked, which is announced whichever
    // kinds the athlete has on.
    if metrics_sport
        .as_deref()
        .is_some_and(crate::sport::is_strength)
    {
        let highlight = strength_highlight_pooled(
            conn,
            activity_id,
            gate.allows(NotificationType::SectionPr),
            gate.allows(NotificationType::StrengthSession),
        )
        .unwrap_or(Highlight::None);
        facts.sport_type = metrics_sport;
        facts.note_strength(&highlight);
        return Resolved {
            highlight,
            summary: None,
            mark: None,
            facts,
        };
    }
    facts.announce_prs = gate.allows(NotificationType::SectionPr);
    let pending = pending_milestone(conn, activity_id, gate);
    let milestone = pending.as_ref().map(|(highlight, _, _)| highlight.clone());
    let marked = |highlight: Highlight, mut facts: ClaimFacts| {
        let is_milestone = matches!(
            highlight,
            Highlight::FtpMilestone { .. } | Highlight::PaceMilestone { .. }
        );
        let (mark, milestone_facts) = match pending {
            Some((_, mark, milestone_facts)) if is_milestone => (Some(mark), Some(milestone_facts)),
            _ => (None, None),
        };
        facts.milestone = milestone_facts;
        Resolved {
            highlight,
            summary: None,
            mark,
            facts,
        }
    };
    // Route matching off means no route or section rung: a section the athlete
    // kept would otherwise still announce itself for a feature they switched off.
    facts.detection_enabled = crate::persistence::settings::detection_enabled_from(conn);
    if !facts.detection_enabled {
        facts.sport_type = metrics_sport;
        return marked(
            pick_highlight(None, &SectionFindings::default(), gate, milestone),
            facts,
        );
    }
    let ids = [activity_id.to_string()];
    let route =
        crate::persistence::fitness::derivations::pooled::route_highlights_counted(conn, &ids)
            .into_iter()
            .find(|(h, _)| h.activity_id == activity_id);
    let route_attempts = route.as_ref().map_or(0, |(_, attempts)| *attempts);
    let route = route.map(|(h, _)| h);
    let names = crate::persistence::sections::named::pooled::overlay_names(conn);
    let sections = crate::persistence::sections::queries::pooled::sections_for_activity(
        conn,
        activity_id,
        &names,
    );
    let sport = crate::persistence::activities::pooled::activity_sport(conn, activity_id);
    let mut findings = section_findings_from(&sections, activity_id, |id| {
        crate::persistence::fitness::performances::pooled::section_performances(
            conn,
            id,
            sport.as_deref(),
        )
    });
    findings.new_section = new_section_from(conn, &sections, activity_id);
    facts.sport_type = sport.or(metrics_sport);
    facts.sections = findings.facts.clone();
    facts.usual = Some(UsualFacts {
        announce_slower: gate.allows(NotificationType::SlowerThanUsual),
        total: findings.total,
        faster: findings.faster,
        slower: findings.slower,
        new_section: findings.new_section.as_ref().map(|(name, _)| name.clone()),
    });
    facts.route = route.as_ref().map(|r| RouteFacts {
        route_id: r.route_id.clone(),
        named: !r.route_name.is_empty(),
        is_pr: r.is_pr,
        trend: r.trend,
        trend_seconds: r.trend_seconds,
        usual_gap_seconds: r.usual_gap_seconds,
        usual_loss_seconds: r.usual_loss_seconds,
        pr_improvement_seconds: r.pr_improvement_seconds,
        bucket: crate::persistence::fitness::derivations::pooled::route_comparison(
            conn,
            activity_id,
            &r.route_id,
        ),
    });
    let picked = pick_highlight(route.as_ref(), &findings, gate, milestone);
    let partial = crate::persistence::activity::pooled::history_not_stored(conn);
    let mut resolved = marked(scoped(picked, route_attempts, &findings, partial), facts);
    resolved.summary = findings
        .summary(gate)
        .filter(|_| !matches!(resolved.highlight, Highlight::SectionSummary(_)));
    resolved
}
