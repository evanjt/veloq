# The Veloq link

The link is how a computer reads the library on the phone. Nothing is
installed on the phone beyond the app: the computer pairs once by a QR code
the phone scans, and then talks to the phone directly over an encrypted
WebRTC data channel. The library stays on the phone and is read from it on
request.

This is the protocol's description, with `vectors.json`, for anyone who writes a
client of their own, and one example flow in several languages. Veloq ships no
bridge, REST layer or localhost server, and anything of that kind is the athlete's
own.

## How a computer reaches the phone

1. **Setup goes through the relay** at `wss://auth.veloq.fit/link/<room>`. The
   relay passes the offer and the answer between the two and keeps nothing.
2. **Each end learns its public address** from a public STUN server
   (`stun.cloudflare.com:3478`), which sees that address and no data.
   Both addresses can be your own. `veloq relay` runs a relay on a port you
   choose (plain WebSocket, so put a TLS proxy in front for `wss`), and
   `VELOQ_RELAY` and `VELOQ_STUN` point the `veloq` command and the libraries at
   them (the command and the Rust example also take `--relay URL` and
   `--stun HOST:PORT`). The QR
   invitation then carries both, so the phone meets the client there and keeps
   the relay with the link for its reconnect room. A typed code carries
   neither, so the phone's own relay setting must name the same relay.
3. **The two then talk directly.** The relay is not used again until the next
   reconnect. The channel is DTLS, and each side checks the other's certificate
   against the fingerprint it paired with.

**A reconnect's setup is sealed.** Once a client is linked, its offer and the
phone's answer cross the relay sealed, so the relay reads neither the addresses
nor the fingerprints in them. Each direction has its own key, an HMAC under the
pairing secret over the label `veloq link setup browser` or `veloq link setup
phone` and both fingerprints, each field behind its length as for the room
(`setup.browserKeyHex` and `setup.phoneKeyHex` in `vectors.json`). The message
is `{"type":"offer","sealed":"..."}` (`answer` from the phone), where `sealed` is
URL-safe unpadded base64 of a 12-byte random value followed by AES-256-GCM of
`{"at":<unix seconds>,"body":"<the plain message>"}` under that value, with the
message's type as the associated data. The phone opens an offer by the room it
arrived in, refuses a time more than a day from its own clock and a random value
it has seen, and refuses a plain offer from a linked client. A client opens the
answer the same way and refuses a plain one. A first pairing has no secret yet
and sends its offer plain. The relay's own address decides whether the carrying
socket is encrypted: an address starting `ws://` is not.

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

## One flow, in every language

Set up, pair, list recent activities, read one, export it and connect again with no new
pairing. Python runs on the package, Rust on the shared crates, and the shell, JavaScript
and Go run the `veloq` command with `--json`, so there is one connection to keep right.

<!-- examples: written by scripts/build-api-reference.mjs -->

### Python

```sh
# Install uv: https://docs.astral.sh/uv/
# then save the code below as flow.py
uv run flow.py
```

```python
# /// script
# requires-python = ">=3.11"
# dependencies = ["veloq"]
# ///
"""Pair with Veloq, list recent activities, read one, export it and reconnect.

The first run prints a QR code to scan in Veloq, Linked devices. Every run after it
reconnects from the kept pairing and shows nothing. It asks for the `read` right only.
"""

import asyncio
import sys
from pathlib import Path

import veloq


def show(kind, text):
    print(text, file=sys.stderr)  # what the code carries
    veloq.show_pairing(kind, text)


def refuse(kind, text):
    raise SystemExit("the kept pairing was not used")


async def recent(phone):
    cards = (await phone.feed.page(limit=5))["cards"]
    for card in cards:
        print(f"{card['startDateLocal'][:10]}  {card['sportType'] or '-'}  {card['name']}")
    return cards


async def main():
    async with await veloq.connect(show=show) as phone:
        newest = (await recent(phone))[0]["id"]

        record = (await phone.activity.record(id=newest))["record"]
        print(f"Read {record['name']}: moving {int(record['movingTime'])} s")

        exported = await phone.export.activityGpx(id=newest)
        if exported["outcome"] == "ready":
            name = Path(exported["file"]["filename"]).name
            Path(name).write_text(exported["file"]["content"])
            print(f"Exported {name}")
        else:
            print(f"Not exported: {exported['outcome']}")

    async with await veloq.connect(show=refuse) as phone:
        print("Reconnected with no new pairing:")
        await recent(phone)


asyncio.run(main())
```

### Rust

```sh
git clone --recurse-submodules https://github.com/evanjt/veloq
cd veloq/modules/veloqrs/rust
cargo run -p veloq-link-client --example link_flow
```

```rust
//! Pair with Veloq, list recent activities, read one, export it and reconnect.
//!
//! The first run draws a QR code to scan in Veloq, Linked devices. Every run after it
//! reconnects from the kept pairing and shows nothing. It asks for the `read` right only.

use std::error::Error;
use std::path::Path;
use std::time::Duration;

use serde_json::{Value, json};
use veloq_link::client::Connection;
use veloq_link_client::cli::open;

const WAIT: Duration = Duration::from_secs(30);

fn recent(phone: &mut Connection) -> Result<Vec<Value>, Box<dyn Error>> {
    let page = phone.ask("feed.page", &json!({ "limit": 5 }), WAIT)?;
    let cards = page["cards"].as_array().cloned().unwrap_or_default();
    for card in &cards {
        let start = card["startDateLocal"].as_str().unwrap_or_default();
        println!(
            "{}  {}  {}",
            &start[..start.len().min(10)],
            card["sportType"].as_str().unwrap_or("-"),
            card["name"].as_str().unwrap_or_default()
        );
    }
    Ok(cards)
}

fn main() -> Result<(), Box<dyn Error>> {
    let (mut phone, _) = open()?;
    let cards = recent(&mut phone)?;
    let newest = json!({ "id": cards.first().ok_or("the library is empty")?["id"] });

    let record = phone.ask("activity.record", &newest, WAIT)?["record"].take();
    println!(
        "Read {}: moving {} s",
        record["name"].as_str().unwrap_or_default(),
        record["movingTime"].as_f64().unwrap_or_default() as i64
    );

    let exported = phone.ask("export.activityGpx", &newest, WAIT)?;
    match exported["file"]["filename"].as_str() {
        Some(filename) => {
            let name = Path::new(filename).file_name().ok_or("no file name")?;
            let content = exported["file"]["content"].as_str().unwrap_or_default();
            std::fs::write(name, content)?;
            println!("Exported {}", name.to_string_lossy());
        }
        None => println!("Not exported: {}", exported["outcome"]),
    }
    drop(phone);

    let (mut again, _) = open()?;
    println!("Reconnected with no new pairing:");
    recent(&mut again)?;
    Ok(())
}
```

### Shell

```sh
git clone --recurse-submodules https://github.com/evanjt/veloq
cargo install --debug --path veloq/modules/veloqrs/rust/veloq-cli
# install jq, then save the code below as flow.sh
sh flow.sh
```

```sh
#!/bin/sh
# Pair with Veloq, list recent activities, read one, export it and reconnect,
# with the veloq command and jq. The first run prints a QR code to scan in Veloq,
# Linked devices. It asks for the read right only.
set -eu
export VELOQ_STATE="${VELOQ_STATE:-veloq-pairing.json}"

[ -f "$VELOQ_STATE" ] || veloq pair --scope read --json

recent() {
  page=$(veloq get feed.page '{"limit":5}' --json)
  printf '%s\n' "$page" |
    jq -r '.cards[] | "\(.startDateLocal[0:10])  \(.sportType // "-")  \(.name)"'
}

recent
newest=$(printf '%s\n' "$page" | jq -c '{id: .cards[0].id}')

record=$(veloq get activity.record "$newest" --json)
printf '%s\n' "$record" |
  jq -r '.record | "Read \(.name): moving \(.movingTime | floor) s"'

exported=$(veloq get export.activityGpx "$newest" --json)
if [ "$(printf '%s\n' "$exported" | jq -r .outcome)" = ready ]; then
  name=$(basename "$(printf '%s\n' "$exported" | jq -r .file.filename)")
  printf '%s\n' "$exported" | jq -j .file.content >"$name"
  echo "Exported $name"
else
  echo "Not exported: $(printf '%s\n' "$exported" | jq -r .outcome)"
fi

echo "Reconnected with no new pairing:"
recent
```

### JavaScript

```sh
git clone --recurse-submodules https://github.com/evanjt/veloq
cargo install --debug --path veloq/modules/veloqrs/rust/veloq-cli
# install Node 18 or later, then save the code below as flow.mjs
node flow.mjs
```

```js
// Pair with Veloq, list recent activities, read one, export it and reconnect,
// by running the veloq command and reading its JSON. The first run prints a QR
// code to scan in Veloq, Linked devices. It asks for the read right only.
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

process.env.VELOQ_STATE ||= 'veloq-pairing.json';
if (!existsSync(process.env.VELOQ_STATE)) {
  execFileSync('veloq', ['pair', '--scope', 'read', '--json'], { stdio: 'inherit' });
}

function get(method, params) {
  const answer = execFileSync('veloq', ['get', method, JSON.stringify(params), '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['inherit', 'pipe', 'inherit'],
  });
  return JSON.parse(answer);
}

function recent() {
  const { cards } = get('feed.page', { limit: 5 });
  for (const card of cards) {
    console.log(`${card.startDateLocal.slice(0, 10)}  ${card.sportType ?? '-'}  ${card.name}`);
  }
  return cards;
}

const newest = { id: recent()[0].id };

const { record } = get('activity.record', newest);
console.log(`Read ${record.name}: moving ${Math.floor(record.movingTime)} s`);

const exported = get('export.activityGpx', newest);
if (exported.outcome === 'ready') {
  const name = basename(exported.file.filename);
  writeFileSync(name, exported.file.content);
  console.log(`Exported ${name}`);
} else {
  console.log(`Not exported: ${exported.outcome}`);
}

console.log('Reconnected with no new pairing:');
recent();
```

### Go

```sh
git clone --recurse-submodules https://github.com/evanjt/veloq
cargo install --debug --path veloq/modules/veloqrs/rust/veloq-cli
# install Go, then save the code below as flow.go
go run flow.go
```

```go
// Pair with Veloq, list recent activities, read one, export it and reconnect,
// by running the veloq command and reading its JSON. The first run prints a QR
// code to scan in Veloq, Linked devices. It asks for the read right only.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
)

type card struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	SportType      *string `json:"sportType"`
	StartDateLocal string  `json:"startDateLocal"`
}

func get(method string, params, answer any) {
	text, err := json.Marshal(params)
	if err != nil {
		log.Fatal(err)
	}
	command := exec.Command("veloq", "get", method, string(text), "--json")
	command.Stderr = os.Stderr
	out, err := command.Output()
	if err != nil {
		log.Fatal(err)
	}
	if err := json.Unmarshal(out, answer); err != nil {
		log.Fatal(err)
	}
}

func recent() []card {
	var page struct {
		Cards []card `json:"cards"`
	}
	get("feed.page", map[string]int{"limit": 5}, &page)
	for _, c := range page.Cards {
		sport := "-"
		if c.SportType != nil {
			sport = *c.SportType
		}
		fmt.Printf("%.10s  %s  %s\n", c.StartDateLocal, sport, c.Name)
	}
	return page.Cards
}

func main() {
	if os.Getenv("VELOQ_STATE") == "" {
		os.Setenv("VELOQ_STATE", "veloq-pairing.json")
	}
	if _, err := os.Stat(os.Getenv("VELOQ_STATE")); err != nil {
		pair := exec.Command("veloq", "pair", "--scope", "read", "--json")
		pair.Stdout, pair.Stderr = os.Stdout, os.Stderr
		if err := pair.Run(); err != nil {
			log.Fatal(err)
		}
	}

	cards := recent()
	if len(cards) == 0 {
		log.Fatal("the library is empty")
	}
	newest := map[string]string{"id": cards[0].ID}

	var read struct {
		Record struct {
			Name       string  `json:"name"`
			MovingTime float64 `json:"movingTime"`
		} `json:"record"`
	}
	get("activity.record", newest, &read)
	fmt.Printf("Read %s: moving %d s\n", read.Record.Name, int(read.Record.MovingTime))

	var exported struct {
		Outcome string `json:"outcome"`
		File    *struct {
			Filename string `json:"filename"`
			Content  string `json:"content"`
		} `json:"file"`
	}
	get("export.activityGpx", newest, &exported)
	if exported.File != nil {
		name := filepath.Base(exported.File.Filename)
		if err := os.WriteFile(name, []byte(exported.File.Content), 0o600); err != nil {
			log.Fatal(err)
		}
		fmt.Println("Exported", name)
	} else {
		fmt.Println("Not exported:", exported.Outcome)
	}

	fmt.Println("Reconnected with no new pairing:")
	recent()
}
```

<!-- end examples -->

## Pairing once

The Python package pairs by a short code with `connect_and_list.py --code`. In
Veloq, open the Linked devices screen, type the code within two minutes and allow
the prompt on the phone. A code carries no rights, so a client states the ones it
asks in the `scope` field of `pair.prove` and one that states none asks `read`.
The package asks `read` by default, and a denied or expired code leaves nothing
pinned.

A client that keeps nothing on its computer can say `"once": true` in
`pair.prove`. The phone then offers the athlete a link for one sitting, and
answers `pair.status` with `confirmed-once` instead of `confirmed` when it was
chosen. That link ends a few minutes after the client's connection closes, or a
few hours after the pairing, whichever comes first, and it has no wake. The
client holds the pairing secret in memory only and pairs again with a new
certificate next time. A client that does not say it is never given one.

A scanned QR code is the other way. The computer keeps its certificate, the
pairing secret and the phone's fingerprint in a private file, and every later run
reconnects from that file with no QR. Each client keeps its own and pairs as a
separate linked device: `veloq/pairing.json` in the config directory for the
`veloq` command (`VELOQ_STATE` names another), `veloq-link.json` for the Rust
example and `veloq-link-python.json` for the Python package
(`VELOQ_LINK_STATE`). The shell, JavaScript and Go examples keep theirs in
`veloq-pairing.json` where they run, unless `VELOQ_STATE` names another.

The invitation asks `read` only. A computer may ask `delete`, which the athlete grants separately.

## Reading

The Rust crates are `veloq-link`, which the engine itself uses for the proof, the
room, the reply frames and STUN, and `veloq-link-client` in `veloq-link-client/`,
the pairing and reconnect flow. The Python package, `python/veloq`, is the
same code compiled as a module, with one callable per published method and more
scripts in its `examples/` folder.

`veloq agent` is a Model Context Protocol server on stdio. Pair with `veloq pair`
first. It offers tools that return what the engine has already summarised
(`library`, `activities`, `activity`, `activity_detail`, `this_week`,
`daily_load`, `wellness`, `best_efforts`) and connects to the phone on the first
call. Add it to an agent as a stdio server running that command.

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

On the same network a client can skip the relay. In Veloq, switch direct
connection on in the link settings and keep the app in front. Pair once through
the relay: the phone's hello names the address and port it listens at (`direct`)
and any others, such as one on a VPN (`directOthers`), and the client keeps them
in its state file as `phoneAddresses`. From then on a reconnect tries those
addresses first, each from the address of the computer that routes to it, and
goes on to the relay after 3 seconds without hearing from the phone. An attempt
the phone answers gets 15 seconds, so a slow path completes. Veloq shows the same
address under Linked devices while the switch is on, so the athlete can type it
in. Passed on the first run, it pairs with no relay at all:

    veloq pair --phone 192.0.2.20:29170

While the athlete scans the invitation, the phone's listener also admits that
client under credentials derived from the invitation's secret and the
client's fingerprint (`pairing_credentials`), so the client tries the address
until the invitation expires. It cannot know the phone's certificate before
the handshake, so it reads the one presented and proves the pairing over it,
and the phone's proof must verify over the same fingerprint before anything
else is asked.

`--phone` overrides the kept address, and `VELOQ_LINK_PHONE=192.0.2.20:29170`
does the same for scripts. With `--direct-only`, or `VELOQ_LINK_DIRECT_ONLY=1`
for the libraries, the relay is never contacted, and a phone that does not answer
at the address fails the run with a message naming it. The phone announces
nothing on the network, so the address comes from the hello or from the athlete.
The Python client also takes it as `connect(address=...)`.

A WebRTC library that will not take a remote description with `a=ice-lite` or
`a=setup:active` cannot use the direct way. Its relay path is unchanged, and
the phone's description is not changed to suit it.

## Writing a client of your own

A client that does not use these crates repeats the derivations from their
definitions in `veloq_link::pairing` and `veloq_link::frames`, and checks them
against `vectors.json`, which the engine writes from the same code:

    cargo run -q -p veloqrs --example link_vectors_json > veloqrs/examples/link/vectors.json

The method list is generated into `web/connect/methods.json`, with each read's
parameters and answer in `web/connect/schema.d.ts`.

## Tests

    cargo test -p veloq-link --features client,vault
    cargo test -p veloq-link-client
    cargo test -p veloq-cli --features vault

Each example runs against the engine's own link in `python/veloq/tests`
(`python/veloq/README.md`), and the pairing, reconnect and read flow runs
against the phone's side in process in the engine's own tests:
`cargo test -p veloqrs --lib link_client`.
