#!/usr/bin/env python3
"""Reference reader for the sealed backup format, version 1.

This script and the module docs of `modules/veloqrs/rust/veloqrs/src/persistence/seal/`
are the format's public specification. The script opens every kind of sealed
file from the spec alone, and `src/__tests__/scripts/unsealReference.test.ts`
runs it against the golden vectors under `tests/fixtures/sealed/`, so a change
to the format that the spec does not follow fails a test.

Needs Python 3.9 or later with `cryptography` and `argon2-cffi`.

Container
---------
    offset  size   field
    0       8      magic, ASCII `VQSEALED`
    8       2      format version, u16 little-endian, 1
    10      4      header length n, u32 little-endian, at most 65536
    14      n      header, UTF-8 JSON
    14+n    rest   AES-256-GCM(DEK, payload nonce, aad = bytes 0..14+n, plaintext)

The ciphertext ends in the 16-byte GCM tag. The associated data is the bytes as
stored, so a reader never re-serialises the header.

Header (every field required, no other field allowed; byte fields are standard
base64 with padding):
    kind     "record" | "pack" | "manifest" | "wellness" | "activity" |
             "library-key"
    kdf      {alg: "argon2id", version: 19, m_kib, t, p, salt (16 bytes)}
    cipher   "aes-256-gcm"
    key_id   8 bytes, names the data key and groups the archives of one library
    wraps    list of {by: "secret" | "recovery" | "platform", nonce (12 bytes),
             wrapped (48 bytes)}; a role appears at most once. A record and a
             library key have at least one wrap. A pack, a manifest, a
             wellness object and an activity object have none.
    payload  {nonce (12 bytes), encoding}, the encoding being "record-zip" for
             a record or an activity object, "pack-zip" for a pack,
             "manifest-json" for a manifest, "wellness-json" for a wellness
             object and "library-key" for a library key

Cost bounds a reader accepts before deriving anything: p 1 to 4, t 1 to 16,
m_kib from 8*p to 262144. Argon2 version 19 is 0x13.

Data key and wraps
------------------
A random 32-byte data key (DEK) seals the payload. A wrap is the DEK sealed with
AES-256-GCM under a 32-byte wrapping key (KEK), under the wrap's nonce, with the
associated data `key_id || role` where role is the ASCII text `secret`,
`recovery` or `platform`. The wrapped field is the 32-byte ciphertext followed
by the 16-byte tag.

The KEK of a `secret` or `recovery` wrap is Argon2id (version 0x13, the header's
m_kib, t and p, 32-byte output, no secret key and no associated data) over the secret with the header's salt. The secret is
text: its bytes are its UTF-8 encoding in Unicode normal form C, with nothing
trimmed or case-folded, so a composed and a decomposed spelling of one
passphrase open the same backup. Text that is not valid UTF-8 is used as given.
A recovery key is tried as given and then as normalised text: whitespace and
hyphens removed and letters upper-cased, which is the form a library hashes a
recovery key in, so the grouped form it prints opens the backup.

The KEK of a `platform` wrap is HKDF-SHA256 (RFC 5869) over the 32-byte key the
operating system keeps for the athlete, with an empty salt and the info
`veloq-sealed-platform-wrap-v1 || key_id || "platform"`, 32 bytes of output. It
runs no Argon2id.

A pack, a manifest, a wellness object and an activity object are sealed under
the DEK alone and carry no wrap: the key file, which holds the wraps, is a
record's header, so the DEK for a pack comes from opening a record of the same
`key_id`, from the platform key, or from the DEK itself.

Record
------
The payload is a zip with `record.json` and the rides' files. Its reader is the
app's restore path and is not described further here.

Pack
----
The payload is a zip holding `pack.json` and, for each ride, one entry
`<ride key>/<kind file>`. `pack.json` is JSON
`{"format": 1, "month": "YYYY-MM", "rides": [...]}` and each ride is
`{"key", "source", "start", "kinds"}`, `kinds` listing the entry file names
present for that ride in this order. A ride key is one path level: not empty,
at most 200 bytes, not `.` or `..`, with no `/`, `\\` or control character. The
zip holds exactly the entries the index lists plus `pack.json`.

Entry kinds, by file name:
    original.fit    the recording as the device or service produced it
    original.gpx    the recording as a GPX file, for a ride whose kept original is one
    original.tcx    the recording as a TCX file, for a ride whose kept original is one
    original.health.json
                    a session read from a health store, as the JSON it was kept in
    streams.bin     the engine's own encoding of the ride's streams
    activity.fit    a standard FIT file built from the ride's stored rows, for
                    a ride that keeps no original

The object is named `veloq-pack-<key_id as lowercase base32, no padding>-
<YYYY-MM>.sealed`.

Manifest
--------
The payload is JSON `{"format": 1, "packs": [...], "activity": {...}}`; each
pack is `{"name", "month", "bytes", "rides", "keys"}`: the pack object's name,
its month, its length in bytes, its ride count and its ride keys in index
order. The field `activity` is optional and names the activity object the
packs go with as `{"name", "bytes"}`, its object name and its length in bytes.
A manifest with no activity object leaves the field out. The object is named
`veloq-packs-<key_id as lowercase base32>.manifest.sealed`. The manifest and a
pack are authenticated one by one, so a reader checks that a pack's name,
month, length and keys match its listing.

Wellness
--------
The payload is JSON `{"format": 1, "tables": [...]}`; each table is
`{"name", "columns", "rows"}`, `rows` a list of rows each holding one cell per
column in order. A cell is `null`, `{"integer": n}`, `{"real": "<16 hex
digits>"}` (the IEEE 754 binary64 bits, most significant first), `{"text":
"..."}` or `{"blob": "<standard base64>"}`. The tables are every one the
library's wellness scope names, with only the rows of that scope. The object is
named `veloq-wellness-<key_id as lowercase base32>.sealed`.

Activity
--------
The payload is a record zip, the same bytes a record's payload is, holding the
activity rows the library names. Its reader is the app's restore path and is not
described further here. The object is named
`veloq-activity-<key_id as lowercase base32>.sealed`, and the manifest's
`activity` field lists it.

Library key
-----------
The payload is 48 bytes, the library file's 32-byte key and then its 16-byte
salt, followed by the library's id as UTF-8. The wraps are the backup key's, so
the recovery key or the platform key opens it. A reader gives the key to the
library whose id follows it and to no other. The object is kept beside the
library on the phone, inside the file `routes.db.keys`, and is never uploaded.

Rules for later versions: a reader dispatches on the version and on every
header field and never on a default; a later version is added beside this one
and never changes what version 1 means.

Usage
-----
    unseal-reference.py FILE (--secret TEXT | --dek-hex HEX | --platform-key-hex HEX)
                        [--out PATH] [--extract DIR] [--dek-out PATH]

`--secret` tries every wrap that is not `platform`. The plaintext goes to
`--out`, or to standard output; `--extract` also unpacks a pack's zip into DIR. `--dek-out` writes the data key
as hex, which opens the packs and manifest of the same library with `--dek-hex`.
"""

import argparse
import base64
import hashlib
import hmac
import io
import json
import struct
import sys
import zipfile
from pathlib import Path
from unicodedata import normalize

from argon2.low_level import Type, hash_secret_raw
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAGIC = b"VQSEALED"
PREFIX_LEN = 14
MAX_HEADER_LEN = 64 * 1024
PLATFORM_INFO = b"veloq-sealed-platform-wrap-v1"
ENCODINGS = {
    "record": "record-zip",
    "pack": "pack-zip",
    "manifest": "manifest-json",
    "wellness": "wellness-json",
    "activity": "record-zip",
    "library-key": "library-key",
}
HEADER_FIELDS = {"kind", "kdf", "cipher", "key_id", "wraps", "payload"}
KDF_FIELDS = {"alg", "version", "m_kib", "t", "p", "salt"}
WRAP_FIELDS = {"by", "nonce", "wrapped"}
PAYLOAD_FIELDS = {"nonce", "encoding"}


class SealError(Exception):
    pass


def field_bytes(value, size, name):
    try:
        raw = base64.b64decode(value, validate=True)
    except (TypeError, ValueError):
        raise SealError(f"{name} is not standard base64")
    if len(raw) != size:
        raise SealError(f"{name} is not {size} bytes")
    return raw


def exact(obj, fields, name):
    if not isinstance(obj, dict) or set(obj) != fields:
        raise SealError(f"{name} does not have exactly the fields the format names")
    return obj


def parse(data):
    if data[:8] != MAGIC:
        raise SealError("not a sealed backup")
    if len(data) < PREFIX_LEN:
        raise SealError("cut short")
    (version,) = struct.unpack_from("<H", data, 8)
    if version != 1:
        raise SealError(f"unsupported version {version}")
    (header_len,) = struct.unpack_from("<I", data, 10)
    if header_len > MAX_HEADER_LEN:
        raise SealError("the header is too long")
    body = PREFIX_LEN + header_len
    if len(data) < body + 16:
        raise SealError("cut short")
    header = exact(json.loads(data[PREFIX_LEN:body]), HEADER_FIELDS, "the header")
    kdf = exact(header["kdf"], KDF_FIELDS, "kdf")
    payload = exact(header["payload"], PAYLOAD_FIELDS, "payload")
    kind = header["kind"]
    if kind not in ENCODINGS or payload["encoding"] != ENCODINGS[kind]:
        raise SealError("the encoding does not belong to the kind")
    if header["cipher"] != "aes-256-gcm" or kdf["alg"] != "argon2id" or kdf["version"] != 19:
        raise SealError("unsupported cipher or derivation")
    if not (1 <= kdf["p"] <= 4 and 1 <= kdf["t"] <= 16 and 8 * kdf["p"] <= kdf["m_kib"] <= 262144):
        raise SealError("the derivation cost is outside the format")
    wraps = []
    for wrap in header["wraps"]:
        exact(wrap, WRAP_FIELDS, "a wrap")
        if wrap["by"] not in ("secret", "recovery", "platform"):
            raise SealError("unknown wrap role")
        wraps.append(
            (wrap["by"], field_bytes(wrap["nonce"], 12, "nonce"), field_bytes(wrap["wrapped"], 48, "wrapped"))
        )
    if len({by for by, _, _ in wraps}) != len(wraps):
        raise SealError("a role is wrapped twice")
    if (kind in ("record", "library-key")) == (not wraps):
        raise SealError(
            "a record and a library key carry wraps and a pack, manifest, wellness or activity object carries none"
        )
    return {
        "kind": kind,
        "kdf": kdf,
        "salt": field_bytes(kdf["salt"], 16, "salt"),
        "key_id": field_bytes(header["key_id"], 8, "key_id"),
        "wraps": wraps,
        "payload_nonce": field_bytes(payload["nonce"], 12, "payload nonce"),
        "prefix": data[:body],
        "ciphertext": data[body:],
    }


def secret_kek(secret, parsed):
    kdf = parsed["kdf"]
    text = secret.encode("utf-8")
    if not text:
        raise SealError("a secret is required")
    return hash_secret_raw(
        text, parsed["salt"], time_cost=kdf["t"], memory_cost=kdf["m_kib"],
        parallelism=kdf["p"], hash_len=32, type=Type.ID, version=19,
    )


def platform_kek(key, parsed):
    prk = hmac.new(b"\0" * 32, key, hashlib.sha256).digest()
    info = PLATFORM_INFO + parsed["key_id"] + b"platform" + b"\x01"
    return hmac.new(prk, info, hashlib.sha256).digest()


def unwrap(parsed, kek, roles):
    for by, nonce, wrapped in parsed["wraps"]:
        if by not in roles:
            continue
        try:
            return AESGCM(kek).decrypt(nonce, wrapped, parsed["key_id"] + by.encode())
        except InvalidTag:
            continue
    raise SealError("the key opens no wrap")


def normalise_recovery_key(text):
    return "".join(c for c in text if not c.isspace() and c != "-").upper()


def open_with_secret(parsed, secret):
    tried = [secret]
    normalised = normalise_recovery_key(secret)
    if normalised != secret:
        tried.append(normalised)
    for text in tried:
        # Normal form C is applied here so the spec's rule has one place.
        try:
            return unwrap(parsed, secret_kek(normalize("NFC", text), parsed), {"secret", "recovery"})
        except SealError:
            continue
    raise SealError("the key opens no wrap")


def open_sealed(data, secret=None, dek=None, platform_key=None):
    """Return (kind, plaintext, dek)."""
    parsed = parse(data)
    if dek is None and secret is not None:
        dek = open_with_secret(parsed, secret)
    elif dek is None and platform_key is not None:
        dek = unwrap(parsed, platform_kek(platform_key, parsed), {"platform"})
    if dek is None:
        raise SealError("no key given")
    try:
        plaintext = AESGCM(dek).decrypt(parsed["payload_nonce"], parsed["ciphertext"], parsed["prefix"])
    except InvalidTag:
        raise SealError("the sealed backup is damaged")
    return parsed["kind"], plaintext, dek


def extract_zip(plaintext, target):
    target = Path(target)
    with zipfile.ZipFile(io.BytesIO(plaintext)) as archive:
        for name in archive.namelist():
            parts = name.split("/")
            if name.startswith("/") or "\\" in name or ".." in parts or "" in parts:
                raise SealError(f"unsafe entry name {name!r}")
        archive.extractall(target)


def main(argv):
    parser = argparse.ArgumentParser(description="Open a sealed backup file.")
    parser.add_argument("file")
    key = parser.add_mutually_exclusive_group(required=True)
    key.add_argument("--secret")
    key.add_argument("--dek-hex")
    key.add_argument("--platform-key-hex")
    parser.add_argument("--out")
    parser.add_argument("--extract")
    parser.add_argument("--dek-out")
    args = parser.parse_args(argv)
    try:
        kind, plaintext, dek = open_sealed(
            Path(args.file).read_bytes(),
            secret=args.secret,
            dek=bytes.fromhex(args.dek_hex) if args.dek_hex else None,
            platform_key=bytes.fromhex(args.platform_key_hex) if args.platform_key_hex else None,
        )
        if args.extract:
            extract_zip(plaintext, args.extract)
        if args.dek_out:
            Path(args.dek_out).write_text(dek.hex() + "\n")
    except SealError as error:
        print(f"unseal-reference: {error}", file=sys.stderr)
        return 1
    if args.out:
        Path(args.out).write_bytes(plaintext)
    else:
        sys.stdout.buffer.write(plaintext)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
