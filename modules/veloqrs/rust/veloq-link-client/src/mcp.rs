//! The Model Context Protocol over stdio, one JSON-RPC message to a line.

use serde_json::{Value, json};

use crate::tools::{list, plan};

/// Where the reads go. One call is one tool's reads, asked together.
pub trait Phone {
    /// The result of each read, or the words to tell the agent.
    fn read(&mut self, reads: &[(&str, Value)]) -> Result<Vec<Value>, String>;
}

fn reply(id: &Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn failure(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn content(text: String, is_error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
}

fn call(params: &Value, phone: &mut dyn Phone, now_wall: i64) -> Value {
    let name = params["name"].as_str().unwrap_or_default();
    let reads = match plan(name, &params["arguments"], now_wall) {
        Ok(reads) => reads,
        Err(refusal) => return content(refusal, true),
    };
    let asks: Vec<(&str, Value)> = reads
        .iter()
        .map(|(_, method, ask)| (*method, ask.clone()))
        .collect();
    match phone.read(&asks) {
        Ok(results) if reads.len() == 1 => content(results[0].to_string(), false),
        Ok(results) => {
            let labelled: serde_json::Map<String, Value> = reads
                .iter()
                .zip(results)
                .map(|((label, _, _), result)| ((*label).to_owned(), result))
                .collect();
            content(Value::Object(labelled).to_string(), false)
        }
        Err(words) => content(words, true),
    }
}

/// The answer to one incoming message, none for a notification.
pub fn respond(message: &Value, phone: &mut dyn Phone, now_wall: i64) -> Option<Value> {
    let id = message.get("id")?;
    Some(match message["method"].as_str() {
        Some("initialize") => reply(
            id,
            json!({
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": crate::TOOL, "version": env!("CARGO_PKG_VERSION") },
            }),
        ),
        Some("ping") => reply(id, json!({})),
        Some("tools/list") => reply(id, json!({ "tools": list() })),
        Some("tools/call") => reply(id, call(&message["params"], phone, now_wall)),
        _ => failure(id, -32601, "method not found"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake(Vec<String>);

    impl Phone for Fake {
        fn read(&mut self, reads: &[(&str, Value)]) -> Result<Vec<Value>, String> {
            self.0
                .extend(reads.iter().map(|(method, _)| (*method).to_owned()));
            Ok(reads
                .iter()
                .map(|(method, _)| json!({ "from": method }))
                .collect())
        }
    }

    fn ask(method: &str, params: Value) -> Value {
        json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params })
    }

    #[test]
    fn a_notification_is_not_answered() {
        let note = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
        assert_eq!(respond(&note, &mut Fake(Vec::new()), 0), None);
    }

    #[test]
    fn a_tool_with_several_reads_answers_them_under_their_labels() {
        let mut phone = Fake(Vec::new());
        let got = respond(
            &ask("tools/call", json!({ "name": "library" })),
            &mut phone,
            0,
        )
        .unwrap();
        assert_eq!(
            phone.0,
            ["status.coverage", "status.sync", "settings.profile"]
        );
        let text = got["result"]["content"][0]["text"].as_str().unwrap();
        let held: Value = serde_json::from_str(text).unwrap();
        assert_eq!(held["sync"], json!({ "from": "status.sync" }));
        assert_eq!(got["result"]["isError"], false);
    }

    #[test]
    fn a_refused_argument_is_a_tool_error_that_asks_the_phone_nothing() {
        let mut phone = Fake(Vec::new());
        let call = ask("tools/call", json!({ "name": "activity", "arguments": {} }));
        let got = respond(&call, &mut phone, 0).unwrap();
        assert!(phone.0.is_empty());
        assert_eq!(got["result"]["isError"], true);
    }

    #[test]
    fn the_server_lists_its_tools() {
        let got = respond(&ask("tools/list", json!({})), &mut Fake(Vec::new()), 0).unwrap();
        assert_eq!(
            got["result"]["tools"].as_array().unwrap().len(),
            list().len()
        );
    }
}
