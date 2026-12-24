---
title: Skripte in Python und in einer Shell
description: Das Telefon aus einem Skript erreichen, mit dem Python-Paket veloq, einer Shell, JavaScript oder Go, und wie jedes davon heute ausgeführt wird.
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
Ein Skript erreicht deine Bibliothek so wie die Connect-Seite: indem es das Telefon fragt. Es gibt keine Webadresse zum Aufrufen und keine Datei zum Lesen, ein Skript geht also über den Befehl `veloq`, das Python-Paket oder den Rust-Client.

Weder der Befehl noch das Paket sind bisher in einem Paketindex. Bis das so weit ist, wird jedes aus einem Klon des Veloq-Quellcodes gebaut.

## Python

Das Paket braucht Python 3.11 oder neuer. Es ist asynchron:

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` verknüpft beim ersten Mal und gibt danach das Telefon zurück. `by` ist `"qr"` oder `"code"`, und `scope` sind die Rechte, um die gebeten wird, wobei Lesen immer dabei ist. Der erste Aufruf verknüpft und gibt einen QR-Code aus, den du unter **{{label remoteLink.title}}** scannst, oder mit `by="code"` einen zwölfstelligen Code, den du dort eintippst. Eine Methode wird als Attribut aufgerufen, `phone.feed.page(limit=5)`, oder über ihren Namen mit `phone.call("feed.page", {"limit": 5})`. Das Paket hat außerdem `import_files`, `export_library` und `discover`, und eine Tabellenantwort wird mit `to_pandas()` zu einer pandas-Tabelle.

Das Paket legt seine Verknüpfung in `veloq-link-python.json` in `XDG_CONFIG_HOME` ab, ohne diese Variable in `~/.config`, oder in der Datei, die `VELOQ_LINK_STATE` nennt. Diese Datei ist von der des Befehls getrennt, Python und der Befehl haben also jeweils ihren eigenen Link.

Hat das Telefon den Computer entfernt, schlägt `connect` fehl und sagt das, wenn das Telefon antwortet. Antwortet es nicht, sehen ein entfernter Computer und ein Telefon, das gerade nicht da ist, gleich aus, deshalb bietet der Fehler zusätzlich `connect(pair=True)` an. Dieser Aufruf verknüpft neu, zeigt den Code oder QR-Code noch einmal und behält die neue Verknüpfung anstelle der alten, sobald die Athletin oder der Athlet sie annimmt. Ohne `pair=True` verknüpft das Paket nie von selbst, ein Telefon, das nur gerade nicht erreichbar ist, wird also einfach wieder verbunden.

### Aus einem Klon bauen

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### Die Beispiele

`python/veloq/examples` enthält fünf Skripte: `connect_and_list.py` verknüpft und listet die neuesten Aktivitäten, `training_summary.py` gibt die Fitnesszahlen für diese Woche, diesen Monat und die letzten drei und sechs Monate aus, `import_folder.py` importiert einen Ordner oder eine Zip-Datei, `export_library.py` exportiert einen Zeitraum als Zip-Datei, und `flow.py` verknüpft, listet, liest eine Aktivität, exportiert sie und verbindet neu. Die lesenden fragen nur nach dem Leserecht.

## Eine Shell, JavaScript oder Go

Der Beispielordner von `veloqrs` unter `link/` hat `flow.sh`, `flow.mjs` und `flow.go`, die jeweils den Befehl `veloq` ausführen und sein JSON lesen: verknüpfen, die letzten Aktivitäten listen, eine lesen, sie exportieren und neu verbinden. Sie fragen nur nach dem Leserecht. Baue den Befehl zuerst aus einem Klon, mit `cargo install --debug --path` auf dem Crate `veloq-cli`, das die Binärdatei `veloq` baut. Ein Release-Build weigert sich zu bauen, solange die Connect-Seite, die er mitbringt, nicht gebaut wurde, nimm also aus einem Klon den Debug-Build.

## Rust

Auch der Client-Crate `veloq-link-client` ist nicht veröffentlicht. `cargo run -p veloq-link-client --example link_flow` im Rust-Workspace eines Klons führt denselben Ablauf in Rust aus.

## Die Schaltfläche Skript

Die Connect-Seite hat eine Schaltfläche Skript, die diese Einrichtungen zeigt. Sie bleibt versteckt, bis das Paket veröffentlicht ist, eine Seite, die du selbst bereitstellst, zeigt sie also noch nicht.
