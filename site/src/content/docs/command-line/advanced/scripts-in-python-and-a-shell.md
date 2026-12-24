---
title: Scripts in Python and a shell
description: Reaching the phone from a script with the veloq Python package, a shell, JavaScript or Go, and how each is run today.
sidebar:
  order: 4
claims:
  - says: The Python package needs Python 3.11 or later.
    proof: python/veloq/pyproject.toml
  - says: veloq.connect pairs by QR code or by code, and takes the rights to ask for, an address, a relay, a STUN server and direct only.
    proof: python/veloq/src/veloq/connect.py
  - says: The Python package keeps its pairing in a file of its own, which VELOQ_LINK_STATE moves, apart from the command's.
    proof: python/veloq/src/veloq/connect.py#state_path
  - says: The package has five example scripts.
    proof: python/veloq/examples
  - says: The package is built into a wheel with maturin.
    proof: python/veloq/pyproject.toml
  - says: A shell, JavaScript and Go example each drive the command, and a Rust example drives the client crate.
    proof: modules/veloqrs/rust/veloqrs/examples/link
  - says: The Connect page's Script button stays hidden until the package is published.
    proof: web/connect/linkPublished.json
  - says: The crate is named veloq-cli and the binary it builds is veloq, and the crate is not published.
    proof: modules/veloqrs/rust/veloq-cli/Cargo.toml
  - says: A release build of the command stops unless the Connect page it embeds has been built.
    proof: modules/veloqrs/rust/veloq-cli/src/embed_check.rs
  - says: The Rust client has one example, a full flow that pairs, reads, exports and reconnects.
    proof: modules/veloqrs/rust/veloq-link-client/examples/link_flow.rs
---

A script reaches your library the way the Connect page does, by asking the phone. There is no web address to call and no file to read, so a script goes through the `veloq` command, the Python package or the Rust client.

Neither the command nor the package is on a package index yet. Until they are, each builds from a clone of the Veloq source.

## Python

The package needs Python 3.11 or later. It is asynchronous:

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` pairs the first time and returns the phone afterwards. `by` is `"qr"` or `"code"`, and `scope` is the rights to ask for, with reading always included. The first call pairs, and prints a QR code to scan under **{{label remoteLink.title}}**, or with `by="code"` a twelve-character code to type there. A method is called as an attribute, `phone.feed.page(limit=5)`, or by its name with `phone.call("feed.page", {"limit": 5})`. The package also has `import_files`, `export_library` and `discover`, and a table answer turns into a pandas table with `to_pandas()`.

The package keeps its pairing in `veloq-link-python.json` in `XDG_CONFIG_HOME`, or in `~/.config` without it, or in the file `VELOQ_LINK_STATE` names. That file is separate from the command's, so Python and the command each hold their own link.

When the phone has removed the computer, `connect` fails and says so if the phone answers. If it does not, a removed computer and a phone that is away look alike, so the error also offers `connect(pair=True)`. That call pairs again, shows the code or QR code once more, and keeps the new pairing in place of the old one once the athlete accepts it. Without `pair=True` the package never pairs on its own, so a phone that is only away is reconnected to.

### Building it from a clone

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### The examples

`python/veloq/examples` holds five scripts: `connect_and_list.py` pairs and lists the newest activities, `training_summary.py` prints the fitness figures for this week, month and the last three and six months, `import_folder.py` imports a folder or a zip, `export_library.py` exports a span as a zip, and `flow.py` pairs, lists, reads one activity, exports it and reconnects. The reading ones ask for the read right alone.

## A shell, JavaScript or Go

The `veloqrs` examples folder under `link/` has `flow.sh`, `flow.mjs` and `flow.go`, which each run the `veloq` command and read its JSON: pair, list recent activities, read one, export it and reconnect. They ask for the read right alone. Build the command from a clone first, with `cargo install --debug --path` on the `veloq-cli` crate, which builds the binary `veloq`. A release build refuses to build until the Connect page it carries has been built, so use the debug build from a clone.

## Rust

The client crate, `veloq-link-client`, is not published either. `cargo run -p veloq-link-client --example link_flow` from the Rust workspace in a clone runs the same flow in Rust.

## The Script button

The Connect page has a Script button that shows these setups. It stays hidden until the package is published, so a page you serve yourself will not show it yet.
