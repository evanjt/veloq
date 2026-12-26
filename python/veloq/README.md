# veloq

Pair with Veloq, read the library, import rides and export them, from Python over the link.
One callable per published method, named as the method is (`phone.feed.page(...)` asks
`feed.page`), and an activity's streams come back as a table. `help(phone.routes.screen)`
lists a method's parameters, their units and which are required, with an example call.

The package is the Rust link library (`modules/veloqrs/rust/veloq-link`) compiled as a
module, so pairing, the protocol, the local scan and transfers that outlast the phone
leaving the front are the same code the command line and the engine's tests use.

## Install

The package is not published yet, so build the wheel from this directory and install the
file it writes:

    pip install maturin
    maturin build --release --out dist
    pip install dist/veloq-*.whl

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect(scope=("read", "import")) as phone:
        page = await phone.feed.page(limit=5)
        table = await phone.activity.streams(id=page["cards"][0]["id"], types=["time", "heartrate"])
        print(table.columns, len(table), table.to_pandas().describe())

        imported = await phone.import_files("~/rides", progress=print)
        print(imported["sent"], "sent,", imported["held"], "already held")

        exported = await phone.export_library("library.zip", "fit", since=1_700_000_000)
        print(exported["rides"], "rides in", exported["path"])

asyncio.run(main())
```

## Examples

`examples/` holds five scripts. `flow.py` is the flow the link shows in every language. Each is a whole program that runs on its own, and names
its dependencies and the rights it asks at the top. Run them from this directory, or
give the path to them from anywhere:

| Script | What it does | Rights | Command |
|--------|--------------|--------|---------|
| `connect_and_list.py` | Pairs, then lists the newest activities | `read` | `python3 examples/connect_and_list.py --count 10` |
| `training_summary.py` | Prints the fitness screen's figures for this week, this month, three and six months | `read` | `python3 examples/training_summary.py` |
| `flow.py` | Pairs, lists recent activities, reads one, exports it and reconnects | `read` | `python3 examples/flow.py` |
| `import_folder.py` | Imports a folder of rides, or a zip of them | `read`, `import` | `python3 examples/import_folder.py ~/rides` |
| `export_library.py` | Writes a span of the library to a zip of FIT files | `read` | `python3 examples/export_library.py library.zip --since 1700000000` |

Every example shows the phone's figures and computes none of them. The first run of any
of them pairs and prints a QR code to scan in Veloq, Linked devices. `connect_and_list.py
--code` prints a typed code instead. Later runs reconnect from the kept pairing and show
nothing.

## Staying connected

An open link is answered by a thread of the library while no call is running, so a script
that idles between calls keeps the link without a timer of its own. A call that times out
or finds the connection lost drops it, and the next call dials the phone again, so one
failed call does not fail the ones after it. The link's `is_open()` is false between a
loss and that next call.

## Pairing

The first call prints a QR code: scan it in Veloq, Linked devices. `connect(by="code")`
prints a twelve-character code instead, to type there. `scope` is the rights asked:
`read` always, `import` to send rides. The pairing is kept in
`~/.config/veloq-link-python.json` (or `$VELOQ_LINK_STATE`), and later calls reconnect
from it. A pairing kept by the pure-Python 0.1.0 is not read: delete the file and pair again.

When the phone has removed this computer, the call fails and says so when the phone answers. When it
does not answer, a removed computer and a phone that is away look alike, so the error also offers
`connect(pair=True)`, which then
pairs afresh, with a QR code or the `by` given, and the new pairing replaces the kept one once
the athlete accepts it. Nothing pairs again on its own, so a phone that is only away is
reconnected to, as before.

`connect(address="192.0.2.20:29170")` dials the phone's direct address, the one Veloq
shows under Linked devices, with no relay, for the first pairing by QR code and every
later call. `VELOQ_LINK_PHONE` names it too, and `VELOQ_LINK_DIRECT_ONLY=1` (or
`direct_only=True`) never contacts the relay. `await veloq.discover()` lists the
phones announcing the link on this network; finding one grants nothing.

`relay=` and `stun=` (or `VELOQ_RELAY`, a `wss://` address ending in `/`, and `VELOQ_STUN`,
`host:port`) name a relay and a STUN server of your own. A QR invitation carries both, so
the phone meets the client there; a typed code carries neither, so the phone's own relay
setting must name the same relay.

## Imports and exports

`phone.import_files(*paths)` reads the files and folders here, archives included, names
each ride by its digest, asks the phone which it holds and sends only the rest. The phone
scans them, `confirm(preview)` decides whether they are stored (they are when no
`confirm` is given), and the call returns the counts and the phone's final status.

`phone.export_library(path, form)` writes the library to `path` in the form asked (`fit`,
`gpx`, `table`, `decrypted` or `encrypted`) and checks it against the phone's digest.

Both run only with Veloq in front. When the phone leaves the front the call waits and
carries on from where it stopped once Veloq is open again. `progress(event)` hears each
step as a dict: `sending`, `importing`, `building`, `reading`, `waiting` with its `reason`,
and `resumed`. `wait_limit=` seconds ends a wait that runs too long with a `LinkError`.

Every call releases the interpreter while it waits on the phone.

## Building and testing

    pip install maturin pytest
    maturin develop
    python -m pytest

`src/veloq/methods.json` is a copy of `web/connect/methods.json`, refreshed by
`node scripts/regenerate-link-files.mjs`. The engine test pairs, reads, imports and
exports against the engine itself, and runs each script in `examples/` as its own
process against it: build it with
`cargo build -p veloqrs --example link_test_engine` in `modules/veloqrs/rust` and set
`VELOQ_TEST_ENGINE` to the binary. The flow test also runs the Rust, shell,
JavaScript and Go examples: build them with `cargo build -p veloq-cli -p
veloq-link-client --bins --examples` and set `VELOQ_BIN` to the `veloq` binary and
`VELOQ_RUST_FLOW` to `examples/link_flow`; `jq`, Node and Go must be installed.
Without these those tests are skipped; CI sets `VELOQ_REQUIRE_ENGINE=1`, which
fails them instead.

`scripts/link-python-emulator.py --serial emulator-5554`, from the repository root, drives the
real app on an Android emulator in demo mode: it pairs through the approval sheet, reads the
feed, renames a section and restores it, reconnects, and checks that a removed device is
refused. It needs a debug build of the app on the emulator and refuses a physical phone. Run
it on demand and before a release.
