"""Fetch an intervals.icu library for the duplicate measurement.

Reads EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID from the .env named as
the first argument, and writes under the directory named as the second:
activities.json (the list as served), orig/<id> (each upload as received) and
recoded/<id>.fit (each re-encoded copy). Two workers 0.3 s apart stay under
the limiter. Nothing here prints the key.
"""
import base64, json, os, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor

env = dict(l.strip().split("=", 1) for l in open(sys.argv[1]) if "=" in l)
out = sys.argv[2]
what = sys.argv[3:] or ["list", "orig", "recoded"]
key, athlete = env["EXPO_PUBLIC_API_KEY"], env["EXPO_PUBLIC_ATHLETE_ID"]
auth = "Basic " + base64.b64encode(f"API_KEY:{key}".encode()).decode()
base = "https://intervals.icu/api/v1"

def get(path):
    for attempt in range(6):
        try:
            req = urllib.request.Request(base + path, headers={"Authorization": auth, "User-Agent": "curl/8"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(10 * (attempt + 1)); continue
            if e.code in (404, 422):
                return None
            raise
        except Exception:
            time.sleep(3)
    return None

if "list" in what:
    body = get(f"/athlete/{athlete}/activities?oldest=2000-01-01&newest=2100-01-01")
    open(f"{out}/activities.json", "wb").write(body)
acts = json.load(open(f"{out}/activities.json"))
print("activities", len(acts))

def pull(kind, suffix, ext):
    os.makedirs(f"{out}/{kind}", exist_ok=True)
    def one(a):
        dest = f"{out}/{kind}/{a['id']}{ext}"
        if os.path.exists(dest): return 1
        time.sleep(0.3)
        b = get(f"/activity/{a['id']}/{suffix}")
        if b is None: return 0
        open(dest, "wb").write(b); return 1
    with ThreadPoolExecutor(2) as pool:
        got = sum(pool.map(one, acts))
    print(kind, got, "of", len(acts))

if "orig" in what: pull("orig", "file", "")
if "recoded" in what: pull("recoded", "fit-file", ".fit")
