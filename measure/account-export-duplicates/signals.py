"""Which figures identify one ride across a file and a server activity.

Arguments: the data directory and a scenario whose library imported the
originals with no sync (its import_seen holds what each file says of itself).
Truth: the file fetched under a server id is that activity's ride. Two server
activities whose times overlap by more than half the shorter are counted as one
effort held twice by the server, so a file matching either is no false merge.
"""
import calendar, collections, json, sqlite3, sys, time

root, scenario = sys.argv[1:3]
db = sqlite3.connect(f"file:{root}/db/{scenario}.db?mode=ro", uri=True)
acts = json.load(open(f"{root}/activities.json"))
unix = lambda s: calendar.timegm(time.strptime(s[:19], "%Y-%m-%dT%H:%M:%S"))
server = {a["id"]: (unix(a["start_date"]), a.get("elapsed_time") or 0, a.get("type"), a.get("distance") or 0) for a in acts}
files = {}
seen = {r[0]: r[1:] for r in db.execute("SELECT sha256, start_utc, elapsed_s, sport, device_serial, created_unix FROM import_seen")}
for line in open(f"{root}/truth.tsv"):
    sha, c, aid, _ = line.rstrip("\n").split("\t")
    if c == "orig" and sha in seen and seen[sha][0] is not None: files[aid] = seen[sha]
print("files with a start", len(files), "of", len(server))

def overlap(a0, ad, b0, bd):
    return max(0, min(a0 + ad, b0 + bd) - max(a0, b0))
order = sorted(server.items(), key=lambda kv: kv[1][0])
same = collections.defaultdict(set)
for i, (ia, (s, d, t, _)) in enumerate(order):
    for ib, (s2, d2, t2, _) in order[i + 1:]:
        if s2 > s + d: break
        if min(d, d2) > 0 and overlap(s, d, s2, d2) > 0.5 * min(d, d2):
            same[ia].add(ib); same[ib].add(ia)
print("server activities sharing their time with another:", len(same),
      "types", collections.Counter(tuple(sorted((server[a][2], server[b][2]))) for a in same for b in same[a] if a < b).most_common(6))
serials = collections.Counter(f[3] for f in files.values())
print("files with no serial", serials.get(None, 0), "distinct serials", len(serials) - (None in serials))
pair = collections.Counter((f[3], f[4]) for f in files.values() if f[3] and f[4])
print("device pairs shared by several files", sum(1 for n in pair.values() if n > 1))

FAMILY = {"VirtualRide": "Ride", "GravelRide": "Ride", "MountainBikeRide": "Ride", "EBikeRide": "Ride",
          "VirtualRun": "Run", "TrailRun": "Run", "Treadmill": "Run"}
fam = lambda t: FAMILY.get(t, t)
by_start = sorted((v[0], k) for k, v in server.items())
import bisect
starts = [s for s, _ in by_start]
def near(t, width):
    lo, hi = bisect.bisect_left(starts, t - width), bisect.bisect_right(starts, t + width)
    return [k for _, k in by_start[lo:hi]]
rules = {
    "start within 60 s, same sport (today)": lambda f, k: abs(f[0] - server[k][0]) <= 60 and (f[2] == server[k][2] or "Other" in (f[2], server[k][2])),
    "start within 60 s, same sport family": lambda f, k: abs(f[0] - server[k][0]) <= 60 and (fam(f[2]) == fam(server[k][2]) or "Other" in (f[2], server[k][2])),
    "start within 60 s, any sport": lambda f, k: abs(f[0] - server[k][0]) <= 60,
    "start within 10 min, same family": lambda f, k: abs(f[0] - server[k][0]) <= 600 and fam(f[2]) == fam(server[k][2]),
    "times overlap over half the shorter, any sport": lambda f, k: min(f[1] or 0, server[k][1]) > 0 and overlap(f[0], f[1] or 0, *server[k][:2]) > 0.5 * min(f[1] or 0, server[k][1]),
    "overlap over half, same family": lambda f, k: fam(f[2]) == fam(server[k][2]) and min(f[1] or 0, server[k][1]) > 0 and overlap(f[0], f[1] or 0, *server[k][:2]) > 0.5 * min(f[1] or 0, server[k][1]),
}
for name, rule in rules.items():
    missed = false = several = 0; missed_types = collections.Counter()
    for aid, f in files.items():
        hits = [k for k in near(f[0], 86400) if rule(f, k)]
        if aid not in hits and not (same[aid] & set(hits)):
            missed += 1; missed_types[(f[2], server[aid][2])] += 1
        wrong = [k for k in hits if k != aid and k not in same[aid]]
        false += bool(wrong)
        several += len(hits) > 1
    print(f"{name}: missed {missed} false {false} several candidates {several}", missed_types.most_common(5))
gaps = sorted(abs(f[0] - server[a][0]) for a, f in files.items())
print("start gap file to its own activity: 0 s", sum(g == 0 for g in gaps), "1-60 s", sum(0 < g <= 60 for g in gaps), "61-600 s", sum(60 < g <= 600 for g in gaps), "over", sum(g > 600 for g in gaps))
el = sorted(abs((f[1] or 0) - server[a][1]) for a, f in files.items())
print("elapsed gap: 0-5 s", sum(g <= 5 for g in el), "6-60", sum(5 < g <= 60 for g in el), "over", sum(g > 60 for g in el))

# A tiered rule: the exact sport within 60 s first, then the sport family, then
# any sport; several candidates in a tier are narrowed to those whose elapsed
# time is within 2 % or 10 s of the file's, and one left is the ride.
def tiered(f):
    close = [k for k in near(f[0], 60)]
    tiers = [[k for k in close if f[2] == server[k][2]],
             [k for k in close if fam(f[2]) == fam(server[k][2]) or "Other" in (f[2], server[k][2])],
             close]
    for tier in tiers:
        if len(tier) == 1: return tier
        if len(tier) > 1:
            fits = [k for k in tier if abs((f[1] or 0) - server[k][1]) <= max(10, 0.02 * server[k][1])]
            return fits if len(fits) == 1 else tier
    return []
missed = false = several = 0; kinds = collections.Counter()
for aid, f in files.items():
    hits = tiered(f)
    if len(hits) > 1: several += 1; kinds[("several", f[2], server[aid][2])] += 1
    elif not hits: missed += 1; kinds[("missed", f[2], server[aid][2])] += 1
    elif hits[0] != aid:
        if hits[0] in same[aid]: kinds[("the server's other copy", f[2], server[aid][2])] += 1
        else: false += 1; kinds[("false", f[2], server[aid][2])] += 1
print(f"tiered by sport, narrowed by elapsed time: missed {missed} false {false} several {several}", kinds.most_common(12))
