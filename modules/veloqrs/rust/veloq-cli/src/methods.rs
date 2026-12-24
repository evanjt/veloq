//! The phone's published method table, built into the command: the same file
//! the engine renders for the Connect page, so the names, docs and rights the
//! command lists are the ones the phone enforces.

use std::sync::LazyLock;

use serde_json::Value;

const TABLE: &str = include_str!("../../../../../web/connect/methods.json");

/// The JSON Schema the phone's records are published as, read for a method's parameters.
const SCHEMA: &str = include_str!("../../../../../web/connect/schema.json");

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
    /// The record its params are, by type name.
    pub params: String,
    /// The record it answers, by type name.
    pub result: String,
    /// A params object a call may send as it stands.
    pub example: Value,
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
                params: text("params"),
                result: text("result"),
                example: row["example"].clone(),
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

/// One parameter of a method, a nested record's fields following the field that holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Field {
    /// The name as the wire takes it.
    pub name: String,
    /// How many records deep it sits inside the params.
    pub depth: usize,
    /// Its type as text: a primitive, a list, a record's name or the values an enum takes.
    pub kind: String,
    /// Its unit, none for a field with no unit.
    pub unit: Option<String>,
    /// Whether the phone refuses a call that leaves it out.
    pub required: bool,
    /// What it is, on one line.
    pub doc: String,
}

/// How deep a nested record is spelled out.
const DEPTH: usize = 3;

static SCHEMA_DOC: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(SCHEMA).expect("the built-in schema is JSON"));

/// The definition a `$ref` names, with its name.
fn definition(schema: &Value) -> Option<(&str, &'static Value)> {
    let name = schema["$ref"].as_str()?.strip_prefix("#/$defs/")?;
    Some((name, &SCHEMA_DOC["$defs"][name]))
}

/// `schema` with a `$ref` followed and an optional wrapper (`T` or null) removed, and the name of
/// the definition it came through.
fn resolve(schema: &Value) -> (Option<&str>, &Value) {
    if let Some((name, def)) = definition(schema) {
        let (_, inner) = resolve(def);
        return (Some(name), inner);
    }
    if let Some(options) = schema["anyOf"].as_array() {
        let mut kept = options.iter().filter(|option| option["type"] != "null");
        if let (Some(only), None) = (kept.next(), kept.next()) {
            return resolve(only);
        }
    }
    (None, schema)
}

/// The values an enum of strings takes, as the wire spells them.
fn enum_values(schema: &Value) -> Option<Vec<&str>> {
    let values = schema["enum"].as_array()?;
    values.iter().map(Value::as_str).collect()
}

/// A description on one line: its first paragraph, its line breaks gone.
fn one_line(text: &str) -> String {
    let first = text.split("\n\n").next().unwrap_or_default();
    first.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn kind_of(schema: &Value) -> String {
    let (name, inner) = resolve(schema);
    if let Some(values) = enum_values(inner) {
        return format!("one of {}", values.join(", "));
    }
    match inner["type"].as_str() {
        Some("array") => format!("{}[]", kind_of(&inner["items"])),
        Some("object") => name.unwrap_or("object").to_owned(),
        Some(primitive) => primitive.to_owned(),
        None => name.unwrap_or("any").to_owned(),
    }
}

/// The record `schema` holds, or each item of the list it holds, when it is one with fields.
fn record_of(schema: &Value) -> Option<(Option<&str>, &Value)> {
    let (name, inner) = resolve(schema);
    if inner["type"] == "array" {
        return record_of(&inner["items"]);
    }
    inner["properties"].is_object().then_some((name, inner))
}

fn walk(record: &Value, depth: usize, open: &mut Vec<String>, out: &mut Vec<Field>) {
    let Some(properties) = record["properties"].as_object() else {
        return;
    };
    let required: Vec<&str> = record["required"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    for (name, property) in properties {
        let (_, inner) = resolve(property);
        let doc = [&property["description"], &inner["description"], &definition(property).map_or(Value::Null, |(_, def)| def["description"].clone())]
            .iter()
            .find_map(|text| text.as_str())
            .map(one_line)
            .unwrap_or_default();
        let unit = [&property["unit"], &inner["unit"], &inner["items"]["unit"]]
            .iter()
            .find_map(|unit| unit.as_str())
            .map(str::to_owned);
        out.push(Field {
            name: name.clone(),
            depth,
            kind: kind_of(property),
            unit,
            required: required.contains(&name.as_str()),
            doc,
        });
        if let Some((record_name, nested)) = record_of(property) {
            let key = record_name.unwrap_or(name).to_owned();
            if depth + 1 < DEPTH && !open.contains(&key) {
                open.push(key);
                walk(nested, depth + 1, open, out);
                open.pop();
            }
        }
    }
}

/// The parameters of `method`, in the record's order, none for a method this build does not know
/// or one that takes nothing.
#[must_use]
pub fn fields(method: &str) -> Vec<Field> {
    let Some(row) = SCHEMA_DOC["methods"]
        .as_array()
        .and_then(|rows| rows.iter().find(|row| row["name"] == method))
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    if let Some((name, record)) = record_of(&row["params"]) {
        walk(record, 0, &mut vec![name.unwrap_or_default().to_owned()], &mut out);
    }
    out
}

/// The unit's words, `metre` or `second`, as the schema names it.
fn unit_words(unit: &str) -> String {
    SCHEMA_DOC["units"][unit]
        .as_str()
        .map_or_else(|| unit.to_owned(), |_| unit.replace('_', " "))
}

/// `text` as one shell word.
fn quoted(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

/// What `veloq methods NAME` prints: the doc, the right, the parameters as a table, a call that
/// works and the record that answers.
#[must_use]
pub fn describe(method: &Method) -> String {
    let fields = fields(&method.name);
    let mut text = format!("{}  [{}]\n    {}\n\n", method.name, method.scope, method.doc);
    if fields.is_empty() {
        text.push_str("Parameters: none\n");
    } else {
        text.push_str("Parameters:\n");
        let shown = |field: &Field| format!("{}{}", "  ".repeat(field.depth), field.name);
        let width = fields.iter().map(|f| shown(f).len()).max().unwrap_or(0);
        let kinds = fields.iter().map(|f| f.kind.len()).max().unwrap_or(0).min(40);
        for field in &fields {
            let unit = field
                .unit
                .as_deref()
                .map_or_else(String::new, |unit| format!("  unit: {}", unit_words(unit)));
            let need = if field.required { "required" } else { "optional" };
            text.push_str(&format!(
                "  {:<width$}  {:<kinds$}  {need}{unit}\n",
                shown(field),
                field.kind
            ));
            if !field.doc.is_empty() {
                text.push_str(&format!("  {}    {}\n", "  ".repeat(field.depth), field.doc));
            }
        }
    }
    let verb = if method.write { "call" } else { "get" };
    text.push_str(&format!(
        "\nExample:\n  veloq {verb} {} {}\n",
        method.name,
        quoted(&method.example.to_string())
    ));
    if !method.result.is_empty() {
        text.push_str(&format!("\nAnswers: {}\n", method.result));
    }
    text
}

/// The names nearest `name`, for a name that is not a method: those that contain it, share its
/// namespace or differ from it by a few letters.
#[must_use]
pub fn nearest(name: &str) -> Vec<&'static str> {
    let namespace = name.split('.').next().unwrap_or(name);
    let mut scored: Vec<(usize, &'static str)> = METHODS
        .iter()
        .map(|method| {
            let known = method.name.as_str();
            let close = known.contains(name) || name.contains(known);
            let shared = known.split('.').next() == Some(namespace);
            let distance = distance(name, known);
            let rank = if close { 0 } else if shared { distance.min(4) + 1 } else { distance + 10 };
            (rank, known)
        })
        .collect();
    scored.sort();
    scored.into_iter().take(5).map(|(_, known)| known).collect()
}

/// The fewest single-letter changes that turn `a` into `b`.
fn distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.chars().enumerate() {
        let mut last = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let above = row[j + 1];
            row[j + 1] = (last + usize::from(x != *y)).min(above + 1).min(row[j] + 1);
            last = above;
        }
    }
    row[b.len()]
}
