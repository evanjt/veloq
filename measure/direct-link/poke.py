"""Send the probe what a stranger on the network could, and count its replies.

    python3 poke.py <address>
"""

import json
import os
import secrets
import socket
import struct
import subprocess
import sys
import tempfile
import time

from browser import PROBE

ADDRESS = sys.argv[1]
PORT = 47800
COOKIE = bytes.fromhex("2112a442")


def attribute(kind: int, value: bytes) -> bytes:
    padding = b"\0" * (-len(value) % 4)
    return struct.pack(">HH", kind, len(value)) + value + padding


def binding_request(*attributes: bytes) -> bytes:
    body = b"".join(attributes)
    return struct.pack(">HH", 0x0001, len(body)) + COOKIE + os.urandom(12) + body


log = tempfile.NamedTemporaryFile("r", suffix=".log")
probe = subprocess.Popen(
    [PROBE, f"{ADDRESS}:{PORT}", secrets.token_hex(32), "--pin", "sha-256 " + ":".join(["00"] * 32)],
    stdout=open(log.name, "w"),
    stderr=subprocess.STDOUT,
)
time.sleep(0.4)
ufrag = json.loads(open(log.name).readline())["ufrag"]
cases = {
    "empty datagram": b"",
    "random bytes": os.urandom(200),
    "binding request, no username": binding_request(),
    "binding request, another username": binding_request(attribute(0x0006, b"someoneelse:abcd")),
    "binding request, right username, no integrity": binding_request(
        attribute(0x0006, f"{ufrag}:abcd".encode()), attribute(0x0024, os.urandom(4))
    ),
    "binding request, right username, wrong integrity": binding_request(
        attribute(0x0006, f"{ufrag}:abcd".encode()),
        attribute(0x0024, os.urandom(4)),
        attribute(0x802A, os.urandom(8)),
        attribute(0x0008, os.urandom(20)),
    ),
    "dtls client hello shape": bytes([22, 254, 253]) + os.urandom(120),
}
sender = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sender.bind((ADDRESS, 0))
sender.settimeout(1.0)
replies = {}
for name, datagram in cases.items():
    sender.sendto(datagram, (ADDRESS, PORT))
    try:
        reply, _ = sender.recvfrom(2000)
        replies[name] = len(reply)
    except TimeoutError:
        replies[name] = 0
probe.terminate()
print(json.dumps({"replyBytes": replies, "probe": open(log.name).read().splitlines()[1:]}, indent=1))
