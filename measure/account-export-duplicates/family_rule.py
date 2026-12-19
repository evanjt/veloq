"""The rule the measurement recommends, over both encodings of every ride.

Arguments: the data directory, the engine's sport.rs, and a scenario whose
library imported the originals and the re-encoded copies with no sync. The
rule: a start within 60 s and the exact sport, else the same sport family as
sport.rs lists it (Other on either side matching any); several candidates in
a tier are narrowed to the one whose elapsed time is within 2 % or 10 s.
"""
import bisect, calendar, collections, json, re, sqlite3, sys, time

root, sport_rs, scenario = sys.argv[1:4]
src = open(sport_rs).read()
lists = {m.group(1): re.findall(r'"(\w+)"', m.group(2)) for m in re.finditer(r"const (FAMILY_\w+): &\[&str\] = &\[(.*?)\];", src, re.S)}
family = {s: name for name, sports in lists.items() for s in sports}
fam = lambda t: family.get(t, "FAMILY_OTHER")
db = sqlite3.connect(f"file:{root}/db/{scenario}.db?mode=ro", uri=True)
unix = lambda s: calendar.timegm(time.strptime(s[:19], "%Y-%m-%dT%H:%M:%S"))
server = {a["id"]: (unix(a["start_date"]), a.get("elapsed_time") or 0, a.get("type")) for a in json.load(open(f"{root}/activities.json"))}
by_start = sorted((v[0], k) for k, v in server.items()); starts = [s for s, _ in by_start]
seen = {r[0]: r[1:] for r in db.execute("SELECT sha256, start_utc, elapsed_s, sport FROM import_seen")}

def pick(f, tiers):
    lo, hi = bisect.bisect_left(starts, f[0] - 60), bisect.bisect_right(starts, f[0] + 60)
    close = [k for _, k in by_start[lo:hi]]
    for tier in tiers:
        hits = [k for k in close if tier(f[2], server[k][2])]
        if len(hits) > 1:
            fits = [k for k in hits if abs((f[1] or 0) - server[k][1]) <= max(10, 0.02 * server[k][1])]
            if len(fits) == 1: hits = fits
        if hits: return hits
    return []
exact = lambda a, b: a == b
other = lambda a, b: "Other" in (a, b)
same_family = lambda a, b: fam(a) == fam(b) or "Other" in (a, b)
for coll in ("orig", "recoded"):
    for label, tiers in (("today", [exact, other]), ("recommended", [exact, same_family])):
        n = collections.Counter(); kinds = collections.Counter()
        for line in open(f"{root}/truth.tsv"):
            sha, c, aid, _ = line.rstrip("\n").split("\t")
            if c != coll or sha not in seen or seen[sha][0] is None: continue
            f = seen[sha]; hits = pick(f, tiers)
            verdict = "several" if len(hits) > 1 else "missed" if not hits else "right" if hits[0] == aid else "another activity"
            n[verdict] += 1
            if verdict != "right": kinds[(verdict, f[2], server[aid][2])] += 1
        print(coll, label, dict(n), kinds.most_common(6))
