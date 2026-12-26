use super::*;

/// What `section.rename` is asked: the section and its new name, where an
/// empty name clears it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionRenameAsk {
    pub id: String,
    pub name: String,
}

/// What `section.removeName` is asked: the name to take back, by its intent id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNameRemoveAsk {
    pub intent_id: String,
}

/// What `sections.names` answers: every name given to ground. A name whose
/// section is not visible carries no section id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkNamedCorridors {
    pub names: Vec<crate::FfiNamedCorridor>,
}

/// What a method that edits one section is asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionAsk {
    pub id: String,
}

/// What `section.unaccept` and `section.acceptMany` are asked: the sections to
/// hand back to detection, or to accept.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionIdsAsk {
    pub ids: Vec<String>,
}

/// What `section.setEnabledMany` is asked: the sections and whether they are
/// all shown or all hidden. The write is one change: every id takes the choice
/// or none does.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionIdsEnabledAsk {
    pub ids: Vec<String>,
    pub enabled: bool,
}

/// What `section.acceptAll` and `section.acceptMany` answer: the sections the
/// call accepted, which are the ones `section.unaccept` takes back.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionsAccepted {
    pub ok: bool,
    pub ids: Vec<String>,
}

/// What `section.setLift` is asked: the section and whether it is a lift.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionLiftAsk {
    pub id: String,
    pub is_lift: bool,
}

/// What the exclude and include methods are asked: the section or route and
/// the activity.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExcludeAsk {
    pub id: String,
    pub activity_id: String,
}

/// What `section.excludeLap` and `section.includeLap` are asked: the
/// traversal, addressed by the activity and its start index.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLapAsk {
    pub id: String,
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
}

/// The edits `section.editBounds` makes to a section's line.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLinkBoundsEdit {
    /// Cut the line to `startIndex..=endIndex` of itself.
    Trim,
    /// Put back the line the section had before its first edit.
    Reset,
    /// Take `startIndex..=endIndex` of an activity's track as the line.
    Expand,
    /// Take the stretch of an activity's track that runs the line as the line.
    SetReference,
    /// Put back the line the section had before its reference was set.
    ResetReference,
    /// Put a stored geometry version back as the line.
    Revert,
}

/// What `section.editBounds` is asked: the section, the edit and the
/// parameters that edit reads. `trim` reads both indices, `expand` reads the
/// activity and both indices, `setReference` the activity and `revert` the
/// version. Any other parameter is ignored, and one the edit needs and the
/// ask lacks is refused.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionBoundsAsk {
    pub id: String,
    pub edit: FfiLinkBoundsEdit,
    #[serde(default)]
    pub activity_id: Option<String>,
    /// Unit: index.
    #[serde(default)]
    pub start_index: Option<u32>,
    /// Unit: index.
    #[serde(default)]
    pub end_index: Option<u32>,
    /// Unit: identifier.
    #[serde(default)]
    pub version: Option<f64>,
}

/// What a section edit that can take rides out of the section answers: it was
/// made, and the rides it left out. The rides stay in the library.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionEdited {
    pub ok: bool,
    pub departed: Vec<crate::FfiDepartedRide>,
}

/// What `section.boundsPreview` answers: the distance and grade the section
/// would store after the same `trim` or `expand`, read from the line the edit
/// would write, and the laps the edit re-cuts against it. The grade is null
/// when the line carries no altitude.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkBoundsPreview {
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: percent.
    pub avg_grade_percent: Option<f64>,
    /// Unit: count.
    pub laps_remeasured: u32,
}

/// What `section.create` is asked: the stored activity whose track is cut,
/// the inclusive index range and the sport, with an optional name.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionCreateAsk {
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
    /// Unit: index.
    pub end_index: u32,
    pub sport: String,
    #[serde(default)]
    pub name: Option<String>,
}

/// What `section.create` answers: the section it made.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionCreated {
    pub section_id: String,
}

/// What `section.mergePreview` and `section.merge` are asked: the section kept
/// and the one merged into it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMergeAsk {
    pub primary_id: String,
    pub secondary_id: String,
}

/// What `section.mergePreview` answers: the rides a merge would leave out of
/// the kept section, and the laps it measures on the kept line for the rides
/// it takes in.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMergePreview {
    pub dropped: Vec<crate::FfiMergeDropped>,
    /// Unit: count.
    pub laps_remeasured: u32,
}

/// What `route.resetReference` is asked: the route.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteAsk {
    pub id: String,
}

/// What `route.rename` is asked: the route and its new name, where an empty
/// name clears it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteRenameAsk {
    pub id: String,
    pub name: String,
}

/// What `heatmap.setHidden` is asked: the activity and whether the heatmap
/// leaves it out.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapHiddenAsk {
    pub activity_id: String,
    pub hidden: bool,
}

/// What `heatmap.setHiddenMany` is asked: the activities and whether the
/// heatmap leaves them all out. The write is one change: every id takes the
/// choice or none does.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkHeatmapHiddenManyAsk {
    pub activity_ids: Vec<String>,
    pub hidden: bool,
}

/// What `activity.setEdit` is asked: the activity and the edit the athlete
/// sets on it. A field left out is the source's value; every field out clears
/// the edit. With `changed` given, only those fields of `edit` are written,
/// over the edit the activity holds when the write runs, and every other field
/// keeps what it holds; without it the whole edit is replaced.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityEditAsk {
    pub activity_id: String,
    pub edit: crate::persistence::activity_edits::ActivityEdit,
    #[serde(default)]
    pub changed: Option<Vec<crate::persistence::activity_edits::ActivityEditField>>,
}

/// What `activity.setLabels` is asked: the activities and the labels to add
/// to and take off all of them, as one change; at most [`MAX_TOTAL_IDS`]
/// activities.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelsSetAsk {
    pub activity_ids: Vec<String>,
    #[serde(default)]
    pub add: Vec<String>,
    #[serde(default)]
    pub remove: Vec<String>,
}

/// What `labels.rename` is asked: the label and the text it takes, which
/// merges it into a label already held.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelRenameAsk {
    pub from: String,
    pub to: String,
}

/// What `labels.remove` is asked: the label to take off every activity.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelRemoveAsk {
    pub label: String,
}

/// What `activity.setLabels` answers: for each label of the change, the
/// activities it changed.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelChanges {
    pub changes: Vec<crate::persistence::activity_labels::LabelChange>,
}

/// What `labels.rename` and `labels.remove` answer: the activities that
/// carried the label.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelIds {
    pub activity_ids: Vec<String>,
}

/// What `labels.list` answers: every label of the library with how many
/// activities carry it, the most used first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLabelList {
    pub labels: Vec<crate::persistence::activity_labels::LibraryLabel>,
}

/// What `activity.readyMany` is asked: the activities to fetch again.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkReadyManyAsk {
    pub activity_ids: Vec<String>,
}

/// What `views.save` is asked: a name and the address of the page to keep
/// under it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewSaveAsk {
    pub name: String,
    /// The page's address, which starts `#/`.
    pub address: String,
}

/// What `views.rename` is asked: the view and its new name.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewRenameAsk {
    pub id: String,
    pub name: String,
}

/// What `views.reorder` is asked: the id of every view, in the order wanted.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewReorderAsk {
    /// Unit: identifier.
    pub ids: Vec<String>,
}

/// What `views.remove` is asked: the view to take out.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewRemoveAsk {
    pub id: String,
}

/// What `views.list` answers: every saved view, in the athlete's order.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkViewList {
    pub views: Vec<crate::persistence::saved_views::SavedView>,
}

/// What a write answers once it is made.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWriteDone {
    pub ok: bool,
}
