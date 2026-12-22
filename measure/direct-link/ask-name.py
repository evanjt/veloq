"""Ask the local network for one `.local` name and print what answers.

    python3 ask-name.py <name.local> [A|AAAA] [--from ADDR] [--wait SECONDS] [--legacy]

Sends one multicast question from port 5353, or from a port the system picks
with `--legacy`, and prints every reply that names the question's name: the
milliseconds since the question, the sender, and each record. Exits 1 when
nothing answered.
"""

import socket
import struct
import sys
import time

GROUP, PORT = "224.0.0.251", 5353
TYPES = {"A": 1, "AAAA": 28}
NAMES = {1: "A", 28: "AAAA", 47: "NSEC", 12: "PTR", 33: "SRV", 16: "TXT"}


def encode(name):
    out = b""
    for label in name.rstrip(".").split("."):
        out += bytes([len(label)]) + label.encode()
    return out + b"\0"


def read_name(packet, at):
    labels, after, hops = [], None, 0
    while True:
        size = packet[at]
        if size == 0:
            at += 1
            break
        if size & 0xC0 == 0xC0:
            if after is None:
                after = at + 2
            at = ((size & 0x3F) << 8) | packet[at + 1]
            hops += 1
            if hops > 16:
                raise ValueError("pointer loop")
            continue
        labels.append(packet[at + 1 : at + 1 + size].decode(errors="replace").lower())
        at += 1 + size
    return ".".join(labels), after if after is not None else at


def records(packet):
    _, _, questions, answers, authority, additional = struct.unpack(">6H", packet[:12])
    at = 12
    for _ in range(questions):
        _, at = read_name(packet, at)
        at += 4
    for section, count in (("answer", answers), ("authority", authority), ("additional", additional)):
        for _ in range(count):
            name, at = read_name(packet, at)
            kind, _, ttl, size = struct.unpack(">HHIH", packet[at : at + 10])
            data = packet[at + 10 : at + 10 + size]
            at += 10 + size
            if kind == 1:
                text = socket.inet_ntoa(data)
            elif kind == 28:
                text = socket.inet_ntop(socket.AF_INET6, data)
            else:
                text = data.hex()
            yield section, name, NAMES.get(kind, str(kind)), ttl, text


def main():
    args = sys.argv[1:]
    legacy = "--legacy" in args
    source = args[args.index("--from") + 1] if "--from" in args else "0.0.0.0"
    wait = float(args[args.index("--wait") + 1]) if "--wait" in args else 3.0
    plain = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] not in ("--from", "--wait"))]
    name = plain[0].lower()
    kind = TYPES[plain[1] if len(plain) > 1 else "A"]

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    sock.bind(("", 0 if legacy else PORT))
    member = socket.inet_aton(GROUP) + socket.inet_aton(source)
    sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, member)
    sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(source))
    sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)

    question = struct.pack(">6H", 0x1234 if legacy else 0, 0, 1, 0, 0, 0) + encode(name) + struct.pack(">HH", kind, 1)
    start = time.monotonic()
    sock.sendto(question, (GROUP, PORT))
    seen = 0
    while True:
        left = wait - (time.monotonic() - start)
        if left <= 0:
            break
        sock.settimeout(left)
        try:
            packet, sender = sock.recvfrom(9000)
        except socket.timeout:
            break
        if not packet[2] & 0x80:
            continue
        found = [r for r in records(packet) if r[1] == name]
        if not found:
            continue
        seen += 1
        took = (time.monotonic() - start) * 1000
        print(f"{took:7.1f} ms from {sender[0]}:{sender[1]}, {len(packet)} bytes")
        for section, _, label, ttl, text in records(packet):
            print(f"    {section:10} {label:5} ttl {ttl:5} {text}")
    if not seen:
        print(f"no answer in {wait:.1f} s")
        sys.exit(1)


main()
