---
title: "Skrypty w Pythonie i powłoce"
description: "Jak sięgnąć do telefonu ze skryptu, pakietem Pythona veloq, powłoką, JavaScriptem lub Go, i jak każde z nich uruchamia się dziś."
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

Skrypt sięga do twojej biblioteki tak samo jak strona Connect: pyta telefon. Nie ma adresu internetowego do wywołania ani pliku do odczytania, więc skrypt idzie przez polecenie `veloq`, pakiet Pythona albo klienta w Ruście.

Ani polecenia, ani pakietu nie ma jeszcze w żadnym indeksie pakietów. Do tego czasu każde z nich buduje się z klona źródeł Veloq.

## Python

Pakiet wymaga Pythona 3.11 lub nowszego. Jest asynchroniczny:

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` paruje za pierwszym razem, a potem zwraca telefon. `by` to `"qr"` lub `"code"`, a `scope` to prawa, o które prosisz, przy czym czytanie jest zawsze w komplecie. Pierwsze wywołanie paruje i wypisuje kod QR do zeskanowania w **{{label remoteLink.title}}**, albo przy `by="code"` dwunastoznakowy kod do wpisania tam. Metodę wywołuje się jak atrybut, `phone.feed.page(limit=5)`, albo po nazwie przez `phone.call("feed.page", {"limit": 5})`. Pakiet ma też `import_files`, `export_library` i `discover`, a odpowiedź w postaci tabeli zamienia się na tabelę pandas przez `to_pandas()`.

Pakiet trzyma swoje sparowanie w `veloq-link-python.json` w `XDG_CONFIG_HOME`, a bez niego w `~/.config`, albo w pliku, który wskazuje `VELOQ_LINK_STATE`. Ten plik jest osobny od pliku polecenia, więc Python i polecenie mają każde własne połączenie.

Gdy telefon usunął komputer, `connect` kończy się błędem i mówi o tym, jeśli telefon odpowie. Jeśli nie odpowie, usunięty komputer i telefon, którego nie ma w pobliżu, wyglądają tak samo, więc błąd podpowiada też `connect(pair=True)`. To wywołanie paruje od nowa, jeszcze raz pokazuje kod lub kod QR i zachowuje nowe sparowanie w miejsce starego, gdy je zaakceptujesz. Bez `pair=True` pakiet nigdy nie paruje sam, więc z telefonem, którego tylko chwilowo nie ma, łączy się ponownie.

### Budowanie z klona

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### Przykłady

`python/veloq/examples` zawiera pięć skryptów: `connect_and_list.py` paruje i wypisuje najnowsze aktywności, `training_summary.py` wypisuje liczby kondycji z tego tygodnia, miesiąca oraz ostatnich trzech i sześciu miesięcy, `import_folder.py` importuje folder lub zip, `export_library.py` eksportuje przedział jako zip, a `flow.py` paruje, wypisuje listę, czyta jedną aktywność, eksportuje ją i łączy się ponownie. Te, które czytają, proszą tylko o prawo odczytu.

## Powłoka, JavaScript lub Go

Folder przykładów `veloqrs` pod `link/` ma `flow.sh`, `flow.mjs` i `flow.go`, a każdy z nich uruchamia polecenie `veloq` i czyta jego JSON: paruje, wypisuje ostatnie aktywności, czyta jedną, eksportuje ją i łączy się ponownie. Proszą tylko o prawo odczytu. Najpierw zbuduj polecenie z klona, przez `cargo install --debug --path` na crate `veloq-cli`, który buduje plik `veloq`. Build release odmawia budowania, dopóki nie zostanie zbudowana strona Connect, którą nosi w sobie, więc z klona użyj builda debug.

## Rust

Crate klienta, `veloq-link-client`, też nie jest opublikowany. `cargo run -p veloq-link-client --example link_flow` z przestrzeni roboczej Rusta w klonie uruchamia ten sam przebieg w Ruście.

## Przycisk Script

Strona Connect ma przycisk Script, który pokazuje te konfiguracje. Jest ukryty, dopóki pakiet nie zostanie opublikowany, więc na stronie, którą serwujesz sam, jeszcze go nie zobaczysz.
