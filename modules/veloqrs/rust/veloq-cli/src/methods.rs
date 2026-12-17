//! The phone's published method table, built into the command: the same file
//! the engine renders for the Connect page, so the names, docs and rights the
//! command lists are the ones the phone enforces.

use std::sync::LazyLock;

use serde_json::Value;

const TABLE: &str = include_str!("../../../../../web/connect/methods.json");

/// One row of the table.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Method {
    pub name: String,
    pub doc: String,
    /// The right a linked computer needs: read, edit, import or delete.
    pub scope: String,
    /// Whether it changes something, on the phone or in the link.
    pub write: bool,
    /// Whether it answers raw bytes in place of JSON.
    pub raw: bool,
    /// The domains of the library its answer is read from, none for an answer
    /// that is live.
    pub reads: Vec<String>,
    /// Whether a client may keep its answer.
    pub held: bool,
    /// The one item of the library its answer is about, none for an answer
    /// about the library at large.
    pub item: Option<ItemOf>,
}

/// Which argument names the item a method answers about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemOf {
    pub domain: String,
    pub argument: String,
}

/// Every method the phone answers, in the table's order.
pub static METHODS: LazyLock<Vec<Method>> = LazyLock::new(|| {
    let table: Value = serde_json::from_str(TABLE).expect("the built-in method table is JSON");
    table["methods"]
        .as_array()
        .expect("the built-in method table lists methods")
        .iter()
        .map(|row| {
            let text = |column: &str| row[column].as_str().unwrap_or_default().to_owned();
            Method {
                name: text("name"),
                doc: text("doc"),
                scope: text("scope"),
                write: row["write"] == true,
                raw: row["result"] == "FfiLinkExportBytes",
                reads: row["reads"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|domain| domain.as_str().map(str::to_owned))
                    .collect(),
                held: matches!(row["hold"].as_str(), Some("held" | "stored")),
                item: row["item"].is_object().then(|| ItemOf {
                    domain: row["item"]["domain"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned(),
                    argument: row["item"]["argument"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned(),
                }),
            }
        })
        .collect()
});

/// The row of `name`, none for a method this build does not know.
#[must_use]
pub fn find(name: &str) -> Option<&'static Method> {
    METHODS.iter().find(|method| method.name == name)
}
