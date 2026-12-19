"""Pack a fetched library into archives of the shapes whole-account exports take.

Argument: the directory fetch.py wrote. Writes there:

device-export.zip    a device maker's account export: a zip whose rides sit in
                     inner zips of a few hundred FITs each, beside JSON
                     summaries naming each ride by its start, and files that
                     are not rides.
platform-export.zip  a training platform's archive: activities/<n>.<ext>.gz
                     beside an activities.csv naming each file, and files that
                     are not rides.
recoded.zip          every ride written again by another program.
truth.tsv            sha256 of each file's bytes, the collection, the server id.

The layouts are written from the public description of such exports, not
copied from one, so a real archive may differ.
"""
import calendar, csv, gzip, hashlib, io, json, os, sys, time, zipfile

root = sys.argv[1]
acts = {a["id"]: a for a in json.load(open(f"{root}/activities.json"))}
truth = open(f"{root}/truth.tsv", "w")

def kind(b):
    if b[8:12] == b".FIT": return "fit"
    if b[:2] == b"\x1f\x8b": return "gz"
    head = b[:2048]
    if b"<gpx" in head: return "gpx"
    if b"<TrainingCenterDatabase" in head: return "tcx"
    return "bin"

def begin_ms(a):
    return calendar.timegm(time.strptime(a["start_date"][:19], "%Y-%m-%dT%H:%M:%S")) * 1000

orig = []
for name in sorted(os.listdir(f"{root}/orig")):
    b = open(f"{root}/orig/{name}", "rb").read()
    orig.append((name, kind(b), b))
    truth.write(f"{hashlib.sha256(b).hexdigest()}\torig\t{name}\t{kind(b)}\n")
print("originals", len(orig), {k: sum(1 for o in orig if o[1] == k) for k in {o[1] for o in orig}})

# The device maker's export.
with zipfile.ZipFile(f"{root}/device-export.zip", "w", zipfile.ZIP_STORED) as outer:
    part = 500
    for at in range(0, len(orig), part):
        inner = io.BytesIO()
        with zipfile.ZipFile(inner, "w", zipfile.ZIP_DEFLATED) as z:
            for n, (name, ext, b) in enumerate(orig[at:at + part], at):
                z.writestr(f"athlete@example.org_{100000000 + n}.{ext}", b)
        outer.writestr(f"ACCOUNT/Uploaded-Files/UploadedFiles_0-_Part{at // part + 1}.zip", inner.getvalue())
    summaries = [{"activityId": 100000000 + n, "name": acts[name].get("name"),
                  "beginTimestamp": begin_ms(acts[name]), "activityType": acts[name].get("type")}
                 for n, (name, _, _) in enumerate(orig)]
    outer.writestr("ACCOUNT/Fitness/athlete_0_summarizedActivities.json",
                   json.dumps([{"summarizedActivitiesExport": summaries}]))
    outer.writestr("ACCOUNT/Wellness/2024-01-01_2024-04-10_sleepData.json", "[]")
    outer.writestr("ACCOUNT/User/user_profile.json", "{}")
    outer.writestr("ACCOUNT/Aggregator/hydration.csv", "date,ml\n2024-01-01,500\n")
    outer.writestr("customer.json", "{}")

# The training platform's archive.
with zipfile.ZipFile(f"{root}/platform-export.zip", "w", zipfile.ZIP_STORED) as z:
    index = io.StringIO()
    w = csv.writer(index)
    w.writerow(["Activity ID", "Activity Date", "Activity Name", "Activity Type",
                "Activity Description", "Elapsed Time", "Distance", "Filename"])
    for n, (name, ext, b) in enumerate(orig):
        a = acts[name]
        file = f"activities/{9000000000 + n}.{ext}.gz"
        z.writestr(file, gzip.compress(b, 6, mtime=0))
        w.writerow([7000000000 + n, a.get("start_date"), a.get("name"), a.get("type"),
                    a.get("description") or "", a.get("elapsed_time"), a.get("distance"), file])
    z.writestr("activities.csv", index.getvalue())
    z.writestr("profile.csv", "Athlete ID,Email\n1,athlete@example.org\n")
    z.writestr("bikes.csv", "Bike Name\nRoad\n")
    z.writestr("media/photo-1.jpg", b"\xff\xd8\xff\xe0" + b"\0" * 64)
    z.writestr("routes/route-1.gpx", '<?xml version="1.0"?><gpx version="1.1"><rte><rtept lat="46.5" lon="6.6"/></rte></gpx>')

if os.path.isdir(f"{root}/recoded"):
    with zipfile.ZipFile(f"{root}/recoded.zip", "w", zipfile.ZIP_DEFLATED) as z:
        count = 0
        for name in sorted(os.listdir(f"{root}/recoded")):
            b = open(f"{root}/recoded/{name}", "rb").read()
            z.writestr(name, b)
            truth.write(f"{hashlib.sha256(b).hexdigest()}\trecoded\t{name[:-4]}\t{kind(b)}\n")
            count += 1
    print("recoded", count)
for f in ("device-export.zip", "platform-export.zip", "recoded.zip"):
    if os.path.exists(f"{root}/{f}"): print(f, os.path.getsize(f"{root}/{f}") // 1024, "KB")
