"""Print every record said on the local name group for a few seconds.

    python3 hear-names.py [--from ADDR] [--wait SECONDS]

One line per record with the milliseconds since the start, whether the packet
was a question or a reply, the record's name and its type. Shows what a
responder says unasked.
"""

import socket
import struct
import sys
import time

GROUP, PORT = "224.0.0.251", 5353
NAMES = {1: "A", 28: "AAAA", 47: "NSEC", 12: "PTR", 33: "SRV", 16: "TXT", 255: "ANY"}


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
        labels.append(packet[at + 1 : at + 1 + size].decode(errors="replace"))
        at += 1 + size
    return ".".join(labels), after if after is not None else at


def main():
    args = sys.argv[1:]
    source = args[args.index("--from") + 1] if "--from" in args else "0.0.0.0"
    wait = float(args[args.index("--wait") + 1]) if "--wait" in args else 5.0
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
    sock.bind(("", PORT))
    sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(GROUP) + socket.inet_aton(source))
    start = time.monotonic()
    while True:
        left = wait - (time.monotonic() - start)
        if left <= 0:
            break
        sock.settimeout(left)
        try:
            packet, sender = sock.recvfrom(9000)
        except socket.timeout:
            break
        took = (time.monotonic() - start) * 1000
        reply = bool(packet[2] & 0x80)
        _, _, questions, answers, authority, additional = struct.unpack(">6H", packet[:12])
        at = 12
        try:
            for _ in range(questions):
                name, at = read_name(packet, at)
                kind = struct.unpack(">H", packet[at : at + 2])[0]
                at += 4
                print(f"{took:7.0f} ms {sender[0]} question {NAMES.get(kind, kind)} {name}")
            for _ in range(answers + authority + additional):
                name, at = read_name(packet, at)
                kind, _, _, size = struct.unpack(">HHIH", packet[at : at + 10])
                at += 10 + size
                print(f"{took:7.0f} ms {sender[0]} {'reply' if reply else 'known'}    {NAMES.get(kind, kind)} {name}")
        except (IndexError, struct.error, ValueError):
            print(f"{took:7.0f} ms {sender[0]} unreadable packet of {len(packet)} bytes")


main()
