//! The send half of a pass: bulk creates, patches, deletes and pairings, each
//! storing what the source answered.

use super::*;

/// Send every new event in one bulk call, and store what it answered. A 422
/// wrote none of them, so each is refused with the server's words.
pub(super) async fn send_creates<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    answer: &Answer,
    remote: &Remote,
    now: i64,
    counts: &mut Counts,
) -> Result<(), Ended> {
    let creates: Vec<(&String, &PlanLink, CalendarSend)> = answer
        .actions
        .iter()
        .filter_map(|action| match action {
            Action::Create {
                external_id,
                day,
                fields,
                link,
                ..
            } => Some((
                external_id,
                link,
                CalendarSend {
                    external_id: external_id.clone(),
                    day: day.clone(),
                    fields: fields.clone(),
                },
            )),
            _ => None,
        })
        .collect();
    if creates.is_empty() {
        return Ok(());
    }
    let mut held: BTreeMap<String, usize> = BTreeMap::new();
    for event in &remote.events {
        if let Some(day) = &event.day {
            *held.entry(day.clone()).or_default() += 1;
        }
    }
    let sends = creates.iter().map(|(_, _, send)| send.clone()).collect();
    let batch = match CalendarBatch::new(sends, &held) {
        Ok(batch) => batch,
        Err(refusal) => {
            log::warn!("veloqrs: [exchange] a bulk call was not built: {refusal:?}");
            return Ok(());
        }
    };
    may_ask(install, source, account)?;
    counts.requests += 1;
    match source.calendar_upsert(&batch, EXCHANGE).await {
        Ok(answered) => {
            let mut rows = Vec::new();
            let mut made: BTreeMap<String, String> = BTreeMap::new();
            for (event_id, _, body) in &answered {
                let external = serde_json::from_str::<Value>(body)
                    .ok()
                    .and_then(|parsed| connector::remote_of(&parsed))
                    .and_then(|event| event.external_id);
                if let Some(external) = external {
                    made.insert(external, event_id.clone());
                }
                rows.extend(stored_row(event_id, body));
            }
            counts.sent += made.len();
            // The id answered is kept, and the next read back agrees it.
            let named: Vec<PlanLink> = creates
                .iter()
                .filter_map(|(external, link, _)| {
                    made.get(*external).map(|id| PlanLink {
                        remote_id: Some(id.clone()),
                        updated_at: now,
                        ..(*link).clone()
                    })
                })
                .collect();
            went(write_checked(install, account, |conn| {
                calendar_store::store_read_back(conn, account, &rows)?;
                for link in &named {
                    plan_links::put(conn, link).map_err(to_sql)?;
                }
                Ok(())
            }))
        }
        Err(NetError::Http { status: 422, body }) => {
            counts.refused += creates.len();
            let refused: Vec<PlanLink> = creates
                .iter()
                .map(|(_, link, _)| refused_link(link, &body, now))
                .collect();
            went(write_checked(install, account, |conn| {
                for link in &refused {
                    plan_links::put(conn, link).map_err(to_sql)?;
                }
                Ok(())
            }))
        }
        Err(NetError::Http { status: 403, .. }) => Err(write_refused(install)),
        Err(e) => Err(Ended::Stopped(e.to_string())),
    }
}

/// Send each change by id, only the fields it names, and store the body it
/// answered. A 404 marks the event gone. On an event made elsewhere a 403 is
/// that event's lock and refuses its link alone.
pub(super) async fn send_patches<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    answer: &Answer,
    now: i64,
    counts: &mut Counts,
) -> Result<(), Ended> {
    for action in &answer.actions {
        let Action::Patch {
            subject,
            remote_id,
            fields,
            link,
            ..
        } = action
        else {
            continue;
        };
        let elsewhere = subject.starts_with(EVENT_PREFIX);
        may_ask(install, source, account)?;
        counts.requests += 1;
        let written = match source.calendar_patch(remote_id, fields, EXCHANGE).await {
            Ok(Some(body)) => {
                counts.sent += 1;
                let rows: Vec<_> = stored_row(remote_id, &body).into_iter().collect();
                let event = serde_json::from_str::<Value>(&body)
                    .ok()
                    .filter(|_| !elsewhere)
                    .and_then(|parsed| connector::remote_of(&parsed));
                write_checked(install, account, |conn| {
                    calendar_store::store_read_back(conn, account, &rows)?;
                    match &event {
                        Some(event) => agree_on_answer(conn, account, subject, event),
                        None => Ok(()),
                    }
                })
            }
            Ok(None) => write_checked(install, account, |conn| {
                calendar_store::mark_gone(conn, remote_id)
            }),
            Err(NetError::Http { status: 403, .. }) if !elsewhere => {
                return Err(write_refused(install));
            }
            Err(NetError::Http {
                status: 403 | 422,
                body,
            }) => {
                counts.refused += 1;
                let refused = refused_link(link, &body, now);
                write_checked(install, account, |conn| {
                    plan_links::put(conn, &refused).map_err(to_sql)
                })
            }
            Err(e) => return Err(Ended::Stopped(e.to_string())),
        };
        went(written)?;
    }
    Ok(())
}

/// Hold what the server answered to an entry's send as agreed, in the write
/// that stores the answer, while the link still waits on that send.
fn agree_on_answer(
    conn: &Connection,
    account: &str,
    subject: &str,
    event: &crate::net::exchange::RemoteEvent,
) -> rusqlite::Result<()> {
    let Some(stored) = plan_links::read(conn, INTERVALS, account, subject)? else {
        return Ok(());
    };
    if stored.state != LinkState::Unconfirmed || stored.remote_id.as_deref() != Some(&event.id) {
        return Ok(());
    }
    plan_links::put(conn, &crate::net::exchange::answered(&stored, event)).map_err(to_sql)
}

/// Delete each event by id, never a range. Gone already counts as done. On an
/// event made elsewhere a 403 drops the link, and the event is drawn again.
/// Answers whether the last deletion of a leaving exchange took the switch
/// off, which ends the pass.
pub(super) async fn send_deletes<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    answer: &Answer,
    counts: &mut Counts,
) -> Result<bool, Ended> {
    let mut left = false;
    for action in &answer.actions {
        let Action::Delete { subject, remote_id } = action else {
            continue;
        };
        let elsewhere = subject.starts_with(EVENT_PREFIX);
        let leaving = read(install, |conn| {
            Ok(plan_links::read(conn, INTERVALS, account, subject)?
                .is_some_and(|link| link.state == LinkState::Leaving))
        })
        .unwrap_or(false);
        may_ask(install, source, account)?;
        counts.requests += 1;
        let written = match source.calendar_delete(remote_id, EXCHANGE).await {
            Ok(_) if leaving => {
                counts.deleted += 1;
                write_checked(install, account, |conn| {
                    calendar_store::mark_gone(conn, remote_id)?;
                    plan_links::remove(conn, (INTERVALS, account, subject.as_str()))?;
                    left = plan_links::end_leaving_when_empty(conn, account)?;
                    Ok(())
                })
            }
            // One refused event keeps its link, and the status line counts it.
            Err(NetError::Http { status: 403, .. }) if leaving => {
                counts.refused += 1;
                write_checked(install, account, |conn| {
                    conn.execute(
                        "UPDATE plan_links SET reason = 'refused'
                         WHERE connector = ?1 AND account_ref = ?2 AND subject = ?3",
                        rusqlite::params![INTERVALS, account, subject],
                    )
                    .map(|_| ())
                })
            }
            Ok(_) => {
                counts.deleted += 1;
                write_checked(install, account, |conn| {
                    if elsewhere {
                        draw_again(conn, account, subject)?;
                    }
                    calendar_store::mark_gone(conn, remote_id)?;
                    if elsewhere {
                        plan_links::remove(conn, (INTERVALS, account, subject.as_str()))?;
                    }
                    Ok(())
                })
            }
            Err(NetError::Http { status: 403, .. }) if elsewhere => {
                counts.refused += 1;
                let written = write_checked(install, account, |conn| {
                    draw_again(conn, account, subject)?;
                    plan_links::remove(conn, (INTERVALS, account, subject.as_str()))
                });
                put_notice(install, settings_keys::PLAN_DELETE_REFUSED, Some("1"));
                written
            }
            Err(NetError::Http { status: 403, .. }) => return Err(write_refused(install)),
            Err(e) => return Err(Ended::Stopped(e.to_string())),
        };
        went(written)?;
        if left {
            return Ok(true);
        }
    }
    Ok(false)
}

/// One pairing the source refused for want of activity writing: the grant
/// says so, the panel says once that pairings stay in Veloq, and the pass
/// stops.
fn pairing_refused(install: u64) -> Ended {
    let lowered = crate::persistence::with_persistent_engine_for(install, |engine| {
        crate::persistence::recording_destination::lower_write_on(&engine.db, "ACTIVITY")
    });
    if !matches!(lowered, Some(Ok(()))) {
        log::warn!("veloqrs: [exchange] the refused activity writing did not store");
    }
    put_notice(install, settings_keys::PLAN_PAIRING_PERMISSION, Some("1"));
    Ended::WriteRefused
}

/// The event an activity's body says it is paired with, `None` for none.
fn paired_of(body: &str) -> Option<String> {
    let parsed = serde_json::from_str::<Value>(body).ok()?;
    match parsed.get("paired_event_id")? {
        Value::Number(id) => Some(id.to_string()).filter(|id| id != "0"),
        Value::String(id) => Some(id.clone()).filter(|id| !id.is_empty() && id != "0"),
        _ => None,
    }
}

/// What intervals.icu pairs the activity with now. `Ok(None)` when the
/// activity is gone there or the read failed in a way the next pass may not
/// share: nothing is judged.
async fn pairing_now<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    upstream: &str,
    counts: &mut Counts,
) -> Result<Option<Option<String>>, Ended> {
    may_ask(install, source, account)?;
    counts.requests += 1;
    match source.activity_body(upstream, EXCHANGE).await {
        Ok(body) => Ok(Some(paired_of(&body))),
        Err(e) if stops(&e) => Err(Ended::Stopped(e.to_string())),
        Err(e) => {
            log::info!("veloqrs: [exchange] the pairing of {upstream} was not read: {e}");
            Ok(None)
        }
    }
}

/// One pair, the athlete's act: read what is there first, set ours unless
/// another stands and ours does not replace it, read it back, and store what
/// the read back says. A set the server refuses is sent once: what was there
/// is stored and the ask answered.
async fn send_pairing<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    send: &PairAction,
    counts: &mut Counts,
) -> Result<(), Ended> {
    let PairAction::Send {
        activity_id,
        upstream,
        event,
        replaces,
        asked_at,
    } = send
    else {
        return Ok(());
    };
    let Ok(number) = event.parse::<i64>() else {
        log::warn!("veloqrs: [exchange] {activity_id} names an event that is not a number");
        return Ok(());
    };
    let settle = |there: Option<String>| {
        went(write_checked(install, account, |conn| {
            crate::persistence::plan_pairs::settle(
                conn,
                activity_id,
                there.as_deref(),
                Some(*asked_at),
            )
        }))
    };
    let Some(first) = pairing_now(install, source, account, upstream, counts).await? else {
        return Ok(());
    };
    if first.as_deref() == Some(event.as_str()) || (first.is_some() && !*replaces) {
        return settle(first);
    }
    may_ask(install, source, account)?;
    counts.requests += 1;
    match source
        .update_activity_paired(upstream, number, EXCHANGE)
        .await
    {
        Ok(()) => counts.sent += 1,
        Err(NetError::Http { status: 403, .. }) => return Err(pairing_refused(install)),
        Err(NetError::Http {
            status: 404 | 422,
            body,
        }) => {
            counts.refused += 1;
            log::info!(
                "veloqrs: [exchange] the pairing of {activity_id} was refused: {}",
                reason_of(&body)
            );
            return settle(first);
        }
        Err(e) if stops(&e) => return Err(Ended::Stopped(e.to_string())),
        Err(e) => {
            log::info!("veloqrs: [exchange] the pairing of {activity_id} waits: {e}");
            return Ok(());
        }
    }
    // Agreed only once it is read back. Killed before, the next pass reads
    // ours there first and sends nothing.
    match pairing_now(install, source, account, upstream, counts).await? {
        Some(back) => settle(back),
        None => Ok(()),
    }
}

/// The pairings the exchange owes, after the entries they name have gone:
/// what agrees is stored, what changed there and not here is taken, and the
/// rest is sent, a bounded number a pass.
pub(super) async fn send_pairings<S: SourceWrites>(
    install: u64,
    source: &S,
    account: &str,
    counts: &mut Counts,
) -> Result<(), Ended> {
    let (pairs, switch) = read(install, |conn| gather_pairs(conn, account))
        .ok_or_else(|| Ended::Stopped("the library is closed".into()))?;
    let held = read(install, |conn| {
        Ok(crate::persistence::recording_destination::activity_write_held_from(conn))
    })
    .flatten();
    let may_pair = held == Some(true) && source.writes().pairing;
    if may_pair {
        put_notice(install, settings_keys::PLAN_PAIRING_PERMISSION, None);
    }
    let answer = pairings_owed(&pairs, account, &switch, may_pair);
    for action in &answer.actions {
        match action {
            PairAction::Settle {
                activity_id,
                event,
                asked_at,
            } => went(write_checked(install, account, |conn| {
                crate::persistence::plan_pairs::settle(
                    conn,
                    activity_id,
                    event.as_deref(),
                    *asked_at,
                )
            }))?,
            PairAction::TakeTheirs {
                activity_id,
                agreed_event,
            } => went(write_checked(install, account, |conn| {
                crate::persistence::plan_pairs::take_theirs(conn, activity_id, agreed_event)
            }))?,
            PairAction::Send { .. } => {
                send_pairing(install, source, account, action, counts).await?
            }
        }
    }
    Ok(())
}
