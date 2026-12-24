#!/usr/bin/env python3
"""Compare a recording's stored top speed with a windowed mean of its distance.

Usage: measure-recorded-top-speed.py FILE.fit [FILE.fit ...]

Reads each FIT file's record messages (timestamp, distance, speed) and its
session maximum, then prints the stored maximum beside the highest mean speed
over 3 s and 5 s windows of the distance stream.
"""
import struct
import sys

RECORD, SESSION = 20, 18
SIZES = {0: 1, 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 7: 1, 8: 4, 9: 8, 10: 1, 11: 2, 12: 4, 13: 1, 14: 8, 15: 8, 16: 8}
FORMATS = {1: "b", 2: "B", 0: "B", 3: "h", 4: "H", 5: "i", 6: "I", 11: "H", 12: "I"}
INVALID = {"B": 0xFF, "H": 0xFFFF, "I": 0xFFFFFFFF, "b": 0x7F, "h": 0x7FFF, "i": 0x7FFFFFFF}


def messages(data):
    """Yield (global message number, {field number: value}) for each data message."""
    header = data[0]
    pos, end = header, header + struct.unpack_from("<I", data, 4)[0]
    definitions = {}
    while pos < end:
        head = data[pos]
        pos += 1
        if head & 0x80:
            local, is_definition, has_developer = (head >> 5) & 0x3, False, False
        else:
            local, is_definition, has_developer = head & 0x0F, bool(head & 0x40), bool(head & 0x20)
        if is_definition:
            order = ">" if data[pos + 1] else "<"
            number = struct.unpack_from(order + "H", data, pos + 2)[0]
            count = data[pos + 4]
            pos += 5
            fields = [tuple(data[pos + 3 * i : pos + 3 * i + 3]) for i in range(count)]
            pos += 3 * count
            developer = 0
            if has_developer:
                extra = data[pos]
                developer = sum(data[pos + 1 + 3 * i + 1] for i in range(extra))
                pos += 1 + 3 * extra
            definitions[local] = (order, number, fields, developer)
            continue
        order, number, fields, developer = definitions[local]
        values = {}
        for field, size, base in fields:
            fmt = FORMATS.get(base & 0x1F)
            if fmt and SIZES[base & 0x1F] == size:
                value = struct.unpack_from(order + fmt, data, pos)[0]
                if value != INVALID[fmt]:
                    values[field] = value
            pos += size
        pos += developer
        yield number, values


def windowed_max(times, distances, window):
    """Highest mean speed over the shortest span of at least `window` seconds."""
    best, start = 0.0, 0
    for i in range(len(times)):
        while start + 1 < i and times[i] - times[start + 1] >= window:
            start += 1
        span = times[i] - times[start]
        # A span far longer than the window crosses a pause or a signal gap.
        if window <= span <= 3 * window:
            best = max(best, (distances[i] - distances[start]) / span)
    return best


def measure(path):
    with open(path, "rb") as handle:
        data = handle.read()
    times, distances, speeds, session_max = [], [], [], None
    for number, values in messages(data):
        if number == RECORD and 253 in values and 5 in values:
            times.append(values[253])
            distances.append(values[5] / 100.0)
            speed = values.get(73, values.get(6))
            speeds.append(speed / 1000.0 if speed is not None else float("nan"))
        elif number == SESSION:
            session_max = values.get(124, values.get(15))
    stored = session_max / 1000.0 if session_max is not None else float("nan")
    readings = [s for s in speeds if s == s]
    sample_max = max(readings, default=float("nan"))
    w3, w5 = windowed_max(times, distances, 3), windowed_max(times, distances, 5)
    gaps = sorted(b - a for a, b in zip(times, times[1:]))
    median_gap = gaps[len(gaps) // 2] if gaps else 0
    over = sum(1 for s in readings if w5 > 0 and s > 1.1 * w5)
    peak = speeds.index(sample_max) if readings else 0
    peak_gap = times[peak] - times[peak - 1] if peak > 0 else 0
    peak_step = distances[peak] - distances[peak - 1] if peak > 0 else 0.0
    print(
        f"{path}: samples {len(times)}, median gap {median_gap} s, total {distances[-1] if distances else 0:.0f} m\n"
        f"  session max {stored:.2f} m/s, sample max {sample_max:.2f} m/s\n"
        f"  3 s window max {w3:.2f} m/s, 5 s window max {w5:.2f} m/s\n"
        f"  stored over 5 s window: {stored / w5 if w5 else float('nan'):.2f}x, samples over 1.1x the 5 s max: {over}\n"
        f"  peak sample: {peak_step:.1f} m in {peak_gap} s (whole seconds in the file)"
    )


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for argument in sys.argv[1:]:
        measure(argument)
