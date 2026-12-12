use rusqlite::Connection;
use rusqlite::trace::{TraceEvent, TraceEventCodes};

/// The statement a trace event starts, with its bound values written in,
/// or `None` for any other event. A trigger body or a nested statement
/// arrives as a `--` comment with no values of its own and passes through
/// as SQLite gave it.
pub(crate) fn statement_sql(event: TraceEvent<'_>) -> Option<String> {
    let TraceEvent::Stmt(stmt, sql) = event else {
        return None;
    };
    if sql.starts_with("--") {
        return Some(sql.to_string());
    }
    Some(stmt.expanded_sql().unwrap_or_else(|| sql.to_string()))
}

/// Removes the hook [`trace_statements`] installed.
pub(crate) fn untrace(conn: &mut Connection) {
    conn.trace_v2(TraceEventCodes::empty(), None::<fn(TraceEvent<'_>)>)
        .expect("remove the trace hook");
}

/// Hands every statement `$conn` runs to `$sink`, a `fn(&str)`, until
/// [`untrace`]. The hook takes a bare function pointer, so the sink is
/// named by path and keeps its state in a static.
macro_rules! trace_statements {
    ($conn:expr, $sink:path) => {
        $conn
            .trace_v2(
                ::rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
                Some(|event: ::rusqlite::trace::TraceEvent<'_>| {
                    if let Some(sql) = $crate::test_trace::statement_sql(event) {
                        $sink(&sql);
                    }
                }),
            )
            .expect("install the trace hook")
    };
}
pub(crate) use trace_statements;
