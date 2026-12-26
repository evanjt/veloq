---
title: Script in Python e in shell
description: Raggiungere il telefono da uno script con il pacchetto Python veloq, una shell, JavaScript o Go, e come si esegue ciascuno oggi.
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

Uno script raggiunge la tua libreria come fa la pagina Connect, chiedendo al telefono. Non c'è un indirizzo web da chiamare né un file da leggere, quindi uno script passa dal comando `veloq`, dal pacchetto Python o dal client Rust.

Né il comando né il pacchetto sono ancora su un indice di pacchetti. Finché non lo sono, ciascuno si compila da un clone del sorgente di Veloq.

## Python

Il pacchetto richiede Python 3.11 o successivo. È asincrono:

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` abbina la prima volta e poi restituisce il telefono. `by` è `"qr"` o `"code"`, e `scope` sono i permessi da chiedere, con la lettura sempre inclusa. La prima chiamata abbina e stampa un codice QR da scansionare sotto **{{label remoteLink.title}}**, oppure con `by="code"` un codice di dodici caratteri da digitare lì. Un metodo si chiama come attributo, `phone.feed.page(limit=5)`, o per nome con `phone.call("feed.page", {"limit": 5})`. Il pacchetto ha anche `import_files`, `export_library` e `discover`, e una risposta in forma di tabella diventa una tabella pandas con `to_pandas()`.

Il pacchetto conserva il suo abbinamento in `veloq-link-python.json` dentro `XDG_CONFIG_HOME`, o in `~/.config` se manca, oppure nel file che indica `VELOQ_LINK_STATE`. Quel file è separato da quello del comando, quindi Python e il comando tengono ciascuno il proprio collegamento.

Quando il telefono ha rimosso il computer, `connect` fallisce e lo dice se il telefono risponde. Se non risponde, un computer rimosso e un telefono lontano si assomigliano, quindi l'errore propone anche `connect(pair=True)`. Quella chiamata abbina di nuovo, mostra ancora il codice o il codice QR e conserva il nuovo abbinamento al posto del vecchio quando l'atleta lo accetta. Senza `pair=True` il pacchetto non abbina mai da solo, quindi a un telefono solo lontano ci si riconnette.

### Compilarlo da un clone

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### Gli esempi

`python/veloq/examples` contiene cinque script: `connect_and_list.py` abbina ed elenca le uscite più recenti, `training_summary.py` stampa i numeri di forma di questa settimana, di questo mese e degli ultimi tre e sei mesi, `import_folder.py` importa una cartella o uno zip, `export_library.py` esporta un periodo come zip, e `flow.py` abbina, elenca, legge un'uscita, la esporta e si riconnette. Quelli di lettura chiedono solo il permesso di lettura.

## Una shell, JavaScript o Go

La cartella degli esempi di `veloqrs` sotto `link/` ha `flow.sh`, `flow.mjs` e `flow.go`, che eseguono ciascuno il comando `veloq` e ne leggono il JSON: abbinano, elencano le uscite recenti, ne leggono una, la esportano e si riconnettono. Chiedono solo il permesso di lettura. Prima compila il comando da un clone, con `cargo install --debug --path` sul crate `veloq-cli`, che costruisce il binario `veloq`. Una build release si rifiuta di compilare finché la pagina Connect che porta con sé non è stata costruita, quindi da un clone usa la build di debug.

## Rust

Nemmeno il crate client, `veloq-link-client`, è pubblicato. `cargo run -p veloq-link-client --example link_flow` dal workspace Rust in un clone esegue lo stesso flusso in Rust.

## Il pulsante Script

La pagina Connect ha un pulsante Script che mostra queste configurazioni. Resta nascosto finché il pacchetto non è pubblicato, quindi una pagina che servi tu stesso non lo mostrerà ancora.
