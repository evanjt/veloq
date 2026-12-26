---
title: Scripts en Python y en shell
description: Cómo llegar al teléfono desde un script con el paquete veloq de Python, una shell, JavaScript o Go, y cómo se ejecuta cada uno hoy.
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

Un script llega a tu biblioteca como lo hace la página de Connect: preguntándole al teléfono. No hay una dirección web a la que llamar ni un archivo que leer, así que un script pasa por el comando `veloq`, el paquete de Python o el cliente de Rust.

Ni el comando ni el paquete están todavía en un índice de paquetes. Hasta que lo estén, cada uno se compila desde un clon del código de Veloq.

## Python

El paquete necesita Python 3.11 o posterior. Es asíncrono:

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` vincula la primera vez y después devuelve el teléfono. `by` es `"qr"` o `"code"`, y `scope` son los permisos que pedir, con la lectura siempre incluida. La primera llamada vincula e imprime un código QR para escanear en **{{label remoteLink.title}}**, o con `by="code"` un código de doce caracteres para escribir ahí. Un método se llama como atributo, `phone.feed.page(limit=5)`, o por su nombre con `phone.call("feed.page", {"limit": 5})`. El paquete también tiene `import_files`, `export_library` y `discover`, y una respuesta en forma de tabla se convierte en una tabla de pandas con `to_pandas()`.

El paquete guarda su vinculación en `veloq-link-python.json`, en `XDG_CONFIG_HOME`, o en `~/.config` si no existe, o en el archivo que nombre `VELOQ_LINK_STATE`. Ese archivo es distinto del del comando, así que Python y el comando tienen cada uno su propio vínculo.

Cuando el teléfono ha quitado el ordenador, `connect` falla y lo dice si el teléfono responde. Si no responde, un ordenador quitado y un teléfono que no está se ven igual, así que el error también ofrece `connect(pair=True)`. Esa llamada vincula de nuevo, muestra otra vez el código o el QR, y guarda la nueva vinculación en lugar de la anterior cuando el atleta la acepta. Sin `pair=True` el paquete nunca vincula por su cuenta, así que a un teléfono que solo está ausente se vuelve a conectar sin más.

### Compilarlo desde un clon

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### Los ejemplos

`python/veloq/examples` contiene cinco scripts: `connect_and_list.py` vincula y lista las actividades más recientes, `training_summary.py` imprime las cifras de fitness de esta semana, este mes y los últimos tres y seis meses, `import_folder.py` importa una carpeta o un zip, `export_library.py` exporta un periodo como zip, y `flow.py` vincula, lista, lee una actividad, la exporta y se reconecta. Los de lectura piden solo el permiso de lectura.

## Una shell, JavaScript o Go

La carpeta de ejemplos de `veloqrs` bajo `link/` tiene `flow.sh`, `flow.mjs` y `flow.go`, que ejecutan cada uno el comando `veloq` y leen su JSON: vincular, listar actividades recientes, leer una, exportarla y reconectar. Piden solo el permiso de lectura. Compila antes el comando desde un clon, con `cargo install --debug --path` sobre el crate `veloq-cli`, que genera el binario `veloq`. Una compilación de release se niega a compilar hasta que se haya compilado la página de Connect que lleva, así que usa la compilación de depuración desde un clon.

## Rust

El crate cliente, `veloq-link-client`, tampoco está publicado. `cargo run -p veloq-link-client --example link_flow`, desde el espacio de trabajo de Rust de un clon, ejecuta el mismo flujo en Rust.

## El botón Script

La página de Connect tiene un botón Script que muestra estas configuraciones. Queda oculto hasta que se publique el paquete, así que una página que sirves tú mismo todavía no lo mostrará.
