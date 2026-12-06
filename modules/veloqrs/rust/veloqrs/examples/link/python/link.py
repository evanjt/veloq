"""The link's protocol pieces and transport, shared by client.py and --self-check.

Every derivation here repeats the engine's definition in veloq-link: the room, the
proofs, the fingerprint spelling, the reply frames and the data channel. The vectors
file the engine writes checks each one. Standard library only, except where a function
imports a WebRTC, certificate or relay package at the point it is used.
"""

import asyncio
import base64
import gzip
import hashlib
import hmac
import json
import os
from datetime import timedelta
from pathlib import Path

RELAY, STUN, CHANNEL = "wss://auth.veloq.fit/link/", "stun:stun.cloudflare.com:3478", "veloq"
PROTOCOL, MIN_PROTOCOL, TTL = 3, 2, 120
VECTORS = Path(__file__).resolve().parent.parent / "vectors.json"
FAREWELL = {
    "background": "Veloq left the front of the phone: open Veloq and try again.",
    "switchedOff": "The link is switched off in Veloq: switch it on and try again.",
    "removed": "This device was removed in Veloq: pair it again.",
    "disconnected": "The connection was ended on the phone: open Veloq and try again.",
    "declined": "The pairing was declined on the phone.",
}
ENGINE = {
    "not linked": "This computer is not linked to the phone: pair it again.",
    "phone locked": "Veloq is not in front on the phone: open Veloq and try again.",
    "busy": "The phone has too many reads in flight: ask again.",
}


class LinkError(Exception):
    """A call on the link failed; the message is what the person should read."""


def field(data) -> bytes:
    data = data.encode() if isinstance(data, str) else data
    return len(data).to_bytes(4, "big") + data


def mac(secret: bytes, *parts: bytes) -> bytes:
    return hmac.new(secret, b"".join(parts), hashlib.sha256).digest()


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def room_for(secret: bytes, browser: str, phone: str) -> str:
    return b64(mac(secret, b"veloq link room", field(browser), field(phone)))


def proof(secret: bytes, role: str, browser: str, phone: str) -> bytes:
    return mac(secret, field(role), field(browser), field(phone))


def fingerprint(der: bytes) -> str:
    return "sha-256 " + ":".join(f"{byte:02X}" for byte in hashlib.sha256(der).digest())


def sdp_fingerprint(sdp: str) -> str | None:
    """The first a=fingerprint line of an SDP, spelled as the pins are kept."""
    for line in sdp.splitlines():
        if line.strip().startswith("a=fingerprint:"):
            name, hex_ = line.strip()[len("a=fingerprint:") :].split(" ", 1)
            return f"{name.lower()} {hex_.strip().upper()}"
    return None


def frames(reply: str) -> list[bytes]:
    """The binary frames the engine sends a reply as: 10-byte header, 16 KiB at most."""
    rid = json.loads(reply).get("id")
    rid = rid if isinstance(rid, int) and 0 < rid < 2**32 else 0
    body, flags = reply.encode(), 0
    if len(body) > 4096:
        body, flags = gzip.compress(body, compresslevel=6, mtime=0), 1
    size = 16 * 1024 - 10
    chunks = [body[at : at + size] for at in range(0, len(body), size)] or [b""]
    return [
        bytes([1, flags | (2 if n == len(chunks) - 1 else 0)])
        + rid.to_bytes(4, "big")
        + n.to_bytes(4, "big")
        + chunk
        for n, chunk in enumerate(chunks)
    ]


class Reassembler:
    """Joins the frames of replies in flight, which may interleave, into (id, text)."""

    def __init__(self):
        self.partial = {}

    def push(self, message: bytes):
        if len(message) < 10 or message[0] != 1 or message[1] & 4:
            raise LinkError("the phone sent a frame this client does not read")
        flags, rid = message[1], int.from_bytes(message[2:6], "big")
        seq = int.from_bytes(message[6:10], "big")
        held = self.partial.setdefault(rid, {"next": 0, "gzip": 0, "body": b""})
        if seq != held["next"]:
            del self.partial[rid]
            raise LinkError("a frame arrived out of its place in the reply")
        held["next"] += 1
        held["gzip"] |= flags & 1
        held["body"] += message[10:]
        if not flags & 2:
            return None
        done = self.partial.pop(rid)
        body = gzip.decompress(done["body"]) if done["gzip"] else done["body"]
        return rid, body.decode()


def own_fingerprint(cert) -> str:
    from cryptography.hazmat.primitives.serialization import Encoding

    return fingerprint(cert.public_bytes(Encoding.DER))


def new_identity():
    """A P-256 certificate and key. The phone pins its fingerprint, so it is kept."""
    import datetime

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID

    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "veloq-link-python")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now)
        .not_valid_after(now + timedelta(days=3650))
        .sign(key, hashes.SHA256())
    )
    return key, cert


def state_path() -> Path:
    if os.environ.get("VELOQ_LINK_STATE"):
        return Path(os.environ["VELOQ_LINK_STATE"])
    base = os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"
    return Path(base) / "veloq-link-python.json"


def save_state(key, cert, secret: bytes, phone: str) -> None:
    from cryptography.hazmat.primitives import serialization as s

    path = state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    text = {
        "certificate": cert.public_bytes(s.Encoding.PEM).decode(),
        "privateKey": key.private_bytes(
            s.Encoding.PEM, s.PrivateFormat.PKCS8, s.NoEncryption()
        ).decode(),
        "secret": b64(secret),
        "phone": phone,
    }
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as file:
        json.dump(text, file)


def load_state():
    path = state_path()
    if not path.exists():
        return None
    from cryptography import x509
    from cryptography.hazmat.primitives.serialization import load_pem_private_key

    text = json.loads(path.read_text())
    key = load_pem_private_key(text["privateKey"].encode(), None)
    cert = x509.load_pem_x509_certificate(text["certificate"].encode())
    return key, cert, unb64(text["secret"]), text["phone"]


class Link:
    """One data channel: asks matched to replies by id, and the phone's farewell."""

    def __init__(self, pc):
        self.pc = pc
        self.channel = pc.createDataChannel(CHANNEL)
        self.opened, self.gone = asyncio.Event(), asyncio.Event()
        self.reason, self.protocol, self.next_id, self.waiting = None, MIN_PROTOCOL, 0, {}
        self.frames = Reassembler()
        self.channel.on("open", self.opened.set)
        self.channel.on("close", lambda: self.end(None))
        self.channel.on("message", self.on_message)
        pc.on("connectionstatechange", self.on_state)

    def on_state(self):
        if self.pc.connectionState in ("failed", "closed"):
            self.end(None)

    def on_message(self, message):
        # The phone frames its unasked messages, the farewell among them, under id 0.
        if isinstance(message, bytes):
            done = self.frames.push(message)
            if not done:
                return
            rid, value = done[0], json.loads(done[1])
        else:
            value = json.loads(message)
            rid = value.get("id")
        if value.get("event") == "farewell":
            self.end(FAREWELL.get(value.get("reason"), "The phone ended the connection."))
        elif "event" not in value:
            self.answer(rid, value)

    def answer(self, rid, reply):
        future = self.waiting.pop(rid, None)
        if future and not future.done():
            future.set_result(reply)

    def end(self, reason):
        self.reason = self.reason or reason or "The connection was lost: open Veloq on the phone."
        self.gone.set()
        for future in self.waiting.values():
            if not future.done():
                future.set_exception(LinkError(self.reason))
        self.waiting.clear()

    async def ask(self, method, params=None, *, versioned=True, wait=30):
        """One request. Unversioned asks are the pairing ones and `link.hello`."""
        if self.gone.is_set():
            raise LinkError(self.reason)
        self.next_id += 1
        rid = self.next_id
        message = {"id": rid, "method": method, "params": params}
        if versioned:
            message["protocol"] = self.protocol
        future = asyncio.get_running_loop().create_future()
        self.waiting[rid] = future
        self.channel.send(json.dumps(message))
        try:
            reply = await asyncio.wait_for(future, wait)
        except TimeoutError:
            raise LinkError("the phone did not answer in time: open Veloq on it") from None
        finally:
            self.waiting.pop(rid, None)
        if reply.get("error") == "version":
            raise LinkError(
                f"the phone speaks versions {reply['minProtocol']} to {reply['maxProtocol']}"
            )
        if "error" in reply:
            raise LinkError(ENGINE.get(reply["error"], f"the phone refused: {reply['error']}"))
        return reply["result"]


async def exchange(room: str, offer: str, wait: float) -> dict:
    """Join the relay's room, send the offer once the phone is in it, return the answer."""
    import websockets

    async with websockets.connect(RELAY + room) as relay, asyncio.timeout(wait):
        async for text in relay:
            message = json.loads(text)
            if message.get("type") == "peer":
                await relay.send(offer)
            elif message.get("type") == "answer":
                return message
            elif message.get("type") == "bye":
                raise LinkError("the phone left the room: open Veloq and try again")
    raise LinkError("the phone did not answer in time: open Veloq on it")


async def open_link(key, cert, room: str, expected: str | None, wait: float):
    """Offer on `room` with the kept certificate. Returns the open link and the phone's pin."""
    from aiortc import (
        RTCCertificate,
        RTCConfiguration,
        RTCIceServer,
        RTCPeerConnection,
        RTCSessionDescription,
    )

    pc = RTCPeerConnection(RTCConfiguration(iceServers=[RTCIceServer(STUN)]))
    # aiortc takes no certificate: it mints one in __init__ and reads this list when it
    # builds DTLS. The kept certificate replaces that list so the phone pins the
    # fingerprint it paired with. Remove this line once aiortc accepts a certificate.
    pc._RTCPeerConnection__certificates = [RTCCertificate(key=key, cert=cert)]
    link = Link(pc)
    try:
        # Gathers every candidate, STUN included, before the offer is sent.
        await pc.setLocalDescription(await pc.createOffer())
        offer = json.dumps({"type": "offer", "sdp": pc.localDescription.sdp})
        answer = await exchange(room, offer, wait)
        phone = sdp_fingerprint(answer["sdp"])
        if expected and phone != expected:
            raise LinkError("another phone answered: not the one this computer paired with")
        await pc.setRemoteDescription(RTCSessionDescription(sdp=answer["sdp"], type="answer"))
        await asyncio.wait_for(link.opened.wait(), 15)
        return link, phone
    except BaseException:
        await pc.close()
        raise
