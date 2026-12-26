---
title: Scripts i Python og en shell
description: At nå telefonen fra et script med Python-pakken veloq, en shell, JavaScript eller Go, og hvordan hver køres i dag.
sidebar:
  order: 4
translatedFrom: 1696d20473473e20bb782e410a2aef6e6958d91b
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

Et script når dit bibliotek, som Connect-siden gør, ved at spørge telefonen. Der er ingen webadresse at kalde og ingen fil at læse, så et script går gennem kommandoen `veloq`, Python-pakken eller Rust-klienten.

Hverken kommandoen eller pakken ligger på et pakkeindeks endnu. Indtil de gør, bygges hver fra en klon af Veloqs kildekode.

## Python

Pakken kræver Python 3.11 eller nyere. Den er asynkron:

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` parrer første gang og returnerer bagefter telefonen. `by` er `"qr"` eller `"code"`, og `scope` er de rettigheder, der bedes om, med læsning altid med. Det første kald parrer og udskriver en QR-kode, der skal scannes under **{{label remoteLink.title}}**, eller med `by="code"` en kode på tolv tegn, der skal skrives ind dér. En metode kaldes som en attribut, `phone.feed.page(limit=5)`, eller ved sit navn med `phone.call("feed.page", {"limit": 5})`. Pakken har også `import_files`, `export_library` og `discover`, og et tabelsvar bliver til en pandas-tabel med `to_pandas()`.

Pakken gemmer sin parring i `veloq-link-python.json` i `XDG_CONFIG_HOME`, eller i `~/.config` uden den, eller i den fil, `VELOQ_LINK_STATE` angiver. Den fil er adskilt fra kommandoens, så Python og kommandoen har hver sin kobling.

Når telefonen har fjernet computeren, mislykkes `connect` og siger det, hvis telefonen svarer. Gør den ikke det, ligner en fjernet computer og en telefon, der er væk, hinanden, så fejlen tilbyder også `connect(pair=True)`. Det kald parrer igen, viser koden eller QR-koden endnu en gang og beholder den nye parring i stedet for den gamle, når atleten accepterer den. Uden `pair=True` parrer pakken aldrig af sig selv, så en telefon, der blot er væk, forbindes til igen.

### At bygge den fra en klon

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### Eksemplerne

`python/veloq/examples` rummer fem scripts: `connect_and_list.py` parrer og lister de nyeste aktiviteter, `training_summary.py` udskriver konditionstallene for denne uge og måned og de seneste tre og seks måneder, `import_folder.py` importerer en mappe eller en zip, `export_library.py` eksporterer en periode som en zip, og `flow.py` parrer, lister, læser én aktivitet, eksporterer den og forbinder igen. De, der læser, beder kun om læseretten.

## En shell, JavaScript eller Go

Mappen med `veloqrs`-eksempler under `link/` har `flow.sh`, `flow.mjs` og `flow.go`, som hver kører kommandoen `veloq` og læser dens JSON: par, list nylige aktiviteter, læs én, eksportér den og forbind igen. De beder kun om læseretten. Byg først kommandoen fra en klon, med `cargo install --debug --path` på crate'en `veloq-cli`, som bygger binæren `veloq`. En release-build nægter at bygge, før den Connect-side, den bærer, er bygget, så brug debug-builden fra en klon.

## Rust

Klient-crate'en `veloq-link-client` er heller ikke udgivet. `cargo run -p veloq-link-client --example link_flow` fra Rust-workspacet i en klon kører det samme forløb i Rust.

## Script-knappen

Connect-siden har en Script-knap, der viser disse opsætninger. Den forbliver skjult, indtil pakken er udgivet, så en side, du selv serverer, viser den ikke endnu.
