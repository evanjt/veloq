#!/usr/bin/env python3
"""The share of samples that carry a heart rate, over a spread of the library.

Takes every nth activity so that about the asked number are read, and writes
the shares to <data>/coverage.json for measure.py. Prints a count only.

    python3 coverage.py <.env> <data> [sample, default 200]
"""
import base64, json, sys, time, urllib.request, urllib.error

env = dict(l.strip().split("=", 1) for l in open(sys.argv[1]) if "=" in l)
out = sys.argv[2]
want = int(sys.argv[3]) if len(sys.argv) > 3 else 200
auth = "Basic " + base64.b64encode(f"API_KEY:{env['EXPO_PUBLIC_API_KEY']}".encode()).decode()


def get(path):
    for attempt in range(6):
        try:
            req = urllib.request.Request("https://intervals.icu/api/v1" + path, headers={"Authorization": auth, "User-Agent": "curl/8"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(10 * (attempt + 1))
                continue
            return None
        except Exception:
            time.sleep(3)
    return None


acts = [a for a in json.load(open(f"{out}/activities.json")) if a.get("start_date")]
shares = []
for a in acts[:: max(1, len(acts) // want)]:
    time.sleep(0.3)
    body = get(f"/activity/{a['id']}/streams?types=time,heartrate")
    if body is None:
        continue
    s = {x["type"]: x["data"] for x in json.loads(body)}
    n = len(s.get("time") or [])
    if n:
        shares.append(sum(1 for v in s.get("heartrate") or [] if v) / n)
json.dump(shares, open(f"{out}/coverage.json", "w"))
print("sampled", len(shares))
