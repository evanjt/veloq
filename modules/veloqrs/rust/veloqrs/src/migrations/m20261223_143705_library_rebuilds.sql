-- Why a library was rebuilt, kept in the fresh file the rebuild made. The old
-- file is moved aside and its log line is out of reach on a release build, so
-- this is the one record the phone can show. The last five are kept. `taken`
-- marks the ones the app has already been told about.
CREATE TABLE IF NOT EXISTS library_rebuilds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at_ms INTEGER NOT NULL,
    cause TEXT NOT NULL,
    sqlite_code INTEGER,
    message TEXT NOT NULL DEFAULT '',
    migration TEXT,
    old_schema_version INTEGER,
    old_user_version INTEGER,
    build TEXT NOT NULL,
    quarantined_file TEXT NOT NULL,
    history INTEGER NOT NULL DEFAULT 0,
    geometry INTEGER NOT NULL DEFAULT 0,
    pins INTEGER NOT NULL DEFAULT 0,
    sections INTEGER NOT NULL DEFAULT 0,
    intents INTEGER NOT NULL DEFAULT 0,
    recordings INTEGER NOT NULL DEFAULT 0,
    route_names INTEGER NOT NULL DEFAULT 0,
    rides_carried INTEGER NOT NULL DEFAULT 0,
    rides_lost INTEGER NOT NULL DEFAULT 0,
    settings INTEGER NOT NULL DEFAULT 0,
    settings_unread INTEGER NOT NULL DEFAULT 0,
    taken INTEGER NOT NULL DEFAULT 0
);
