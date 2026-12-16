"""Times the counts the library state read runs beside its source list, over a synthetic library.

Usage: python3 scripts/measure-library-state.py MIGRATIONS_DIR
"""
import re, sqlite3, statistics, sys, time, pathlib
d = pathlib.Path(sys.argv[1])
view = (d / "m20261214_074415_ride_holders.sql").read_text()
view = view[view.index("CREATE VIEW"):]
FATES = """SELECT
 (SELECT count(*) FROM activities a WHERE EXISTS (SELECT 1 FROM ride_holders h WHERE h.activity_id=a.id AND h.connected AND h.kind='intervals')),
 (SELECT count(*) FROM activities a WHERE NOT EXISTS (SELECT 1 FROM ride_holders h WHERE h.activity_id=a.id AND h.connected AND h.kind='intervals')),
 (SELECT count(DISTINCT activity_id) FROM ride_holders WHERE kind='file')"""
LIST = "SELECT kind,scheme,account_ref,enabled,added_at,removed_at,last_success_at,last_error FROM library_sources ORDER BY enabled DESC, kind"
def ms(c, q, n=40):
    out = []
    for _ in range(n):
        t = time.perf_counter(); c.execute(q).fetchall(); out.append((time.perf_counter() - t) * 1000)
    return statistics.median(out), max(out)
for rides in (500, 1650, 5000, 10000):
    c = sqlite3.connect(":memory:")
    c.executescript("""CREATE TABLE activities(id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE library_sources(kind TEXT PRIMARY KEY NOT NULL, scheme TEXT, account_ref TEXT, enabled INTEGER, added_at INTEGER, removed_at INTEGER, last_success_at INTEGER, last_error TEXT, cursor_json TEXT);
    CREATE TABLE ride_sources(activity_id TEXT NOT NULL, kind TEXT NOT NULL, account_ref TEXT NOT NULL DEFAULT '', upstream_ref TEXT NOT NULL, first_seen INTEGER NOT NULL, gone_at INTEGER, PRIMARY KEY(kind,account_ref,upstream_ref));
    CREATE INDEX idx_ride_sources_activity ON ride_sources(activity_id);
    INSERT INTO library_sources(kind,account_ref,enabled,added_at) VALUES('intervals','a1',1,0),('garmin','g1',1,0),('files',NULL,1,0);""")
    c.executescript(view)
    for i in range(rides):
        c.execute("INSERT INTO activities VALUES(?)", (f"i{i}",))
        c.execute("INSERT INTO ride_sources VALUES(?,?,?,?,0,NULL)", (f"i{i}", "intervals", "a1", f"i{i}"))
        if i % 2: c.execute("INSERT INTO ride_sources VALUES(?,?,?,?,0,NULL)", (f"i{i}", "garmin", "g1", str(i)))
        if i % 10 == 0: c.execute("INSERT INTO ride_sources VALUES(?,?,?,?,0,NULL)", (f"i{i}", "file", "", f"f{i}"))
    print(rides, "fates median/max ms %.2f/%.2f" % ms(c, FATES), "list %.4f/%.4f" % ms(c, LIST))
