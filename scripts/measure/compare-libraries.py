#!/usr/bin/env python3
"""Compare a library before and after an upgrade: sections, tracks and climb.

    python3 scripts/measure/compare-libraries.py <before.db> <after.db>

Reads both files read-only. A section's count is its rows not excluded, its
best the lowest lap time among them, its line the stored polyline bytes.
"""
import hashlib, sqlite3, sys

def open_ro(path):
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True)

def sections(conn):
    out = {}
    for sid, kind, dist, blob, visits in conn.execute(
        "SELECT id, section_type, distance_meters, polyline_blob, visit_count FROM sections"):
        out[sid] = dict(kind=kind, dist=dist, visits=visits,
                        line=hashlib.sha1(blob or b"").hexdigest()[:12], rows=0, best=None)
    for sid, n, best in conn.execute(
        "SELECT section_id, COUNT(*), MIN(lap_time) FROM section_activities "
        "WHERE excluded = 0 GROUP BY section_id"):
        if sid in out:
            out[sid]["rows"], out[sid]["best"] = n, best
    return out

def one(conn, sql):
    try:
        return conn.execute(sql).fetchall()
    except sqlite3.Error as e:
        return f"({e})"

before, after = open_ro(sys.argv[1]), open_ro(sys.argv[2])
b, a = sections(before), sections(after)
print("sections", len(b), "->", len(a), "| gone", len(set(b) - set(a)), "| new", len(set(a) - set(b)))
both = sorted(set(a) & set(b))
count = [s for s in both if a[s]["rows"] != b[s]["rows"]]
stored = [s for s in both if a[s]["visits"] != b[s]["visits"]]
best = [s for s in both if (a[s]["best"] is None) != (b[s]["best"] is None)
        or (a[s]["best"] is not None and abs(a[s]["best"] - b[s]["best"]) > 0.5)]
line = [s for s in both if a[s]["line"] != b[s]["line"]]
length = [s for s in both if abs(a[s]["dist"] - b[s]["dist"]) > 0.5]
emptied = [s for s in both if b[s]["rows"] > 0 and a[s]["rows"] == 0]
print("traversals", sum(v["rows"] for v in b.values()), "->", sum(v["rows"] for v in a.values()))
print("sections whose count moved", len(count), "| stored visit_count moved", len(stored),
      "| best moved", len(best), "| line bytes moved", len(line), "| length moved", len(length),
      "| left with no traversal", len(emptied))
deltas = sorted(a[s]["rows"] - b[s]["rows"] for s in count)
if deltas:
    print("count change: min", deltas[0], "median", deltas[len(deltas) // 2], "max", deltas[-1],
          "| lost", sum(1 for d in deltas if d < 0), "gained", sum(1 for d in deltas if d > 0))
slower = [a[s]["best"] - b[s]["best"] for s in best if a[s]["best"] is not None and b[s]["best"] is not None]
if slower:
    slower.sort()
    print("best change, seconds: min %.1f median %.1f max %.1f | slower %d faster %d | best gone %d" % (
        slower[0], slower[len(slower) // 2], slower[-1], sum(1 for d in slower if d > 0),
        sum(1 for d in slower if d < 0), sum(1 for s in best if a[s]["best"] is None)))
for label, conn in (("before", before), ("after", after)):
    print(label, "tracks by elevation source and state",
          one(conn, "SELECT elevation_source, elevation_state, COUNT(*) FROM gps_tracks GROUP BY 1, 2"))
    print(label, "climb total m, activities, with a climb",
          one(conn, "SELECT ROUND(SUM(elevation_gain)), COUNT(*), SUM(elevation_gain > 0) FROM activity_metrics"))
    print(label, "route groups", one(conn, "SELECT COUNT(*) FROM route_groups"),
          "records", one(conn, "SELECT COUNT(*) FROM section_history"))
moved = before.execute("SELECT activity_id, elevation_gain FROM activity_metrics").fetchall()
now = dict(after.execute("SELECT activity_id, elevation_gain FROM activity_metrics").fetchall())
print("activities whose climb moved", sum(1 for i, g in moved if i in now and abs(now[i] - g) > 0.5),
      "| activities gone", sum(1 for i, _ in moved if i not in now))
