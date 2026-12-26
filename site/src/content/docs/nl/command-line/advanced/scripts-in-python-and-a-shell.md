---
title: Scripts in Python en een shell
description: 'De telefoon bereiken vanuit een script met het Python-pakket veloq, een shell, JavaScript of Go, en hoe je elk daarvan nu draait.'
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

Een script bereikt je bibliotheek zoals de Connect-pagina dat doet: door het aan de telefoon te vragen. Er is geen webadres om aan te roepen en geen bestand om te lezen, dus een script gaat via het commando `veloq`, het Python-pakket of de Rust-client.

Het commando en het pakket staan nog niet in een pakketregister. Tot dat zo is, bouw je ze allebei uit een kloon van de Veloq-broncode.

## Python

Het pakket vraagt Python 3.11 of nieuwer. Het is asynchroon:

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` koppelt de eerste keer en geeft daarna de telefoon terug. `by` is `"qr"` of `"code"`, en `scope` zijn de rechten om te vragen, waarbij lezen er altijd bij zit. De eerste aanroep koppelt en toont een QR-code om te scannen onder **{{label remoteLink.title}}**, of met `by="code"` een code van twaalf tekens om daar in te typen. Een methode roep je aan als attribuut, `phone.feed.page(limit=5)`, of bij naam met `phone.call("feed.page", {"limit": 5})`. Het pakket heeft ook `import_files`, `export_library` en `discover`, en een tabelantwoord wordt met `to_pandas()` een pandas-tabel.

Het pakket bewaart zijn koppeling in `veloq-link-python.json` in `XDG_CONFIG_HOME`, of in `~/.config` als die ontbreekt, of in het bestand dat `VELOQ_LINK_STATE` noemt. Dat bestand staat los van dat van het commando, dus Python en het commando hebben elk hun eigen koppeling.

Heeft de telefoon de computer verwijderd, dan mislukt `connect` en zegt dat als de telefoon antwoordt. Antwoordt hij niet, dan zien een verwijderde computer en een telefoon die weg is er hetzelfde uit, dus de fout biedt ook `connect(pair=True)` aan. Die aanroep koppelt opnieuw, toont de code of QR-code nog eens en bewaart de nieuwe koppeling in plaats van de oude zodra de atleet haar accepteert. Zonder `pair=True` koppelt het pakket nooit uit zichzelf, dus een telefoon die alleen weg is, wordt gewoon opnieuw verbonden.

### Bouwen uit een kloon

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### De voorbeelden

`python/veloq/examples` bevat vijf scripts: `connect_and_list.py` koppelt en toont de nieuwste activiteiten, `training_summary.py` drukt de fitnesscijfers af voor deze week, deze maand en de laatste drie en zes maanden, `import_folder.py` importeert een map of een zip, `export_library.py` exporteert een periode als zip, en `flow.py` koppelt, toont een lijst, leest één activiteit, exporteert die en verbindt opnieuw. De scripts die lezen vragen alleen het leesrecht.

## Een shell, JavaScript of Go

De map met `veloqrs`-voorbeelden onder `link/` heeft `flow.sh`, `flow.mjs` en `flow.go`. Elk draait het commando `veloq` en leest de JSON: koppelen, recente activiteiten tonen, er één lezen, exporteren en opnieuw verbinden. Ze vragen alleen het leesrecht. Bouw het commando eerst uit een kloon, met `cargo install --debug --path` op de crate `veloq-cli`, die het programma `veloq` bouwt. Een releasebuild weigert te bouwen tot de Connect-pagina die hij meedraagt is gebouwd, dus gebruik vanuit een kloon de debugbuild.

## Rust

De clientcrate `veloq-link-client` is ook niet gepubliceerd. `cargo run -p veloq-link-client --example link_flow`, vanuit de Rust-workspace in een kloon, draait dezelfde flow in Rust.

## De knop Script

De Connect-pagina heeft een knop Script die deze opstellingen toont. Hij blijft verborgen tot het pakket is gepubliceerd, dus op een pagina die je zelf serveert zie je hem nog niet.
