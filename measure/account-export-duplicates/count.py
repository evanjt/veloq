"""Count, in one scenario's library, the rides kept once, twice or lost.

Arguments: the data directory, the scenario name, the collection whose files
are the truth ("orig" or "recoded"). A ride is one server id; its file is the
one fetched under that id. Once: the file's row is the row holding the id.
Twice: they are two rows. Merged wrongly: the file's row holds another id.
"""
import collections, json, sqlite3, sys

root, scenario, coll = sys.argv[1:4]
verbose = len(sys.argv) > 4
db = sqlite3.connect(f"file:{root}/db/{scenario}.db?mode=ro", uri=True)
acts = {a["id"]: a for a in json.load(open(f"{root}/activities.json"))}
sha_of = {}
for line in open(f"{root}/truth.tsv"):
    sha, c, aid, _ = line.rstrip("\n").split("\t")
    if c == coll: sha_of[aid] = sha
seen = {r[0]: (r[1], r[2]) for r in db.execute("SELECT sha256, outcome, activity_id FROM import_seen")}
holder = {}
for aid, row in db.execute("SELECT upstream_ref, activity_id FROM ride_sources WHERE kind='intervals'"):
    holder.setdefault(aid, set()).add(row)
bodies = {r[0] for r in db.execute("SELECT activity_id FROM activity_bodies")}
ident = {r[0]: r[1:] for r in db.execute("SELECT activity_id, device_serial, created_unix, start_local, start_utc, sport FROM ride_identity")}
tally = collections.Counter(); why = collections.Counter(); shown = 0
rows_of_file = collections.defaultdict(set)
for aid, sha in sha_of.items():
    outcome, frow = seen.get(sha, (None, None))
    hrows = {r for r in holder.get(aid, set()) if r in bodies} or ({aid} if aid in bodies else set())
    synced = bool(db.execute("SELECT 1 FROM ride_sources WHERE kind='intervals' LIMIT 1").fetchone())
    if frow is None or frow not in bodies:
        tally["file made no row: " + str(outcome)] += 1; continue
    rows_of_file[frow].add(aid)
    if not synced:
        tally["file stored, no sync"] += 1; continue
    if not hrows:
        tally["server row lost"] += 1
    elif frow in hrows:
        tally["once"] += 1
    else:
        other = [u for u, in db.execute("SELECT upstream_ref FROM ride_sources WHERE kind='intervals' AND activity_id=?", (frow,))]
        if other:
            tally["merged wrongly"] += 1
        else:
            tally["twice"] += 1
        a = acts[aid]; fi = ident.get(frow); hi = ident.get(next(iter(hrows)))
        gap = (fi[3] - hi[3]) if fi and hi and fi[3] and hi[3] else None
        lgap = (fi[2] - hi[2]) if fi and hi else None
        why[(a.get("type"), fi[4] if fi else None, hi[4] if hi else None,
             "utc gap %s" % ("none" if gap is None else "0" if gap == 0 else "<=60" if abs(gap) <= 60 else ">60"),
             "local gap %s" % ("none" if lgap is None else "0" if lgap == 0 else "<=60" if abs(lgap) <= 60 else ">60"),
             outcome, "other id" if other else "")] += 1
        if verbose and shown < 40:
            shown += 1; print(aid, a.get("type"), a.get("start_date"), a.get("start_date_local"), "file", fi, "server", hi, outcome, other)
print(scenario, dict(tally))
shared = {r: a for r, a in rows_of_file.items() if len(a) > 1}
print("  rows holding the files of several server ids:", len(shared))
for k, n in why.most_common(30): print("  ", n, k)
print("  rows", len(bodies))
