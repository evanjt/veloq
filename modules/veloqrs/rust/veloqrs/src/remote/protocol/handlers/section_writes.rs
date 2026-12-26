use super::*;

pub(in crate::remote::protocol) fn section_set_lift(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionLiftAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.set_section_is_lift(&ask.id, ask.is_lift)?;
    let summary = if ask.is_lift {
        format!("Marked section {shown} as a lift")
    } else {
        format!("Unmarked section {shown} as a lift")
    };
    done("sections", ask.id, summary, Undo::not_kept())
}

pub(in crate::remote::protocol) fn section_accept(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.accept_section(&ask.id)?;
    done(
        "sections",
        ask.id,
        format!("Accepted section {shown}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn section_accept_many(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionIdsAsk = params(ask)?;
    let ids = engine.accept_sections(&ask.ids)?;
    sections_accepted(ids)
}

pub(in crate::remote::protocol) fn section_accept_all(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let ids = engine.accept_all_sections_listed()?;
    sections_accepted(ids)
}

/// The answer to a write that accepted these sections.
pub(in crate::remote::protocol) fn sections_accepted(ids: Vec<String>) -> Result<Written, String> {
    let summary = match ids.len() {
        1 => "Accepted 1 section".to_owned(),
        count => format!("Accepted {count} sections"),
    };
    Ok(Written {
        result: to_result(&FfiLinkSectionsAccepted { ok: true, ids })?,
        moved: "sections",
        target_id: String::new(),
        summary,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn section_unaccept(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionIdsAsk = params(ask)?;
    engine.unaccept_sections(&ask.ids)?;
    let summary = match ask.ids.len() {
        1 => "Took back the acceptance of 1 section".to_owned(),
        count => format!("Took back the acceptance of {count} sections"),
    };
    done("sections", String::new(), summary, Undo::not_kept())
}

pub(in crate::remote::protocol) fn section_enable(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.enable_section(&ask.id)?;
    done(
        "sections",
        ask.id,
        format!("Enabled section {shown}"),
        Undo::not_kept(),
    )
}

/// A hidden custom section is counted as removed and the link has no way to
/// bring it back that deletes it, so hiding one is refused. Delete is the
/// removal a custom section has.
pub(in crate::remote::protocol) fn refuse_hiding_custom(
    engine: &crate::persistence::PersistentEngine,
    ids: &[String],
) -> Result<(), String> {
    use rusqlite::OptionalExtension;
    for id in ids {
        let custom: Option<bool> = engine
            .db
            .query_row(
                "SELECT section_type = 'custom' FROM sections WHERE id = ?",
                [id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to read the section type: {e}"))?;
        if custom == Some(true) {
            return Err(format!(
                "Section {id} was made by you, so it can be deleted but not disabled"
            ));
        }
    }
    Ok(())
}

pub(in crate::remote::protocol) fn section_disable(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    refuse_hiding_custom(engine, std::slice::from_ref(&ask.id))?;
    let shown = section_label(engine, &ask.id);
    engine.disable_section(&ask.id)?;
    done(
        "sections",
        ask.id,
        format!("Disabled section {shown}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn section_set_enabled_many(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionIdsEnabledAsk = params(ask)?;
    if !ask.enabled {
        refuse_hiding_custom(engine, &ask.ids)?;
    }
    engine.set_sections_enabled(&ask.ids, ask.enabled)?;
    let verb = if ask.enabled { "Enabled" } else { "Disabled" };
    let summary = match ask.ids.len() {
        1 => format!("{verb} 1 section"),
        count => format!("{verb} {count} sections"),
    };
    done("sections", String::new(), summary, Undo::not_kept())
}

pub(in crate::remote::protocol) fn section_delete(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    engine.delete_user_made_section(&ask.id)?;
    edited(
        "sections",
        ask.id,
        format!("Deleted section {shown}"),
        engine,
        &[],
    )
}

pub(in crate::remote::protocol) fn section_exclude_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::set_exclusion(engine, &ask.id, &ask.activity_id, None, true)
        .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Excluded {activity} from section {section}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn section_include_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::set_exclusion(engine, &ask.id, &ask.activity_id, None, false)
        .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Included {activity} in section {section}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn section_exclude_lap(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLapAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::set_exclusion(
        engine,
        &ask.id,
        &ask.activity_id,
        Some(ask.start_index),
        true,
    )
    .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Excluded a lap of {activity} from section {section}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn section_include_lap(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLapAsk = params(ask)?;
    let section = section_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    crate::objects::sections::set_exclusion(
        engine,
        &ask.id,
        &ask.activity_id,
        Some(ask.start_index),
        false,
    )
    .map_err(error_message)?;
    done(
        "sections",
        ask.id,
        format!("Included a lap of {activity} in section {section}"),
        Undo::not_kept(),
    )
}

/// A parameter an edit reads, refused by name when the ask lacks it.
pub(in crate::remote::protocol) fn needed<T>(
    value: Option<T>,
    edit: &str,
    name: &str,
) -> Result<T, String> {
    value.ok_or_else(|| bad(&format!("{edit} needs {name}")))
}

/// The engine edit a bounds ask names, with the parameters it reads.
pub(in crate::remote::protocol) fn bounds_edit(
    ask: FfiLinkSectionBoundsAsk,
) -> Result<crate::objects::sections::FfiSectionBoundsEdit, String> {
    use crate::objects::sections::FfiSectionBoundsEdit as Edit;
    let section_id = ask.id;
    Ok(match ask.edit {
        FfiLinkBoundsEdit::Trim => Edit::Trim {
            section_id,
            start_index: needed(ask.start_index, "trim", "startIndex")?,
            end_index: needed(ask.end_index, "trim", "endIndex")?,
            line_version: None,
        },
        FfiLinkBoundsEdit::Reset => Edit::Reset { section_id },
        FfiLinkBoundsEdit::Expand => Edit::Expand {
            section_id,
            activity_id: needed(ask.activity_id, "expand", "activityId")?,
            start_index: needed(ask.start_index, "expand", "startIndex")?,
            end_index: needed(ask.end_index, "expand", "endIndex")?,
        },
        FfiLinkBoundsEdit::SetReference => Edit::SetReference {
            section_id,
            activity_id: needed(ask.activity_id, "setReference", "activityId")?,
        },
        FfiLinkBoundsEdit::ResetReference => Edit::ResetReference { section_id },
        FfiLinkBoundsEdit::Revert => {
            let version = needed(ask.version, "revert", "version")?;
            if !version.is_finite() || version.fract() != 0.0 {
                return Err(bad("version is not a whole number"));
            }
            Edit::Revert {
                section_id,
                version,
            }
        }
    })
}

/// What a `trim` or `expand` ask would leave the section measuring, read
/// without writing. The other edits take a stored line or a reference rather
/// than a range, and are refused.
pub(in crate::remote::protocol) fn section_bounds_preview(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::persistence::sections::editing::pooled::{ProposedLine, bounds_preview};
    let ask: FfiLinkSectionBoundsAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let proposed = match ask.edit {
        FfiLinkBoundsEdit::Trim => ProposedLine::Trim {
            start_index: needed(ask.start_index, "trim", "startIndex")?,
            end_index: needed(ask.end_index, "trim", "endIndex")?,
        },
        FfiLinkBoundsEdit::Expand => ProposedLine::Expand {
            activity_id: needed(ask.activity_id.as_deref(), "expand", "activityId")?,
            start_index: needed(ask.start_index, "expand", "startIndex")?,
            end_index: needed(ask.end_index, "expand", "endIndex")?,
        },
        _ => return Err(bad("boundsPreview reads trim and expand")),
    };
    let preview = bounds_preview(conn, &ask.id, &proposed)?;
    to_result(&FfiLinkBoundsPreview {
        distance_meters: preview.distance_meters,
        avg_grade_percent: preview.avg_grade_percent,
        laps_remeasured: preview.laps_remeasured,
    })
}

pub(in crate::remote::protocol) fn section_edit_bounds(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionBoundsAsk = params(ask)?;
    let shown = section_label(engine, &ask.id);
    let edit = ask.edit;
    let id = ask.id.clone();
    let departed = bounds_edit(ask)?.apply(engine)?;
    let summary = match edit {
        FfiLinkBoundsEdit::Trim => format!("Trimmed section {shown}"),
        FfiLinkBoundsEdit::Reset => format!("Reset the bounds of section {shown}"),
        FfiLinkBoundsEdit::Expand => format!("Expanded section {shown}"),
        FfiLinkBoundsEdit::SetReference => format!("Set the reference of section {shown}"),
        FfiLinkBoundsEdit::ResetReference => format!("Reset the reference of section {shown}"),
        FfiLinkBoundsEdit::Revert => format!("Reverted section {shown} to a stored version"),
    };
    edited("sections", id, summary, engine, &departed)
}

/// The answer a section edit gives: it was made, and these rides left.
pub(in crate::remote::protocol) fn edited(
    moved: &'static str,
    target_id: String,
    summary: String,
    engine: &crate::persistence::PersistentEngine,
    departed: &[String],
) -> Result<Written, String> {
    Ok(Written {
        result: to_result(&FfiLinkSectionEdited {
            ok: true,
            departed: crate::objects::sections::departed_rides(engine, departed),
        })?,
        moved,
        target_id,
        summary,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn section_create(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionCreateAsk = params(ask)?;
    let activity = activity_label(engine, &ask.activity_id);
    let name = ask.name.filter(|name| !name.is_empty());
    let shown = name.clone();
    let id = crate::objects::sections::create_section_from_range(
        engine,
        ask.sport,
        name,
        ask.activity_id,
        ask.start_index,
        ask.end_index,
    )
    .map_err(error_message)?;
    let summary = match shown {
        Some(name) => format!("Cut section {name} from {activity}"),
        None => format!("Cut a section from {activity}"),
    };
    Ok(Written {
        result: to_result(&FfiLinkSectionCreated {
            section_id: id.clone(),
        })?,
        moved: "sections",
        target_id: id,
        summary,
        starts_backfill: false,
        ranks: true,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn section_merge_preview(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkMergeAsk = params(ask)?;
    known_section(conn, &ask.primary_id)?;
    known_section(conn, &ask.secondary_id)?;
    let (dropped, laps_remeasured) =
        crate::persistence::sections::merging::pooled::merge_preview_counted(
            conn,
            &ask.primary_id,
            &ask.secondary_id,
        )
        .map_err(|error| error.to_string())?;
    to_result(&FfiLinkMergePreview {
        dropped,
        laps_remeasured,
    })
}

pub(in crate::remote::protocol) fn section_merge(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkMergeAsk = params(ask)?;
    let primary = section_label(engine, &ask.primary_id);
    let secondary = section_label(engine, &ask.secondary_id);
    let outcome =
        crate::objects::sections::merge_sections(engine, &ask.primary_id, &ask.secondary_id)?;
    Ok(Written {
        result: to_result(&outcome)?,
        moved: "sections",
        target_id: outcome.section_id,
        summary: format!("Merged section {secondary} into section {primary}"),
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn section_restore(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSectionAsk = params(ask)?;
    let retired = crate::persistence::sections::history::pooled::retirement_of(&engine.db, &ask.id)
        .ok_or_else(|| format!("section {} is not retired", ask.id))?;
    let version = retired
        .restorable_version
        .ok_or_else(|| format!("section {} has no version to restore", ask.id))?;
    let shown = retired.name.unwrap_or_else(|| ask.id.clone());
    let departed = engine.revert_section_to_version(&ask.id, version.0)?;
    edited(
        "sections",
        ask.id,
        format!("Restored section {shown}"),
        engine,
        &departed,
    )
}

pub(in crate::remote::protocol) fn route_set_reference(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let route = route_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    engine.set_route_representative(&ask.id, &ask.activity_id)?;
    done(
        "groups",
        ask.id,
        format!("Set {activity} as the reference of route {route}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn route_reset_reference(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkRouteAsk = params(ask)?;
    let route = route_label(engine, &ask.id);
    engine.reset_route_representative(&ask.id)?;
    done(
        "groups",
        ask.id,
        format!("Reset the reference of route {route}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn route_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkRouteRenameAsk = params(ask)?;
    let shown = route_label(engine, &ask.id);
    let before = undo::route_name(&engine.db, &ask.id).map_err(|error| error.to_string())?;
    crate::objects::routes::rename_route(engine, &ask.id, &ask.name).map_err(error_message)?;
    let after = undo::route_name(&engine.db, &ask.id).map_err(|error| error.to_string())?;
    let summary = if ask.name.is_empty() {
        format!("Cleared the name of route {shown}")
    } else {
        format!("Renamed route {shown} to {}", ask.name)
    };
    done(
        "groups",
        ask.id,
        summary,
        Undo::Earlier(Earlier::RouteName { before, after }),
    )
}

pub(in crate::remote::protocol) fn route_exclude_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let route = route_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    engine.exclude_activity_from_route(&ask.id, &ask.activity_id)?;
    done(
        "groups",
        ask.id,
        format!("Excluded {activity} from route {route}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn route_include_activity(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkExcludeAsk = params(ask)?;
    let route = route_label(engine, &ask.id);
    let activity = activity_label(engine, &ask.activity_id);
    engine.include_activity_in_route(&ask.id, &ask.activity_id)?;
    done(
        "groups",
        ask.id,
        format!("Included {activity} in route {route}"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn heatmap_set_hidden(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkHeatmapHiddenAsk = params(ask)?;
    let activity = activity_label(engine, &ask.activity_id);
    engine
        .set_heatmap_hidden(&ask.activity_id, ask.hidden)
        .map_err(|error| error.to_string())?;
    let summary = if ask.hidden {
        format!("Hid {activity} from the heatmap")
    } else {
        format!("Showed {activity} on the heatmap")
    };
    done("activities", ask.activity_id, summary, Undo::not_kept())
}

pub(in crate::remote::protocol) fn heatmap_set_hidden_many(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkHeatmapHiddenManyAsk = params(ask)?;
    let distinct: std::collections::HashSet<&str> =
        ask.activity_ids.iter().map(String::as_str).collect();
    if distinct.is_empty() {
        return Err("no activities to hide or show".into());
    }
    let count = distinct.len();
    engine
        .set_heatmap_hidden_many(&ask.activity_ids, ask.hidden)
        .map_err(|error| error.to_string())?;
    let noun = if count == 1 { "activity" } else { "activities" };
    let summary = if ask.hidden {
        format!("Hid {count} {noun} from the heatmap")
    } else {
        format!("Showed {count} {noun} on the heatmap")
    };
    done("activities", String::new(), summary, Undo::not_kept())
}

pub(in crate::remote::protocol) fn activity_set_edit(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkActivityEditAsk = params(ask)?;
    let activity = activity_label(engine, &ask.activity_id);
    let held = crate::persistence::activity_edits::of(&engine.db, &ask.activity_id)
        .map_err(|error| error.to_string())?;
    engine.set_activity_edit_by(
        &ask.activity_id,
        ask.changed.as_deref(),
        &ask.edit,
        crate::persistence::activity_edits::Editor::Linked,
    )?;
    let after = crate::persistence::activity_edits::of(&engine.db, &ask.activity_id)
        .map_err(|error| error.to_string())?
        .edited;
    let summary = if after == crate::persistence::activity_edits::ActivityEdit::default() {
        format!("Cleared the edits of {activity}")
    } else {
        format!("Edited {activity}")
    };
    let undo = Undo::Earlier(Earlier::ActivityEdit {
        activity_id: ask.activity_id.clone(),
        before: held.edited.clone(),
        after,
    });
    Ok(Written {
        result: to_result(&held)?,
        moved: "activities",
        target_id: ask.activity_id,
        summary,
        starts_backfill: false,
        ranks: false,
        undo,
    })
}

pub(in crate::remote::protocol) fn activity_set_labels(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLabelsSetAsk = params(ask)?;
    if ask.activity_ids.len() > MAX_TOTAL_IDS {
        return Err(format!(
            "at most {MAX_TOTAL_IDS} activities may be labelled at once"
        ));
    }
    let count = ask
        .activity_ids
        .iter()
        .collect::<std::collections::HashSet<_>>()
        .len();
    let mut held =
        crate::persistence::activity_labels::labels_before(&engine.db, &ask.activity_ids)
            .map_err(|error| error.to_string())?;
    let changes = engine.set_activity_labels(&ask.activity_ids, &ask.add, &ask.remove)?;
    let undo = labels_undo(engine, &mut held)?;
    let noun = if count == 1 { "activity" } else { "activities" };
    let part = |n: usize| format!("{n} {}", if n == 1 { "label" } else { "labels" });
    let summary = match (ask.add.is_empty(), ask.remove.is_empty()) {
        (false, true) => format!("Added {} to {count} {noun}", part(ask.add.len())),
        (true, false) => format!("Removed {} from {count} {noun}", part(ask.remove.len())),
        _ => format!("Changed the labels of {count} {noun}"),
    };
    Ok(Written {
        result: to_result(&FfiLinkLabelChanges { changes })?,
        moved: "activities",
        target_id: String::new(),
        summary,
        starts_backfill: false,
        ranks: false,
        undo,
    })
}

pub(in crate::remote::protocol) fn labels_rename(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLabelRenameAsk = params(ask)?;
    let mut held = labels_carrying(engine, &ask.from)?;
    let activity_ids = engine.rename_label(&ask.from, &ask.to)?;
    let undo = labels_undo(engine, &mut held)?;
    Ok(Written {
        result: to_result(&FfiLinkLabelIds { activity_ids })?,
        moved: "activities",
        target_id: String::new(),
        summary: format!("Renamed the label {} to {}", ask.from.trim(), ask.to.trim()),
        starts_backfill: false,
        ranks: false,
        undo,
    })
}

pub(in crate::remote::protocol) fn labels_remove(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkLabelRemoveAsk = params(ask)?;
    let mut held = labels_carrying(engine, &ask.label)?;
    let activity_ids = engine.remove_label(&ask.label)?;
    let undo = labels_undo(engine, &mut held)?;
    Ok(Written {
        result: to_result(&FfiLinkLabelIds { activity_ids })?,
        moved: "activities",
        target_id: String::new(),
        summary: format!("Removed the label {}", ask.label.trim()),
        starts_backfill: false,
        ranks: false,
        undo,
    })
}

/// The labels of every activity carrying `label`, before a change of it.
pub(super) fn labels_carrying(
    engine: &crate::persistence::PersistentEngine,
    label: &str,
) -> Result<Vec<crate::persistence::activity_labels::LabelsBefore>, String> {
    let carrying = crate::persistence::activity_labels::carrying_text(&engine.db, label)
        .map_err(|error| error.to_string())?;
    crate::persistence::activity_labels::labels_before(&engine.db, &carrying)
        .map_err(|error| error.to_string())
}

/// The undo of a label change, once it is made: the labels each activity held
/// before it and the keys it left.
pub(super) fn labels_undo(
    engine: &crate::persistence::PersistentEngine,
    held: &mut [crate::persistence::activity_labels::LabelsBefore],
) -> Result<Undo, String> {
    crate::persistence::activity_labels::settle_after(&engine.db, held)
        .map_err(|error| error.to_string())?;
    Ok(Undo::Earlier(Earlier::Labels {
        activities: held.to_vec(),
    }))
}

pub(in crate::remote::protocol) fn activity_ready_many(
    _engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkReadyManyAsk = params(ask)?;
    let count = ask
        .activity_ids
        .iter()
        .collect::<std::collections::HashSet<_>>()
        .len();
    crate::net::ready_many::start(ask.activity_ids)?;
    let noun = if count == 1 { "activity" } else { "activities" };
    done(
        "activities",
        String::new(),
        format!("Started fetching {count} {noun} again"),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn activity_stop_ready_many(
    _engine: &mut crate::persistence::PersistentEngine,
    _ask: Value,
) -> Result<Written, String> {
    crate::net::ready_many::READY_MANY.stop();
    done(
        "activities",
        String::new(),
        "Stopped fetching activities again".into(),
        Undo::not_kept(),
    )
}

pub(in crate::remote::protocol) fn settings_set(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkSettingSetAsk = params(ask)?;
    let setting = WRITABLE_SETTINGS
        .iter()
        .find(|setting| setting.key == ask.key)
        .ok_or_else(|| format!("{} is not a setting the link writes", ask.key))?;
    if !setting.values.contains(&ask.value.as_str()) {
        return Err(format!("{} is not a value of {}", ask.value, ask.key));
    }
    let was = engine
        .get_setting(&ask.key)
        .map_err(|error| error.to_string())?;
    engine
        .set_setting(&ask.key, &ask.value)
        .map_err(|error| error.to_string())?;
    let summary = match was {
        Some(was) => format!("Changed {} from {was} to {}", ask.key, ask.value),
        None => format!("Set {} to {}", ask.key, ask.value),
    };
    done("settings", ask.key, summary, Undo::not_kept())
}
