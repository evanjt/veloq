# Example clients for the Veloq link

The link is how a computer reads the library on the phone. Nothing is
installed on the phone beyond the app: the computer pairs once by a QR code
the phone scans, and then talks to the phone directly over an encrypted
WebRTC data channel. The library stays on the phone and is read from it on
request.

These examples are the protocol made runnable. Veloq ships no bridge, REST
layer or localhost server, and anything of that kind is the athlete's own.

## How a computer reaches the phone

1. **Setup goes through the relay** at `wss://auth.veloq.fit/link/<room>`. The
   relay passes the offer and the answer between the two and keeps nothing.
2. **Each end learns its public address** from a public STUN server
   (`stun.cloudflare.com:3478`), which sees that address and no data.
3. **The two then talk directly.** The relay is not used again until the next
   reconnect. The channel is DTLS, and each side checks the other's certificate
   against the fingerprint it paired with.

The phone answers only while Veloq is in the foreground. A client that cannot
reach the phone says so and tells the person to open Veloq on the phone.

## Pairing once

The first run draws an invitation as a QR code in the terminal. In Veloq, open the
Linked devices screen, scan the code within two minutes and accept the
prompt on the phone. The computer keeps its certificate, the pairing secret and
the phone's fingerprint in a private file, `veloq-link.json` in the config
directory (`VELOQ_LINK_STATE` names another). Every later run reconnects from
that file with no QR. The Python example keeps its own file,
`veloq-link-python.json`, since its certificate is held as PEM, and each client
pairs as a separate linked device.

The invitation asks `read` only. A computer cannot ask to delete.

## The Rust examples

They are the package `veloq-link-example` in `rust/`, on the `veloq-link` crate
that the engine itself uses for the proof, the room, the reply frames and STUN.

    cargo run -p veloq-link-example --bin veloq-link-read

pairs when the state file is missing, then prints the newest activities, this
week against last, the fitness screen and the newest activity's record.

    cargo run -p veloq-link-example --bin veloq-link-agent

is a Model Context Protocol server on stdio. Pair with `veloq-link-read` first.
It offers tools that return what the engine has already summarised (`library`,
`activities`, `activity`, `activity_detail`, `this_week`, `daily_load`,
`wellness`, `best_efforts`) and connects to the phone on the first call. Add it
to an agent as a stdio server running that command.

The date windows a read takes (`feed.summary`, `fitness.screen`,
`fitness.wellness`) come from the client's clock in wall-clock seconds: the
local date and time read as if they were UTC. `veloq_link::window` does that
arithmetic once. The zone offset comes from `VELOQ_UTC_OFFSET_SECONDS`, or from
`date +%z`.

A read costs a round trip, about 28 ms on a phone against a 7 ms network, and
asks in flight arrive a few milliseconds apart. `Connection::ask_all` sends up
to 16 at once, the most the phone allows, so a client reading several things
asks for them together.

## The Go example

`go/` is a client on [pion](https://github.com/pion/webrtc) v4, Go 1.24 or later.
It pairs, reconnects and reads as the Rust tools do. Its pairing lives in
`veloq-link-go.json`, so it never shares a certificate with them.

From `modules/veloqrs/rust`, as the Rust commands above:

    cd veloqrs/examples/link/go
    go run .

pairs when the state file is missing and draws the invitation as a QR code. It
then prints the time and size of each read on stderr, and the results as JSON
on stdout. `--state PATH` names another state file.

    go run . --self-check

recomputes the derivations and frame reads in `vectors.json` and exits 0 when
they agree, 1 when one differs. It needs no phone. The vault suite
`src/__tests__/scripts/linkGoExample.vault.test.ts` runs it.

## The Python example

`python/client.py` pairs, reconnects and reads from Python, with `link.py` beside
it holding the protocol pieces. It needs `aiortc`, `websockets`, `cryptography`
and `qrcode`, which `python/pyproject.toml` names. From `python/`:

    uv run client.py

or, in a virtual environment with those four installed, `python3 client.py`.
The first run prints the QR code. Later runs reconnect with no QR and read
`link.hello`, `feed.page`, `feed.summary`, `fitness.screen` and the newest
activity's `activity.detail`, printing each reply's size and time. `--linger
SECONDS` stays connected after the reads, so a farewell from the phone is
printed with its reason.

aiortc takes no certificate in its configuration, so `link.py` puts the kept one
into the peer connection's private list. That line is the one place the example
depends on aiortc's internals, and it is marked where it is made. aiortc also
gathers candidates inside `setLocalDescription` without the page's cap, so a
first offer can wait for STUN for several seconds.

`python3 client.py --self-check` recomputes every derivation in `vectors.json`
from the standard library alone and exits non-zero, naming what differs.

## What each language implements

A client in another language repeats these derivations from their definitions in
`veloq_link::pairing` and `veloq_link::frames`, and checks them against
`vectors.json`, which the engine writes from the same code:

    cargo run -q -p veloqrs --example link_vectors_json > veloqrs/examples/link/vectors.json

The method list is generated into `web/connect/methods.json`, with each read's
parameters and answer in `web/connect/schema.d.ts`.

## The Node example

The client in `node/` uses node-datachannel for the WebRTC peer and Node's own
WebSocket for the relay, so it needs Node 22 or later and `openssl` on the
`PATH`. Install once, then run it:

    cd node && npm install
    node client.mjs

The first run draws the invitation as a QR code on stderr and prints the library
to stdout as JSON. Each read's size and time go to stderr. Every later run
reconnects with no QR. The state directory is `$VELOQ_LINK_NODE_STATE`, or
`veloq-link-node` in `$XDG_CONFIG_HOME` (`~/.config` when that is unset). It holds
the certificate as `cert.pem` and `key.pem`, made once with `openssl`, and the
pairing secret and the phone's fingerprint in `pairing.json`. `--no-stun` offers
host addresses only.

    node client.mjs --self-check

re-derives the room, fingerprint, proofs and reply frames of `vectors.json` with
Node's own crypto and needs no install. It exits non-zero and names the
derivation that differs.

The derivations and the frame reassembly are in `protocol.mjs`, the relay, the
WebRTC offer and the session in `link.mjs`, and the pairing and the reads in
`client.mjs`.

## Tests

    cargo test -p veloq-link --features client,vault
    cargo test -p veloq-link-example
    npx jest --config config/jest.config.js --selectProjects tooling --testPathPatterns linkPythonExampleSelfCheck

The last runs the Python self-check against the committed vectors.

The pairing, reconnect and read flow runs against the phone's side of the link in
process, in the engine's own tests: `cargo test -p veloqrs --lib link_client`.
