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
   Both addresses can be your own. `veloq-link-relay` runs a relay on a port you
   choose (plain WebSocket, so put a TLS proxy in front for `wss`), and
   `VELOQ_RELAY` and `VELOQ_STUN` point the Python, Node and Go clients at them
   (the Rust client also takes `--relay URL` and `--stun HOST:PORT`). The QR
   invitation then carries both, so the phone meets the client there and keeps
   the relay with the link for its reconnect room. A typed code carries
   neither, so the phone's own relay setting must name the same relay.
3. **The two then talk directly.** The relay is not used again until the next
   reconnect. The channel is DTLS, and each side checks the other's certificate
   against the fingerprint it paired with.

**Or without the relay, on the same network.** A client that knows the phone's
address derives the phone's side of the connection itself, from the pairing
secret and both fingerprints (`direct` in `vectors.json`), and sets it as the
answer to its own offer. Nothing is exchanged before the DTLS handshake, and no
STUN server is asked. This needs the phone and the computer on one network,
Veloq open in front with the direct connection switch on, and the phone's
address, which comes from the phone's hello or from the athlete. The phone
announces nothing on the network, so nothing finds it unasked. A client tries
the kept address first, waits 3 seconds and goes on to the relay when the
channel does not open.

**A first pairing without the relay.** While a scanned invitation is open, the
listener also admits its client under credentials derived from the invitation's
secret and the client's fingerprint alone (`pairing` in `vectors.json`). A
client that cannot connect to a certificate it does not know, as a browser
cannot, makes a P-256 key, signs a fixed certificate template with it, and puts
the key and the signature in the invitation's `dtls` field: 160 bytes, the
private scalar, the point's `x` and `y`, then the signature's `r` and `s`. The
phone presents that certificate to that client while it pairs, and the client
names its fingerprint (`pairing.certificateHex` is the template filled in). The
client proves over the certificate its handshake showed; the phone proves over
its own and names it in its answer to `pair.prove`, and that is the one the
client keeps. Reconnects present the phone's own certificate.

The phone answers only while Veloq is in the foreground. A client that cannot
reach the phone says so and tells the person to open Veloq on the phone.

## Pairing once

The Python package pairs by a short code with `connect_and_list.py --code`. In
Veloq, open the Linked devices screen, type the code within two minutes and allow
the prompt on the phone. A code carries no rights, so a client states the ones it
asks in the `scope` field of `pair.prove` and one that states none asks `read`.
The package asks `read` by default, and a denied or expired code leaves nothing
pinned.

The Rust and Go examples still print a QR code to scan. The computer keeps its certificate, the pairing secret and
the phone's fingerprint in a private file, `veloq-link.json` in the config
directory (`VELOQ_LINK_STATE` names another). Every later run reconnects from
that file with no QR. The Python package, `python/veloq-link`, is this crate
compiled as a module and keeps the same record in its own file,
`veloq-link-python.json`, and each client pairs as a separate linked device.

The invitation asks `read` only. A computer may ask `delete`, which the athlete grants separately.

## The Rust examples

They are the package `veloq-link-example` in `veloq-link-client/`, beside the engine crates, on the `veloq-link` crate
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

### Reaching the phone with no helper server

On the same network the Rust, Python, Node and Go clients can skip the relay. In Veloq, switch direct
connection on in the link settings and keep the app in front. Run
`veloq-link-read` once through the relay: the phone's hello names the address
and port it listens at (`direct`) and any others, such as one on a VPN
(`directOthers`), and the client keeps them in the state file as
`phoneAddresses`. From then on a reconnect tries those addresses first, each
from the address of the computer that routes to it, and goes on to the relay
after 3 seconds without hearing from the phone. An attempt the phone answers
gets 15 seconds, so a slow path completes. Veloq shows the same address under Linked
devices while the switch is on, so the athlete can type it in. Passed on the
first run, it pairs the Rust client with no relay at all:

    cargo run -p veloq-link-example --bin veloq-link-read -- --phone 192.0.2.20:29170

While the athlete scans the invitation, the phone's listener also admits that
client under credentials derived from the invitation's secret and the
client's fingerprint (`pairing_credentials`), so the client tries the address
until the invitation expires. It cannot know the phone's certificate before
the handshake, so it reads the one presented and proves the pairing over it,
and the phone's proof must verify over the same fingerprint before anything
else is asked. The Python, Node and Go clients and the Connect page still
pair through the relay.

`--phone` overrides the kept address, and `VELOQ_LINK_PHONE=192.0.2.20:29170`
does the same for scripts. Either wins over the kept address. With `VELOQ_LINK_DIRECT_ONLY=1`
the relay is never contacted, and a phone that does not answer at the address
fails the run with a message naming it. The phone announces nothing on the
network, so the address comes from the hello or from the athlete.

The Python client takes the address as `connect(address=...)`. The Node and Go
clients read `VELOQ_LINK_PHONE` only. All of them keep the address
in their own state files as `phoneAddress`: `veloq-link-python.json`,
`pairing.json` in the Node state directory and `veloq-link-go.json`. The Python
package uses the crate's own derivations. The Node and Go clients derive the
credentials and write the description as the crate does, and `vectors.json`
holds each to the `direct` outputs: `node client.mjs --self-check` and
`go run . --self-check`.
A WebRTC library that will not take a remote description with `a=ice-lite` or
`a=setup:active` cannot use the direct way. Its relay path is unchanged, and
the phone's description is not changed to suit it.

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

## The Python examples

The Python client is the `veloq-link` package at `python/veloq-link`, at the root of
this repository. Its `examples/` folder holds the scripts a Python user runs: connect
and list, training summary, dashboard, import and export. The package's README names
each one and its command.

The package is this crate compiled as a Python module, so it carries no transport or
derivation of its own. Its tests pair, read, import and export against the engine's
own link on loopback (`python/veloq-link/README.md`).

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
    (cd modules/veloqrs/rust/veloqrs/examples/link/node && node --test)
    (cd modules/veloqrs/rust/veloqrs/examples/link/go && go test ./...)
    npx jest --config config/jest.config.js --selectProjects tooling --testPathPatterns linkPythonExampleSelfCheck

The last runs the Python self-check against the committed vectors.

The pairing, reconnect and read flow runs against the phone's side of the link in
process, in the engine's own tests: `cargo test -p veloqrs --lib link_client`.
