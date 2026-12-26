//! Replaying a run's arrivals against the registry: the context captured from
//! the engine, and the hysteresis step that cuts the catalogue after each
//! arrival and records the lifecycle events it fires.

use super::*;

impl ReplayContext {
    pub(super) fn capture(
        engine: &PersistentEngine,
        run_pool: Option<&HashSet<String>>,
    ) -> SqlResult<Self> {
        let config = engine.section_config.clone();
        let (intent_grounds, intent_ids) = engine.durable_intent_rows();
        let sports = config.pool_sports.then(|| {
            engine
                .activity_metadata
                .iter()
                .map(|(id, metadata)| (id.clone(), metadata.sport_type.clone()))
                .collect()
        });
        let superseded_ids = engine.superseded_section_ids();
        // Every id a restore recorded stays out of an ordinary mint, even once
        // its ground has gone: a saved view or a link still names it.
        let kept_ids = crate::persistence::kept_ids::kept_ids(&engine.db)?.sections;
        let kept_lines = engine
            .sections
            .iter()
            .filter(|s| !s.is_user_defined && kept_ids.contains(&s.id))
            .map(|s| (s.id.clone(), s.polyline.clone()))
            .collect();
        let pool: BTreeSet<String> = engine.activity_metadata.keys().cloned().collect();
        let arrivable = match run_pool {
            Some(run_pool) => pool
                .iter()
                .filter(|id| run_pool.contains(*id))
                .cloned()
                .collect(),
            None => pool.clone(),
        };
        Ok(Self {
            config,
            intent_grounds,
            intent_ids,
            accepted_bounds: engine.accepted_section_bounds(),
            kept_ids,
            superseded_ids,
            kept_lines,
            pool,
            arrivable,
            sports,
        })
    }
}

impl ReplaySource<'_> {
    pub(super) fn replay<K: Ord>(
        identity: &mut SectionIdentity,
        replay: SectionReplay<K>,
        source: ReplaySource<'_>,
    ) -> ReplayApplied {
        let mut events: Vec<SectionLifecycleEvent> = Vec::new();
        // The apply this replay feeds writes the registry's view, so nothing
        // is owed once it commits.
        identity.owes_apply = false;
        if replay.steps.is_empty() {
            return ReplayApplied {
                visible: shown_sections(identity, &source.context.pool),
                events,
                raw: None,
                arrived: BTreeSet::new(),
                adoptions: BTreeMap::new(),
                ends: CutEnds::new(),
            };
        }
        // The records this run passed stand for the cuts it recomputed. An open
        // ingest explains every other cut from the run that last recomputed it.
        let mut cuts = identity
            .ingest
            .as_deref()
            .map(|ingest| ingest.cuts.clone())
            .unwrap_or_default();
        cuts.extend(cut_records_by_cut(source.boundary_records));
        let mut blocks: BTreeMap<K, Vec<FrequentSection>> = BTreeMap::new();
        let mut stepped = false;
        let mut arrived = BTreeSet::new();
        let mut adoptions = BTreeMap::new();
        let mut ends = CutEnds::new();
        for step in replay.steps {
            for (key, block) in step.changed {
                match block {
                    Some(sections) => {
                        blocks.insert(key, sections);
                    }
                    None => {
                        blocks.remove(&key);
                    }
                }
            }
            let raw: Vec<&FrequentSection> = blocks.values().flatten().collect();
            let arrivals = arrivals_of(&step.arrival, &source.context.arrivable, &identity.seen);
            if Self::step(
                identity,
                &source,
                &cuts,
                &raw,
                &step.arrival,
                &mut events,
                &mut adoptions,
                &mut ends,
            ) {
                stepped = true;
                arrived.extend(arrivals);
            }
        }
        if let Some(ingest) = identity.ingest.as_deref_mut() {
            let held: BTreeSet<&str> = blocks.values().flatten().map(|s| s.id.as_str()).collect();
            cuts.retain(|id, _| held.contains(id.as_str()));
            ingest.cuts = cuts;
        }
        // A registry seeded from a backup stays held through the whole replay,
        // so a ride it had counted that replays after a new one is not counted
        // again. Once a step has brought a ride of its own outside a download,
        // it is this library's registry.
        if stepped {
            identity.resumed = false;
        }

        ReplayApplied {
            visible: shown_sections(identity, &source.context.pool),
            events,
            raw: Some(blocks.into_values().flatten().collect()),
            arrived,
            adoptions,
            ends,
        }
    }

    /// One hysteresis step of a replay: the raw catalogue cut after `arrival`,
    /// its fired lifecycle events appended to `events` and the passes on each
    /// line of a told adoption kept in `adoptions`, a later step's for one
    /// section replacing an earlier's. False when the registry held instead of
    /// stepping.
    pub(super) fn step(
        identity: &mut SectionIdentity,
        source: &ReplaySource<'_>,
        cuts: &CutRecordsByCut,
        raw: &[&FrequentSection],
        arrival: &Arrival,
        events: &mut Vec<SectionLifecycleEvent>,
        adoptions: &mut BTreeMap<String, LineSupport>,
        ends: &mut CutEnds,
    ) -> bool {
        let ctx = source.context;
        if identity.resumed {
            // A registry seeded from a backup already counted every ride it
            // has seen, so a step that brings none of another is held: the
            // registry stays as the backup left it. So is one while a download
            // is still storing, which may yet bring back rides the backup
            // counted: letting go of those now would count each again when it
            // arrives. Once the download has ended, a step that brings a ride
            // of another lets go of what the restore never brought back, then
            // steps as any, with every ride held meanwhile arriving together.
            if arrivals_of(arrival, &ctx.arrivable, &identity.seen).is_empty()
                || identity.ingest.as_ref().is_some_and(|i| i.downloading)
            {
                return false;
            }
            purge_absent(identity, &ctx.pool);
        }
        let config = &ctx.config;
        let (intent_grounds, intent_ids) = (&ctx.intent_grounds, &ctx.intent_ids);

        // RELINQUISH: a row whose real id now belongs to a durable-intent DB row
        // has handed identity ownership to that row. Stop carrying it (and stop
        // debounce-dissolving it) so the registry and the spared DB row do not
        // both represent one ground.
        let relinquish: Vec<String> = identity
            .rows
            .iter()
            .filter(|(_, r)| intent_ids.contains(&r.real_id))
            .map(|(pid, _)| pid.clone())
            .collect();
        for pid in relinquish {
            identity.rows.remove(&pid);
            identity.graves.remove(&pid);
            identity.hysteresis.forget(&pid);
        }

        // A durable claim can also land on DEAD ground: the corridor
        // tombstoned, its payload moved to the graves, and the user then
        // claimed the ground with a custom or accepted row. Relinquish by
        // real id cannot reach it (the claim minted its own DB id), so sweep
        // by ground: any tombstone whose retained ground a durable-intent row
        // now owns is forgotten, grave included. Without this the grave pins
        // the dead id forever, and a later re-emergence would restore a
        // ground the DB row already represents, the same double-ownership
        // the live-row relinquish prevents.
        let claimed: Vec<String> = identity
            .hysteresis
            .tombstone_ids()
            .into_iter()
            .filter(|pid| {
                identity
                    .hysteresis
                    .tombstone_ground_of(pid)
                    .is_some_and(|g| ground_owned_by_intent(g, intent_grounds))
            })
            .collect();
        for pid in claimed {
            identity.graves.remove(&pid);
            identity.hysteresis.forget(&pid);
        }

        // SUPPRESS: drop any candidate whose ground a durable-intent row already
        // owns. The durable row represents that ground; a fresh auto section for
        // it is the collision. This is the custom-section rule generalised.
        let raw: Vec<&FrequentSection> = raw
            .iter()
            .copied()
            .filter(|s| {
                !s.is_user_defined
                    && !ground_owned_by_intent(&s.polyline, intent_grounds)
                    && !bbox_dominated(&s.polyline, &ctx.accepted_bounds)
            })
            .collect();

        // Step the pure hysteresis and learn which visible id each candidate
        // resolved to (carry/split/merge -> inherited id, new/restore -> fresh)
        // and whether the pure layer adopted the candidate's geometry.
        //
        // COMPETITION NOTE. A prior mid re-cut debounce competes in
        // `plan_identity` on the batch geometry it is re-cutting TO (its
        // pending target), not its frozen footprint: the FOLD-level fix the
        // [`MERGE_MUTUAL_FLOOR`] note points at. Two residual exposures, each
        // re-checked against the pure layer on 2026-08-31. CLOSED 2026-09-06:
        // the FIRST divergent step used to compete on the held footprint,
        // because a target is only written after the plan it would have fed.
        // The step now plans twice and competes a materially re-cutting prior
        // on the candidate the first pass matched it to. STILL OPEN: a
        // dissolve-pending prior with no re-cut behind it carries no target at
        // all, and seeding cannot reach it either, since it has no matched
        // candidate to seed from and its held footprint is the only geometry
        // it has, so it competes on its stale ground. ACCEPTED: a marginal
        // one-sided senior capture needs no debounce. [`MERGE_SIZE_RATIO`] at
        // 0.3 demotes a contained senior carrying under that share of the
        // candidate's metres out of the containment tier, so only a capture
        // above that share is still accepted; [`MERGE_MUTUAL_FLOOR`] stays at
        // 0.0 as the untargeted knob. The streaks are NOT an exposure. Since the two-streak ledger, a re-cut
        // debounce carries the dissolve streak through and a dissolve debounce
        // carries the re-cut streak through, so no capture erases the absence
        // evidence a rotation accumulated.
        let candidates: Vec<CandidateSection> = raw
            .iter()
            .map(|s| CandidateSection::from_section(s))
            .collect();
        // Whether a cut counted a ride: membership is the cut's verdict
        // wherever the cut looked, and the held line judges only what it never
        // saw.
        let judged = |cut: &FrequentSection, aid: &str| {
            cut_judged(source.metadata, config.pool_sports, cut, aid)
        };
        // The registry's half of the agreement floor. The pure layer adopts an
        // agreeing extent only while the passes hold; members are this side's
        // evidence, and a prior member the cut left out would leave the section
        // silently on adoption. Reporting the loss makes it a debounced re-cut
        // the ledger narrates instead.
        let rows = &identity.rows;
        let members_shed = |pid: &str, j: usize| -> (usize, usize) {
            let Some(row) = rows.get(pid) else {
                return (0, 0);
            };
            let cand = raw[j];
            let shed = row
                .section
                .activity_ids
                .iter()
                .filter(|aid| !cand.activity_ids.contains(aid) && judged(cand, aid))
                .count();
            (shed, row.section.activity_ids.len())
        };
        let loses_a_member = |pid: &str, j: usize| -> bool { members_shed(pid, j).0 > 0 };
        // The share of the held section's rides a longer cut leaves off, which
        // decides whether that cut is the section re-drawn or ground of its own.
        let shed_share = |pid: &str, j: usize| -> f64 {
            let (shed, held) = members_shed(pid, j);
            if held == 0 {
                0.0
            } else {
                shed as f64 / held as f64
            }
        };
        // What arrived this step. A change that fires now was around these
        // and around whatever arrived while it was pending.
        let arrivals = arrivals_of(arrival, &ctx.arrivable, &identity.seen);
        // The arrivals' tracks are never held together: each reader walks
        // them a chunk at a time and keeps only what it asks of them, so a
        // step over a whole library holds one chunk and not the library.
        let arrival_ids: Vec<&str> = arrivals.iter().map(String::as_str).collect();
        // The step stands for its arrivals one after another in date order,
        // so a change counts every arrival from the first one that rode the
        // ground it moves: one sync per ride would have shown it after each
        // of them. A re-cut is ridden by the members its new cut counted. A
        // retirement is ridden by the members of the cut that took its
        // ground and by any arrival whose track passes the held line, since
        // ground the batch no longer cuts has no cut to count it. A change
        // no arrival rode counts the step alone.
        let ordered = arrival_order(source.conn, &arrivals);
        let rank: HashMap<&str, usize> =
            ordered.iter().enumerate().map(|(i, id)| (*id, i)).collect();
        let first_member = |cut: &FrequentSection| {
            cut.activity_ids
                .iter()
                .filter_map(|aid| rank.get(aid.as_str()).copied())
                .min()
        };
        let first_on_line = |line: &[GpsPoint]| {
            let line = tracematch::PreparedLine::new(line, config)?;
            let mut before = 0;
            let mut first = None;
            read_arrival_chunks(source.conn, &ordered, |ids, tracks| {
                first = ids
                    .iter()
                    .position(|aid| {
                        tracks
                            .get(*aid)
                            .is_some_and(|track| !line.portions(aid, track).is_empty())
                    })
                    .map(|at| before + at);
                before += ids.len();
                if first.is_some() {
                    ControlFlow::Break(())
                } else {
                    ControlFlow::Continue(())
                }
            });
            first
        };
        let credit = |pid: &str, change: PendingChange<'_>| -> u32 {
            let first = match change {
                PendingChange::Recut(j) => first_member(raw[j]),
                PendingChange::Retire { survivor, .. } => {
                    let held = rows.get(pid).map(|r| r.section.polyline.as_slice());
                    let by_cut = raw
                        .iter()
                        .enumerate()
                        .filter(|(j, cut)| {
                            survivor == Some(*j)
                                || held.is_some_and(|g| shares_ground(g, &cut.polyline))
                        })
                        .filter_map(|(_, cut)| first_member(cut))
                        .min();
                    // No arrival comes before the first, so the tracks are
                    // matched only when the cut did not count it.
                    match by_cut {
                        Some(0) => Some(0),
                        _ => by_cut.into_iter().chain(held.and_then(first_on_line)).min(),
                    }
                }
            };
            first.map_or(1, |i| u32::try_from(ordered.len() - i).unwrap_or(u32::MAX))
        };
        // Tombstones age on arrivals, so a re-detect with none behind it
        // debounces without ageing them.
        let retired_at: BTreeMap<String, u64> = identity
            .hysteresis
            .tombstone_ids()
            .into_iter()
            .filter_map(|pid| {
                let at = identity.hysteresis.tombstone_retired_at(&pid)?;
                Some((pid, at))
            })
            .collect();
        let (out, resolutions) = if arrivals.is_empty() {
            identity
                .hysteresis
                .rerun_assign_shedding(&candidates, &loses_a_member, &shed_share)
        } else {
            identity.hysteresis.step_assign_shedding(
                &candidates,
                &loses_a_member,
                &shed_share,
                &credit,
            )
        };
        // The seen set after this step: what the pool still holds of the
        // seen set before it, and this step's arrivals.
        let now_seen: BTreeSet<String> = identity
            .seen
            .intersection(&ctx.pool)
            .chain(&arrivals)
            .cloned()
            .collect();
        // The arrivals that rode each set of lines, every set answered in
        // one walk of the tracks.
        let riders_each = |sets: &[Vec<&[GpsPoint]>]| -> Vec<BTreeSet<String>> {
            let prepared: Vec<Vec<tracematch::PreparedLine>> = sets
                .iter()
                .map(|lines| {
                    lines
                        .iter()
                        .filter_map(|line| tracematch::PreparedLine::new(line, config))
                        .collect()
                })
                .collect();
            let mut rode = vec![BTreeSet::new(); sets.len()];
            read_arrival_chunks(source.conn, &arrival_ids, |_, tracks| {
                for (aid, track) in tracks {
                    for (set, rode) in prepared.iter().zip(&mut rode) {
                        if set.iter().any(|line| !line.portions(aid, track).is_empty()) {
                            rode.insert(aid.clone());
                        }
                    }
                }
                ControlFlow::Continue(())
            });
            rode
        };
        let riders = |lines: &[&[GpsPoint]]| -> BTreeSet<String> {
            riders_each(&[lines.to_vec()]).pop().unwrap_or_default()
        };
        // Each candidate's pure id with the detector's id for its cut, which
        // is what the boundary records name.
        let cut_ids: BTreeMap<String, String> = resolutions
            .iter()
            .zip(&raw)
            .map(|(res, cut)| (res.id.clone(), cut.id.clone()))
            .collect();
        let pid_of_cut: BTreeMap<&str, &str> = cut_ids
            .iter()
            .map(|(pid, cut_id)| (cut_id.as_str(), pid.as_str()))
            .collect();
        let cut_records_of = |pid: &str, rows: &BTreeMap<String, IdentityRow>| {
            let real_id_of = |cut_id: &str| {
                let row = rows.get(*pid_of_cut.get(cut_id)?)?;
                Some(row.real_id.clone())
            };
            cut_ids
                .get(pid)
                .map(|cut_id| cut_records(cuts, cut_id, &real_id_of))
                .unwrap_or_default()
        };

        // Reconcile the payload map to the pure layer's post-step visible set.
        let old_rows = std::mem::take(&mut identity.rows);
        let old_graves = std::mem::take(&mut identity.graves);
        // Pure id -> real id of every pre-step visible row, captured before
        // the reconcile consumes the map: the emitter translates fired
        // retirements and re-cuts (which name pre-step pure ids) through it.
        let old_sections: BTreeMap<String, Arc<FrequentSection>> = old_rows
            .iter()
            .map(|(pid, r)| (pid.clone(), r.section.clone()))
            .collect();
        let old_real: BTreeMap<String, String> = old_rows
            .iter()
            .map(|(pid, r)| (pid.clone(), r.real_id.clone()))
            .collect();
        // How the catalogue showed each section before the open ingest, which
        // its provisional runs have since rewritten.
        let shown_before: Option<BTreeMap<String, ShownBefore>> =
            identity.ingest.as_deref().and_then(|i| i.shown.clone());
        let shown_before = shown_before.as_ref();
        // What each pre-step row was shown as, for a retirement whose catalogue
        // row is no longer there to read.
        let old_shown: BTreeMap<String, (Option<String>, f64)> = old_rows
            .iter()
            .map(|(pid, r)| {
                (
                    pid.clone(),
                    (r.section.name.clone(), r.section.distance_meters),
                )
            })
            .collect();
        let mut new_rows: BTreeMap<String, IdentityRow> = BTreeMap::new();
        // The rows that fold the arrivals in, and the cut that judged each,
        // folded in one walk of the tracks once the rows stand.
        let mut folds: Vec<(String, Option<&FrequentSection>)> = Vec::new();

        // Candidates: the pure layer's per-candidate fate drives the branch, so
        // the registry mirrors what the pure layer decided rather than
        // re-deriving carry/restore/mint from its own map membership. A frozen
        // carry keeps the prior payload and folds new activities; an adopted
        // carry mirrors the pure layer's held ground by taking the batch payload
        // wholesale under the carried identity; a restore re-uses the grave's
        // real id; a mint takes a fresh one.
        //
        // The fate and the registry mirror must agree: a carry names a live row,
        // a restore names a grave (or, on a same-step dissolve-and-re-form
        // bounce, the still-live row), a mint names neither. The pure-side
        // `fate_membership_property` proves the fates are membership-honest, so a
        // disagreement here is a mirror desync (a dropped grave from a corrupt
        // identity blob is the known one). Loud in tests via
        // `debug_assert`, degraded to a safe mint in release so a corrupt blob
        // re-mints a fresh id rather than bricking the engine.
        for (j, section) in raw.into_iter().enumerate() {
            let pid = resolutions[j].id.clone();
            let membership_ok = match resolutions[j].fate {
                CandidateFate::CarriedFrozen | CandidateFate::CarriedAdopted => {
                    old_rows.contains_key(&pid)
                }
                // A restore normally names a grave. It names a still-live row
                // when the sustained dissolve fired and the ground re-formed
                // within the SAME step (the pure layer tombstones mid-step and
                // the mint pass matches that fresh tombstone) - the row
                // bounces without ever leaving the registry.
                CandidateFate::Restored => {
                    old_graves.contains_key(&pid) || old_rows.contains_key(&pid)
                }
                CandidateFate::Minted => {
                    !old_rows.contains_key(&pid) && !old_graves.contains_key(&pid)
                }
            };
            debug_assert!(
                membership_ok,
                "identity fate {:?} for {pid} disagrees with the registry mirror",
                resolutions[j].fate
            );

            let cut = section;
            // Moved into whichever branch consumes it (adopt, restore, or the
            // mint fallback); a divergence leaves it for the fallback.
            let mut payload = Some(section);
            let carried = match resolutions[j].fate {
                CandidateFate::CarriedFrozen => old_rows.get(&pid).cloned().inspect(|_| {
                    folds.push((pid.clone(), Some(cut)));
                }),
                CandidateFate::CarriedAdopted => old_rows.get(&pid).cloned().map(|mut row| {
                    // The batch's polyline, portions, and consensus family are
                    // one coherent unit, so adoption is wholesale; identity
                    // fields carry, and prior members the non-monotone batch
                    // re-clustering dropped are grafted back against the NEW
                    // geometry so membership stays monotone across the adopt.
                    let prior = std::mem::replace(
                        &mut row.section,
                        Arc::new(payload.take().unwrap().clone()),
                    );
                    let adopted = Arc::make_mut(&mut row.section);
                    adopted.id = row.real_id.clone();
                    adopted.name = prior.name.clone();
                    adopted.created_at = prior.created_at.clone();
                    adopted.version = prior.version;
                    adopted.updated_at = prior.updated_at.clone();
                    // The sport is derived from the ground: pooled detection
                    // labels a cut by the traffic that runs it, so an adopted
                    // carry takes the cut's label and two libraries with the
                    // same ground agree whichever sport arrived first. A
                    // frozen carry keeps the prior payload, label included.
                    graft_prior_members(
                        source.conn,
                        Arc::make_mut(&mut row.section),
                        cut,
                        &prior,
                        &judged,
                        config,
                    );
                    // An adopted carry keeps learning new traffic exactly as a
                    // frozen one does: the batch candidate only carries its own
                    // sport's members, but a new activity of another sport on
                    // the same ground must still join the row this step, or the
                    // cross-sport merge's majority pick hands the corridor to a
                    // freshly minted id and identity breaks on a sport addition.
                    folds.push((pid.clone(), Some(cut)));
                    row
                }),
                // The ground re-emerged; adopt the batch geometry and members
                // but keep the OLD real id and birth date (comes back as
                // itself). The prior is the grave, or the live row on a
                // same-step bounce.
                CandidateFate::Restored => old_graves
                    .get(&pid)
                    .cloned()
                    .or_else(|| old_rows.get(&pid).cloned().map(GraveRow::from))
                    .map(|grave| grave.restore(payload.take().unwrap().clone())),
                CandidateFate::Minted => None,
            };

            let row = carried.unwrap_or_else(|| {
                let mut section = payload.take().expect("payload consumed once").clone();
                // Every id the database holds or has held, the rows the
                // view hides (disabled, superseded, accepted) and the
                // retired included: a mint must never land on one of them.
                // The stored ones are looked up by the id tried, since a scan
                // of them all costs a step for every section ever held.
                let mut taken: BTreeSet<String> = ctx.kept_ids.clone();
                taken.extend(
                    source
                        .section_ids
                        .iter()
                        .filter(|id| !ctx.superseded_ids.contains(*id))
                        .cloned(),
                );
                taken.extend(new_rows.values().map(|r| r.real_id.clone()));
                taken.extend(old_rows.values().map(|r| r.real_id.clone()));
                taken.extend(old_graves.values().map(|r| r.real_id.clone()));
                taken.extend(identity.graves.values().map(|r| r.real_id.clone()));
                let held: BTreeSet<&str> = new_rows
                    .values()
                    .chain(old_rows.values())
                    .map(|r| r.real_id.as_str())
                    .chain(old_graves.values().map(|g| g.real_id.as_str()))
                    .chain(identity.graves.values().map(|g| g.real_id.as_str()))
                    .chain(identity.rows.values().map(|r| r.real_id.as_str()))
                    .collect();
                let real_id =
                    kept_id_on(&section.polyline, &ctx.kept_lines, &held).unwrap_or_else(|| {
                        mint_content_id(
                            &section.polyline,
                            |id| {
                                taken.contains(id)
                                    || (!ctx.superseded_ids.contains(id)
                                        && section_id_stored(source.conn, id))
                            },
                            &mut identity.mint_seq,
                        )
                    });
                section.id = real_id.clone();
                // Birth is stamped on the payload at mint so it rides the
                // registry blob and the graves: created_at then survives
                // carries, dissolves, and restores instead of re-stamping at
                // every save.
                section.created_at = Some(super::super::stamp_now());
                IdentityRow {
                    real_id,
                    section: Arc::new(section),
                }
            });
            new_rows.insert(pid, row);
        }

        // Pending-frozen visible ids (a debounced dissolve or re-cut with no
        // candidate this step): keep the prior payload, still folding new
        // activities into it so a held section stays live. No cut drew this
        // ground, so its held line is the only judge there is.
        for pid in identity.hysteresis.visible_ids() {
            if new_rows.contains_key(&pid) {
                continue;
            }
            if let Some(row) = old_rows.get(&pid).cloned() {
                folds.push((pid.clone(), None));
                new_rows.insert(pid, row);
            }
        }
        // Each chunk of tracks folds into every row that takes arrivals
        // before the next is read, in arrival id order, so a row gains its
        // members in the order a whole-library fold pushed them.
        if !folds.is_empty() {
            read_arrival_chunks(source.conn, &arrival_ids, |_, tracks| {
                for (pid, cut) in &folds {
                    if let Some(row) = new_rows.get_mut(pid) {
                        fold_new_activities(&mut row.section, *cut, &judged, tracks, config);
                    }
                }
                ControlFlow::Continue(())
            });
        }

        let split_parent_ids: BTreeSet<&str> = resolutions
            .iter()
            .filter_map(|resolution| resolution.split_from.as_deref())
            .collect();
        let old_parent_lines: BTreeMap<String, Vec<GpsPoint>> = old_rows
            .iter()
            .filter(|(pid, _)| split_parent_ids.contains(pid.as_str()))
            .map(|(pid, row)| (pid.clone(), row.section.polyline.clone()))
            .collect();

        // The line a row held before the step and the cut it holds after,
        // which is the ground a change to it moved.
        let row_lines = |pid: Option<&str>| -> Vec<&[GpsPoint]> {
            let Some(pid) = pid else {
                return Vec::new();
            };
            old_sections
                .get(pid)
                .map(|s| s.polyline.as_slice())
                .into_iter()
                .chain(new_rows.get(pid).map(|r| r.section.polyline.as_slice()))
                .collect()
        };

        // Newly tombstoned ids (a sustained dissolve fired this step): move their
        // identity into the graves so a later re-emergence restores the real id.
        let retired = old_rows
            .into_iter()
            .map(|(pid, row)| (pid, GraveRow::from(row)));
        for (pid, grave) in retired.chain(old_graves) {
            if new_rows.contains_key(&pid) {
                continue;
            }
            if identity.hysteresis.is_tombstoned(&pid) {
                identity.graves.insert(pid, grave);
            }
        }

        // THE EMITTER: one place turns the step's fired changes into durable
        // lifecycle events, keyed by real id. Debounced-but-unfired changes
        // emit nothing (the view has not moved); agreement refinements emit
        // nothing (no visible change to narrate). Reasons and era snapshots
        // are taken at fire time: what was true when the change became
        // visible, not when its streak began.
        // Same-step bounces: restored pids that were still live rows (only a
        // pre-step row appears in old_real; a grave never does). The section
        // visibly never left, so neither the fired dissolve nor the restore
        // is narrated - like an adopted carry, there is no event.
        let bounced: BTreeSet<&String> = resolutions
            .iter()
            .filter(|r| r.fate == CandidateFate::Restored && old_real.contains_key(&r.id))
            .map(|r| &r.id)
            .collect();
        // Split lineage, aggregated parent-side so history reads "split into
        // X and Y": parent real id -> freshly minted sibling real ids.
        let mut split_children: BTreeMap<String, Vec<String>> = BTreeMap::new();
        // The arrivals that rode a row's ground, with any that arrived while
        // its change was pending. A ride elsewhere is never listed.
        let riders_on = |pid: &str| -> Vec<String> {
            let mut around = identity.around.get(pid).cloned().unwrap_or_default();
            around.extend(riders(&row_lines(Some(pid))));
            around.into_iter().collect()
        };
        // The passes on each line of a change that moved `pid`'s line to
        // `after`, counted against the line a reader compares it with, and the
        // confirmations a fired re-cut waited for. A change that is shown
        // quietly reads no track and counts nothing when `told_only`; a split
        // is always told.
        let support_of = |real_id: &str, pid: &str, after: &[GpsPoint], told_only: bool| {
            let old = old_sections.get(pid)?;
            let reference = if told_only {
                line_support::told_against(source.conn, real_id, &old.polyline, after)?
            } else {
                super::super::changes::told_line_on(source.conn, real_id)
                    .unwrap_or_else(|| old.polyline.clone())
            };
            let passes = old.activity_portions.iter().chain(
                new_rows
                    .get(pid)
                    .into_iter()
                    .flat_map(|row| row.section.activity_portions.iter()),
            );
            let (new_line, old_line) =
                line_support::count_passes(source.conn, &reference, after, passes);
            let confirmations = out
                .recut_ids
                .iter()
                .position(|id| id == pid)
                .and_then(|at| out.recut_confirmations.get(at))
                .copied();
            Some(LineSupport {
                new_line,
                old_line,
                confirmations,
            })
        };
        // Each shown section keeps the records of the cut it now stands on, so
        // the page can say why its ends stop where they do.
        for res in &resolutions {
            let Some(row) = new_rows.get(&res.id) else {
                continue;
            };
            let cut = cut_records_of(&res.id, &new_rows);
            if !cut.reasons.is_empty() {
                ends.insert(row.real_id.clone(), cut.reasons);
            }
        }
        for res in &resolutions {
            let Some(row) = new_rows.get(&res.id) else {
                continue;
            };
            match res.fate {
                CandidateFate::Minted => {
                    // A split loser records its parent and a discriminator the
                    // read path renders in-locale: a cardinal when the two
                    // pieces separate cleanly, else its ordinal among the
                    // parent's siblings (the parent piece itself is 1).
                    let cut = cut_records_of(&res.id, &new_rows);
                    let split = res.split_from.as_ref().and_then(|ppid| {
                        let parent_real = old_real.get(ppid)?;
                        let siblings = split_children.entry(parent_real.clone()).or_default();
                        siblings.push(row.real_id.clone());
                        let discriminator = new_rows
                            .get(ppid)
                            .and_then(|p| {
                                tracematch::sections::split_direction(
                                    &p.section.polyline,
                                    &row.section.polyline,
                                )
                            })
                            .map(str::to_string)
                            .unwrap_or_else(|| (siblings.len() + 1).to_string());
                        let mut details = serde_json::Map::new();
                        details.insert("split_from".into(), serde_json::json!(parent_real));
                        details.insert("discriminator".into(), serde_json::json!(discriminator));
                        let mut lines: Vec<&[GpsPoint]> = vec![row.section.polyline.as_slice()];
                        lines.extend(old_sections.get(ppid).map(|s| s.polyline.as_slice()));
                        let around: Vec<String> = riders(&lines).into_iter().collect();
                        attribute(&mut details, &around, &cut);
                        Some(details)
                    });
                    let details = split
                        .or_else(|| {
                            let mut details = serde_json::Map::new();
                            let around = riders_on(&res.id);
                            attribute(&mut details, &around, &cut);
                            (!details.is_empty()).then_some(details)
                        })
                        .map(|details| serde_json::Value::Object(details).to_string());
                    events.push(SectionLifecycleEvent {
                        real_id: row.real_id.clone(),
                        kind: "formed",
                        details,
                        geometry: Some(row.section.polyline.clone()),
                        reference: reference_of(&row.section),
                        away_steps: None,
                    });
                }
                CandidateFate::Restored => {
                    if !bounced.contains(&res.id) {
                        let around = riders_on(&res.id);
                        let mut details = serde_json::Map::new();
                        attribute(&mut details, &around, &CutRecords::default());
                        let away_steps = retired_at
                            .get(&res.id)
                            .map(|at| identity.hysteresis.steps().saturating_sub(*at));
                        events.push(SectionLifecycleEvent {
                            real_id: row.real_id.clone(),
                            kind: "restored",
                            details: (!details.is_empty())
                                .then(|| serde_json::Value::Object(details).to_string()),
                            geometry: Some(row.section.polyline.clone()),
                            reference: reference_of(&row.section),
                            away_steps,
                        });
                    }
                }
                CandidateFate::CarriedAdopted | CandidateFate::CarriedFrozen => {}
            }
        }
        let mut split_recut: BTreeSet<String> = BTreeSet::new();
        for (parent_real, siblings) in split_children {
            let parent_pid = old_real
                .iter()
                .find(|(_, real)| *real == &parent_real)
                .map(|(pid, _)| pid);
            let parent_line = parent_pid
                .and_then(|pid| old_parent_lines.get(pid))
                .map(Vec::as_slice);
            let mut pieces = siblings.clone();
            if parent_pid
                .and_then(|pid| new_rows.get(pid))
                .is_some_and(|row| row.real_id == parent_real)
            {
                pieces.push(parent_real.clone());
            }
            let progress = |id: &String| {
                parent_line.and_then(|line| {
                    new_rows
                        .values()
                        .find(|row| &row.real_id == id)
                        .and_then(|row| split_piece_progress(line, &row.section.polyline))
                })
            };
            pieces.sort_by(|a, b| match (progress(a), progress(b)) {
                (Some(x), Some(y)) => x.total_cmp(&y).then_with(|| a.cmp(b)),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => a.cmp(b),
            });
            for (index, child) in pieces.iter().enumerate() {
                if child == &parent_real {
                    continue;
                }
                if let Some(event) = events
                    .iter_mut()
                    .find(|event| event.kind == "formed" && &event.real_id == child)
                    && let Some(details) = event
                        .details
                        .as_deref()
                        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                {
                    let mut details = details.as_object().cloned().unwrap_or_default();
                    details.insert("line_order".into(), serde_json::json!(index + 1));
                    event.details = Some(serde_json::Value::Object(details).to_string());
                }
            }
            let ordered_siblings: Vec<String> =
                pieces.into_iter().filter(|id| id != &parent_real).collect();
            let mut details = era_snapshot(source.conn, shown_before, &parent_real);
            details.insert("siblings".into(), serde_json::json!(ordered_siblings));
            let parent = new_rows.iter().find(|(_, r)| r.real_id == parent_real);
            let cut = parent
                .map(|(pid, _)| cut_records_of(pid, &new_rows))
                .unwrap_or_default();
            let lines = row_lines(parent.map(|(pid, _)| pid.as_str()));
            let around: Vec<String> = riders(&lines).into_iter().collect();
            attribute(&mut details, &around, &cut);
            // A parent shortened by the same step carries its new line on the
            // split row, so the step writes one parent row, not a split and a
            // re-cut.
            let shortened =
                parent
                    .filter(|(pid, _)| out.recut_ids.contains(*pid))
                    .map(|(pid, row)| {
                        split_recut.insert(pid.clone());
                        (row.section.polyline.clone(), reference_of(&row.section))
                    });
            let (geometry, reference) = match shortened {
                Some((line, reference)) => (Some(line), reference),
                None => (None, None),
            };
            if let (Some(line), Some((pid, _))) = (&geometry, parent)
                && let Some(support) = support_of(&parent_real, pid, line, false)
            {
                support.write_into(&mut details);
            }
            events.push(SectionLifecycleEvent {
                real_id: parent_real,
                kind: "split",
                details: Some(serde_json::Value::Object(details).to_string()),
                geometry,
                reference,
                away_steps: None,
            });
        }
        for pid in &out.recut_ids {
            if split_recut.contains(pid) {
                continue;
            }
            let (Some(real_id), Some(row)) = (old_real.get(pid), new_rows.get(pid)) else {
                continue;
            };
            let mut details = era_snapshot(source.conn, shown_before, real_id);
            let mut around = identity.around.get(pid).cloned().unwrap_or_default();
            around.extend(riders(&row_lines(Some(pid))));
            let around: Vec<String> = around.into_iter().collect();
            attribute(&mut details, &around, &cut_records_of(pid, &new_rows));
            if let Some(support) = support_of(real_id, pid, &row.section.polyline, true) {
                support.write_into(&mut details);
            }
            events.push(SectionLifecycleEvent {
                real_id: real_id.clone(),
                kind: "recut",
                details: Some(serde_json::Value::Object(details).to_string()),
                geometry: Some(row.section.polyline.clone()),
                reference: reference_of(&row.section),
                away_steps: None,
            });
        }
        // An adoption fires no event: the save writes its row from the line
        // the table held, so what it counts is handed over by real id.
        for res in &resolutions {
            if res.fate != CandidateFate::CarriedAdopted || out.recut_ids.contains(&res.id) {
                continue;
            }
            let (Some(real_id), Some(row), Some(old)) = (
                old_real.get(&res.id),
                new_rows.get(&res.id),
                old_sections.get(&res.id),
            ) else {
                continue;
            };
            if old.polyline == row.section.polyline {
                continue;
            }
            match support_of(real_id, &res.id, &row.section.polyline, true) {
                Some(support) => adoptions.insert(real_id.clone(), support),
                None => adoptions.remove(real_id),
            };
        }
        for retirement in &out.retired {
            if bounced.contains(&retirement.id) {
                continue;
            }
            let Some(real_id) = old_real.get(&retirement.id) else {
                continue;
            };
            let mut details = era_snapshot(source.conn, shown_before, real_id);
            retirement_snapshot(source.conn, shown_before, real_id, &mut details);
            if let Some((name, distance)) = old_shown.get(&retirement.id) {
                if let Some(name) = name {
                    details
                        .entry("name")
                        .or_insert_with(|| serde_json::json!(name));
                }
                if *distance > 0.0 {
                    details
                        .entry("distance_meters")
                        .or_insert_with(|| serde_json::json!(distance));
                }
            }
            let mut lines = row_lines(Some(&retirement.id));
            if let tracematch::RetireReason::MergedInto { id } = &retirement.reason {
                lines.extend(row_lines(Some(id)));
            }
            let mut around = identity
                .around
                .get(&retirement.id)
                .cloned()
                .unwrap_or_default();
            around.extend(riders(&lines));
            let around: Vec<String> = around.into_iter().collect();
            attribute(&mut details, &around, &CutRecords::default());
            let kind = match &retirement.reason {
                tracematch::RetireReason::Dissolved => "dissolved",
                tracematch::RetireReason::MergedInto { id } => {
                    if let Some(winner) = old_real.get(id) {
                        details.insert("into".into(), serde_json::json!(winner));
                    }
                    "merged"
                }
            };
            events.push(SectionLifecycleEvent {
                real_id: real_id.clone(),
                kind,
                details: Some(serde_json::Value::Object(details).to_string()),
                geometry: None,
                reference: None,
                away_steps: None,
            });
        }

        // The ledger follows the debounce: every id still pending gains this
        // step's arrivals, every other id's accumulation is over.
        let pending = identity.hysteresis.pending_ids();
        identity.around.retain(|pid, _| pending.contains(pid));
        let pending: Vec<String> = pending.into_iter().collect();
        let rode = riders_each(
            &pending
                .iter()
                .map(|pid| row_lines(Some(pid.as_str())))
                .collect::<Vec<_>>(),
        );
        for (pid, rode) in pending.into_iter().zip(rode) {
            identity.around.entry(pid).or_default().extend(rode);
        }

        // Pooled detection labels a cut by the sport its members do. The
        // same rule runs over every carried row here, so the heading is a
        // function of the members and not of which sport arrived first.
        if let Some(sports) = &ctx.sports {
            relabel_by_member_sport(&mut new_rows, sports);
        }
        // A section that stood before the step and leaves it on another
        // sport says so, with both sports, whether a re-cut or the relabel
        // moved it. A section born this step is born with its sport.
        for (pid, row) in &new_rows {
            let (Some(real_id), Some(old)) = (old_real.get(pid), old_sections.get(pid)) else {
                continue;
            };
            if &row.real_id != real_id || old.sport_type == row.section.sport_type {
                continue;
            }
            let details = serde_json::json!({
                "from_sport": old.sport_type,
                "to_sport": row.section.sport_type,
            });
            events.push(SectionLifecycleEvent {
                real_id: real_id.clone(),
                kind: super::super::history::KIND_SPORT_CHANGED,
                details: Some(details.to_string()),
                geometry: None,
                reference: None,
                away_steps: None,
            });
        }

        identity.rows = new_rows;
        identity.seen = now_seen;
        true
    }
}

/// A step's arrivals in the order the debounce counts them: by start date,
/// then by id, with an activity the store holds no date for after every
/// dated one.
fn arrival_order<'a>(conn: &Connection, arrivals: &'a BTreeSet<String>) -> Vec<&'a str> {
    if arrivals.len() < 2 {
        return arrivals.iter().map(String::as_str).collect();
    }
    let mut stmt = conn
        .prepare_cached("SELECT start_date FROM activities WHERE id = ?1")
        .ok();
    let mut dated: Vec<(Option<i64>, &str)> = arrivals
        .iter()
        .map(|id| {
            let date = stmt.as_mut().and_then(|stmt| {
                stmt.query_row([id], |row| row.get::<_, Option<i64>>(0))
                    .ok()
                    .flatten()
            });
            (date, id.as_str())
        })
        .collect();
    dated.sort_by_key(|&(date, id)| (date.is_none(), date, id));
    dated.into_iter().map(|(_, id)| id).collect()
}
