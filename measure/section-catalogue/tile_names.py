"""List the names a basemap vector tile carries in its place and road-name layers.

    tile_names.py TILEJSON_URL LAT LNG ZOOM [ZOOM ...]

Fetches the tile over the point at each zoom and prints, per layer, how many
features carry a name and the names themselves. A measurement of what place
context the basemap source holds at each zoom, with no dependency beyond the
standard library.
"""
import gzip
import json
import math
import sys
import urllib.request


def varint(buf, i):
    out = shift = 0
    while True:
        b = buf[i]
        i += 1
        out |= (b & 0x7F) << shift
        if not b & 0x80:
            return out, i
        shift += 7


def fields(buf):
    i = 0
    while i < len(buf):
        key, i = varint(buf, i)
        num, wire = key >> 3, key & 7
        if wire == 0:
            val, i = varint(buf, i)
        elif wire == 2:
            size, i = varint(buf, i)
            val = buf[i:i + size]
            i += size
        elif wire == 5:
            val = buf[i:i + 4]
            i += 4
        elif wire == 1:
            val = buf[i:i + 8]
            i += 8
        else:
            raise ValueError(wire)
        yield num, wire, val


def packed(buf):
    i = 0
    while i < len(buf):
        v, i = varint(buf, i)
        yield v


def layer_names(layer, key_name):
    name, keys, values, features = "", [], [], []
    for num, _, val in fields(layer):
        if num == 1:
            name = val.decode()
        elif num == 2:
            features.append(val)
        elif num == 3:
            keys.append(val.decode())
        elif num == 4:
            text = None
            for n, w, v in fields(val):
                if n == 1 and w == 2:
                    text = v.decode()
            values.append(text)
    found = []
    for feature in features:
        tags = []
        for num, wire, val in fields(feature):
            if num == 2 and wire == 2:
                tags = list(packed(val))
        props = {keys[tags[i]]: values[tags[i + 1]] for i in range(0, len(tags) - 1, 2)}
        if props.get(key_name):
            found.append(props[key_name])
    return name, len(features), found


def tile_xy(lat, lng, z):
    n = 2 ** z
    x = int((lng + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n)
    return x, y


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "tile-name-probe"})
    body = urllib.request.urlopen(req, timeout=30).read()
    return gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body


def main():
    source, lat, lng = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
    template = json.loads(get(source))["tiles"][0]
    for z in map(int, sys.argv[4:]):
        x, y = tile_xy(lat, lng, z)
        tile = get(template.format(z=z, x=x, y=y))
        print(f"z{z} {x}/{y}: {len(tile)} bytes")
        for num, _, val in fields(tile):
            if num != 3:
                continue
            name, count, found = layer_names(val, "name")
            if name in ("place", "transportation_name"):
                unique = sorted(set(found))
                print(f"  {name}: {count} features, {len(found)} named, {len(unique)} distinct")
                print("   ", ", ".join(unique[:40]))


main()
