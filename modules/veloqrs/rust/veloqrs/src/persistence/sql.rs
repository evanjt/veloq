//! SQL text shared by every module that builds a statement at run time.

/// `?,?,?` for `n` bound parameters, the body of an `IN (...)` list or a
/// `VALUES (...)` row. Empty for `0`, which no caller binds: `IN ()` is valid
/// in SQLite and matches nothing.
pub(crate) fn question_marks(n: usize) -> String {
    let mut marks = String::with_capacity(n.saturating_mul(2));
    for i in 0..n {
        if i > 0 {
            marks.push(',');
        }
        marks.push('?');
    }
    marks
}

/// Whether `table` is in the schema.
pub(crate) fn table_exists(conn: &rusqlite::Connection, table: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
        [table],
        |row| row.get(0),
    )
}

/// Whether `table` has a column named `column`. A table that is missing has none.
pub(crate) fn has_column(
    conn: &rusqlite::Connection,
    table: &str,
    column: &str,
) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
        [table, column],
        |row| row.get(0),
    )
}

/// The columns of `table` in the order it declares them. A table that is missing
/// has none.
pub(crate) fn column_names(
    conn: &rusqlite::Connection,
    table: &str,
) -> rusqlite::Result<Vec<String>> {
    conn.prepare("SELECT name FROM pragma_table_info(?1) ORDER BY cid")?
        .query_map([table], |row| row.get(0))?
        .collect()
}

/// Ids bound per `IN (...)` query. SQLite's default parameter limit is 999, so
/// this stays well under it.
pub(crate) const IN_LIST_CHUNK: usize = 500;

/// What a chunked track read does when a chunk's query or one of its rows
/// fails.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FailedChunk {
    /// Log it and go on with the next chunk. The chunk's remaining ids are
    /// dropped.
    Skip,
    /// Go on, and report the chunk's ids so the caller can mark each one
    /// unresolved rather than absent.
    Mark,
    /// Stop and return the database error.
    Abort,
}

/// What a chunked track read hands its caller.
pub(crate) enum TrackChunkEvent {
    /// One row. `blob` is the stored bytes, or the error that column raised,
    /// a type or conversion failure that belongs to this row alone.
    Row {
        activity_id: String,
        blob: rusqlite::Result<Vec<u8>>,
    },
    /// A chunk's rows are all visited and its `begin` guard is dropped.
    ChunkDone,
}

/// Why a chunked track read stopped before its last chunk.
#[derive(Debug, PartialEq)]
pub(crate) enum ChunkedReadError<E> {
    /// A query or row failed under [`FailedChunk::Abort`].
    Database(rusqlite::Error),
    /// `begin` or `visit` refused.
    Refused(E),
}

/// The ids of a chunk a [`FailedChunk::Mark`] read could not resolve, and why.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct MarkedChunk {
    pub ids: Vec<String>,
    pub reason: String,
}

/// Read `activity_id, track_data` from `gps_tracks` for `ids` in chunks of
/// `chunk_len`: the one owner of that query.
///
/// `begin` runs before each chunk and its guard lives while the chunk's rows
/// are read (a cancellation check, or a read hold a suspension waits on); an
/// `Err` from it stops the read. `visit` gets each row, then
/// [`TrackChunkEvent::ChunkDone`]. `failure` is what a failed query or row
/// does, and `label` names the caller in the log. A row error stops its chunk,
/// since a failed statement yields no more rows. The chunks marked by
/// [`FailedChunk::Mark`] are returned.
pub(crate) fn read_track_chunks<I, G, E>(
    conn: &rusqlite::Connection,
    ids: &[I],
    chunk_len: usize,
    failure: FailedChunk,
    label: &str,
    mut begin: impl FnMut() -> Result<G, E>,
    mut visit: impl FnMut(TrackChunkEvent) -> Result<(), E>,
) -> Result<Vec<MarkedChunk>, ChunkedReadError<E>>
where
    I: AsRef<str>,
{
    enum Stop<E> {
        Database(rusqlite::Error),
        Refused(E),
    }

    let mut marked = Vec::new();
    for chunk in ids.chunks(chunk_len.max(1)) {
        let guard = begin().map_err(ChunkedReadError::Refused)?;
        let sql = format!(
            "SELECT activity_id, track_data FROM gps_tracks WHERE activity_id IN ({})",
            question_marks(chunk.len())
        );
        let mut row_failures = 0usize;
        let read: Result<(), Stop<E>> = (|| {
            let mut stmt = conn.prepare(&sql).map_err(Stop::Database)?;
            let params = rusqlite::params_from_iter(chunk.iter().map(AsRef::as_ref));
            let rows = stmt
                .query_map(params, |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)))
                })
                .map_err(Stop::Database)?;
            for row in rows {
                match row {
                    Ok((activity_id, blob)) => {
                        visit(TrackChunkEvent::Row { activity_id, blob }).map_err(Stop::Refused)?;
                    }
                    Err(e) => {
                        log::warn!("[{label}] row read failed: {e}");
                        match failure {
                            FailedChunk::Skip => {}
                            FailedChunk::Mark => row_failures += 1,
                            FailedChunk::Abort => return Err(Stop::Database(e)),
                        }
                    }
                }
            }
            Ok(())
        })();
        drop(guard);
        match read {
            Ok(()) => {}
            Err(Stop::Refused(e)) => return Err(ChunkedReadError::Refused(e)),
            Err(Stop::Database(e)) => match failure {
                FailedChunk::Abort => return Err(ChunkedReadError::Database(e)),
                FailedChunk::Skip => {
                    log::warn!("[{label}] track query failed: {e}");
                }
                FailedChunk::Mark => {
                    log::error!("[{label}] track query failed: {e}");
                    marked.push(MarkedChunk {
                        ids: chunk.iter().map(|id| id.as_ref().to_string()).collect(),
                        reason: format!("track query failed: {e}"),
                    });
                }
            },
        }
        if row_failures > 0 {
            // The failed rows carry no id, so every id the chunk did not
            // answer is unresolved rather than known to be absent.
            marked.push(MarkedChunk {
                ids: chunk.iter().map(|id| id.as_ref().to_string()).collect(),
                reason: format!("track row read failed for {row_failures} rows in this batch"),
            });
        }
        visit(TrackChunkEvent::ChunkDone).map_err(ChunkedReadError::Refused)?;
    }
    Ok(marked)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Expected behaviour: one `?` per parameter, comma separated with no spaces and no
    /// trailing comma, and nothing for zero.
    #[test]
    fn question_marks_has_one_mark_per_parameter() {
        assert_eq!(question_marks(0), "");
        assert_eq!(question_marks(1), "?");
        assert_eq!(question_marks(3), "?,?,?");
    }

    /// Scenario: a database holding one table of three columns. Expected behaviour:
    /// a table that is there is found and one that is not is not.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn table_exists_finds_only_the_tables_that_are_there() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE present (id TEXT, note TEXT, length INTEGER);")
            .unwrap();
        assert!(table_exists(&conn, "present").unwrap());
        assert!(!table_exists(&conn, "absent").unwrap());
    }

    /// Scenario: the same table. Expected behaviour: a column that is there is found,
    /// one that is not is not, and a column of a table that is missing is not either.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn has_column_finds_only_the_columns_that_are_there() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE present (id TEXT, note TEXT, length INTEGER);")
            .unwrap();
        assert!(has_column(&conn, "present", "note").unwrap());
        assert!(!has_column(&conn, "present", "absent").unwrap());
        assert!(!has_column(&conn, "absent", "id").unwrap());
    }

    /// Scenario: the same table. Expected behaviour: its columns come back in the order
    /// the table declares them, and a missing table has none.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn column_names_lists_the_columns_in_declaration_order() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE present (id TEXT, note TEXT, length INTEGER);")
            .unwrap();
        assert_eq!(
            column_names(&conn, "present").unwrap(),
            ["id", "note", "length"]
        );
        assert!(column_names(&conn, "absent").unwrap().is_empty());
    }

    /// Scenario: more ids than one chunk, with a stored row that raises when it is read
    /// (`bad`, in the third chunk of two ids). Expected behaviour: `Skip` returns the
    /// rows of the other chunks and reports nothing, `Mark` also returns them and
    /// reports the failed chunk's ids, `Abort` returns the database error, and a refusal
    /// from `begin` or `visit` stops the read with the caller's error.
    fn chunk_fixture() -> (rusqlite::Connection, Vec<String>) {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE stored (activity_id TEXT PRIMARY KEY, track_data BLOB);
             CREATE VIEW gps_tracks AS SELECT activity_id,
                 CASE WHEN activity_id = 'a4' THEN abs(-9223372036854775808)
                      ELSE track_data END AS track_data FROM stored;",
        )
        .unwrap();
        let ids: Vec<String> = (0..6).map(|i| format!("a{i}")).collect();
        for id in &ids {
            conn.execute(
                "INSERT INTO stored VALUES (?, ?)",
                rusqlite::params![id, id.as_bytes()],
            )
            .unwrap();
        }
        (conn, ids)
    }

    fn collect(
        conn: &rusqlite::Connection,
        ids: &[String],
        failure: FailedChunk,
    ) -> (
        Vec<String>,
        usize,
        Result<Vec<MarkedChunk>, ChunkedReadError<()>>,
    ) {
        let mut rows = Vec::new();
        let mut done = 0;
        let marked = read_track_chunks(
            conn,
            ids,
            2,
            failure,
            "test",
            || Ok::<(), ()>(()),
            |event| {
                match event {
                    TrackChunkEvent::Row { activity_id, blob } => {
                        assert_eq!(blob.unwrap(), activity_id.as_bytes());
                        rows.push(activity_id);
                    }
                    TrackChunkEvent::ChunkDone => done += 1,
                }
                Ok(())
            },
        );
        rows.sort();
        (rows, done, marked)
    }

    #[test]
    fn a_skipped_chunk_leaves_the_other_chunks_and_reports_nothing() {
        let (conn, ids) = chunk_fixture();
        let (rows, done, marked) = collect(&conn, &ids, FailedChunk::Skip);
        assert_eq!(rows, ["a0", "a1", "a2", "a3"]);
        assert_eq!(done, 3);
        assert_eq!(marked.unwrap(), vec![]);
    }

    #[test]
    fn a_marked_chunk_names_every_id_it_covered() {
        let (conn, ids) = chunk_fixture();
        let (rows, _, marked) = collect(&conn, &ids, FailedChunk::Mark);
        assert_eq!(rows, ["a0", "a1", "a2", "a3"]);
        let marked = marked.unwrap();
        assert_eq!(marked.len(), 1);
        assert_eq!(marked[0].ids, ["a4", "a5"]);
        assert!(marked[0].reason.contains("1 rows"), "{}", marked[0].reason);
    }

    #[test]
    fn an_aborted_read_returns_the_database_error_and_stops() {
        let (conn, ids) = chunk_fixture();
        let (rows, _, result) = collect(&conn, &ids, FailedChunk::Abort);
        assert!(matches!(result, Err(ChunkedReadError::Database(_))));
        assert_eq!(rows, ["a0", "a1", "a2", "a3"]);
    }

    #[test]
    fn a_failed_prepare_fails_every_chunk_under_each_policy() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let ids: Vec<String> = (0..5).map(|i| format!("a{i}")).collect();
        let (rows, done, skipped) = collect(&conn, &ids, FailedChunk::Skip);
        assert!(rows.is_empty());
        assert_eq!(done, 3);
        assert_eq!(skipped.unwrap(), vec![]);
        let (_, _, marked) = collect(&conn, &ids, FailedChunk::Mark);
        let marked: Vec<String> = marked.unwrap().into_iter().flat_map(|m| m.ids).collect();
        assert_eq!(marked, ids);
        let (_, _, aborted) = collect(&conn, &ids, FailedChunk::Abort);
        assert!(matches!(aborted, Err(ChunkedReadError::Database(_))));
    }

    #[test]
    fn a_refusal_from_begin_or_visit_stops_the_read() {
        let (conn, ids) = chunk_fixture();
        let mut begun = 0;
        let refused = read_track_chunks(
            &conn,
            &ids,
            2,
            FailedChunk::Skip,
            "test",
            || {
                begun += 1;
                if begun == 2 { Err("suspended") } else { Ok(()) }
            },
            |_| Ok(()),
        );
        assert_eq!(refused, Err(ChunkedReadError::Refused("suspended")));
        assert_eq!(begun, 2);

        let mut seen = 0;
        let refused = read_track_chunks(
            &conn,
            &ids,
            2,
            FailedChunk::Skip,
            "test",
            || Ok::<(), &str>(()),
            |event| {
                if let TrackChunkEvent::Row { .. } = event {
                    seen += 1;
                    if seen == 2 {
                        return Err("full");
                    }
                }
                Ok(())
            },
        );
        assert_eq!(refused, Err(ChunkedReadError::Refused("full")));
        assert_eq!(seen, 2);
    }
}
