//! The figures a file gave a body that intervals.icu serves without them, and
//! the marker that lets a later sync keep them.

/// The measured figures a body intervals.icu serves may lack, because the
/// recording that was uploaded had no sensor for them, and which a file
/// joined to the ride fills. A body served again keeps them
/// ([`carry_file_figures`]).
pub(crate) const CARRIED_FIGURES: [&str; 7] = [
    "average_heartrate",
    "max_heartrate",
    "calories",
    "icu_average_watts",
    "device_max_power",
    "average_cadence",
    "average_temp",
];

/// The body key listing the figures of [`CARRIED_FIGURES`] a file gave the
/// stored body. A sync keeps a figure only while it is listed, so one the
/// server withdrew, with no file behind it, goes.
pub(crate) const FILE_FIGURES_KEY: &str = "veloq_file_figures";

/// List `fields` that are in [`CARRIED_FIGURES`] as given by a file, in `raw`.
/// With `reset` the list starts again, for a body whose figures were cleared.
pub(crate) fn note_file_figures(
    raw: &mut serde_json::Map<String, serde_json::Value>,
    fields: &[&str],
    reset: bool,
) {
    let mut listed: Vec<String> = if reset {
        Vec::new()
    } else {
        file_figures_of(raw)
    };
    for field in fields {
        if CARRIED_FIGURES.contains(field) && !listed.iter().any(|f| f == field) {
            listed.push((*field).to_string());
        }
    }
    listed.retain(|f| raw.get(f).is_some_and(|v| !v.is_null()));
    if listed.is_empty() {
        raw.remove(FILE_FIGURES_KEY);
    } else {
        raw.insert(FILE_FIGURES_KEY.to_string(), listed.into());
    }
}

fn file_figures_of(raw: &serde_json::Map<String, serde_json::Value>) -> Vec<String> {
    raw.get(FILE_FIGURES_KEY)
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// `incoming`, a body intervals.icu served, with each figure of
/// [`CARRIED_FIGURES`] it lacks taken from `stored`, the body the row held,
/// when a file is recorded as where the figure came from
/// ([`FILE_FIGURES_KEY`]). A figure the served body carries is never replaced,
/// and one the file did not give is not kept. A body that does not parse as an
/// object is returned as it came.
pub(crate) fn carry_file_figures(stored: &str, incoming: &str) -> String {
    carry_file_figures_from(stored, incoming, false)
}

/// [`carry_file_figures`], where `file_stamped` says the ride's body is
/// recorded as a file's. A stored body with no [`FILE_FIGURES_KEY`] at all was
/// written before the marker existed, so with `file_stamped` every figure it
/// holds is kept as the file's rather than dropped: no source's data is lost.
pub(crate) fn carry_file_figures_from(stored: &str, incoming: &str, file_stamped: bool) -> String {
    let (Ok(serde_json::Value::Object(held)), Ok(serde_json::Value::Object(mut offered))) = (
        serde_json::from_str::<serde_json::Value>(stored),
        serde_json::from_str::<serde_json::Value>(incoming),
    ) else {
        return incoming.to_string();
    };
    let from_file = if file_stamped && !held.contains_key(FILE_FIGURES_KEY) {
        CARRIED_FIGURES.iter().map(|f| (*f).to_string()).collect()
    } else {
        file_figures_of(&held)
    };
    let mut carried = Vec::new();
    for field in CARRIED_FIGURES {
        if from_file.iter().any(|f| f == field)
            && !offered.get(field).is_some_and(|v| !v.is_null())
            && let Some(value) = held.get(field).filter(|v| !v.is_null())
        {
            offered.insert(field.to_string(), value.clone());
            carried.push(field);
        }
    }
    let had_marker = offered.remove(FILE_FIGURES_KEY).is_some();
    if carried.is_empty() {
        // Nothing to add or strip: keep the served text, key order and all.
        return if had_marker {
            serde_json::Value::Object(offered).to_string()
        } else {
            incoming.to_string()
        };
    }
    note_file_figures(&mut offered, &carried, true);
    serde_json::Value::Object(offered).to_string()
}
