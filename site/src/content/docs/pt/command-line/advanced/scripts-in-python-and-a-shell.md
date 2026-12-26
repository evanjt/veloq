---
title: Scripts em Python e em shell
description: Alcançar o celular a partir de um script com o pacote Python veloq, um shell, JavaScript ou Go, e como cada um roda hoje.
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

Um script alcança a sua biblioteca do mesmo jeito que a página Connect: pedindo ao celular. Não há endereço web para chamar nem arquivo para ler, então um script passa pelo comando `veloq`, pelo pacote Python ou pelo cliente em Rust.

Nem o comando nem o pacote estão num índice de pacotes ainda. Até estarem, cada um é compilado a partir de um clone do código-fonte do Veloq.

## Python

O pacote precisa do Python 3.11 ou mais novo. Ele é assíncrono:

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` pareia na primeira vez e devolve o celular nas seguintes. `by` é `"qr"` ou `"code"`, e `scope` são os direitos a pedir, com a leitura sempre incluída. A primeira chamada pareia e imprime um QR code para escanear em **{{label remoteLink.title}}**, ou, com `by="code"`, um código de doze caracteres para digitar ali. Um método é chamado como atributo, `phone.feed.page(limit=5)`, ou pelo nome, com `phone.call("feed.page", {"limit": 5})`. O pacote também tem `import_files`, `export_library` e `discover`, e uma resposta em tabela vira uma tabela do pandas com `to_pandas()`.

O pacote guarda o pareamento em `veloq-link-python.json` dentro de `XDG_CONFIG_HOME`, ou em `~/.config` se ela não existir, ou no arquivo que `VELOQ_LINK_STATE` indicar. Esse arquivo é separado do arquivo do comando, então o Python e o comando guardam cada um o seu vínculo.

Quando o celular removeu o computador, `connect` falha e avisa, se o celular responder. Se ele não responder, um computador removido e um celular longe se parecem, então o erro também oferece `connect(pair=True)`. Essa chamada pareia de novo, mostra o código ou o QR code mais uma vez e guarda o novo pareamento no lugar do antigo assim que o atleta o aceitar. Sem `pair=True` o pacote nunca pareia por conta própria, então um celular que só está longe é reconectado.

### Compilando a partir de um clone

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### Os exemplos

`python/veloq/examples` traz cinco scripts: `connect_and_list.py` pareia e lista as atividades mais novas, `training_summary.py` imprime os números de fitness desta semana, deste mês e dos últimos três e seis meses, `import_folder.py` importa uma pasta ou um zip, `export_library.py` exporta um período como zip, e `flow.py` pareia, lista, lê uma atividade, a exporta e reconecta. Os que só leem pedem apenas o direito de leitura.

## Um shell, JavaScript ou Go

A pasta de exemplos do `veloqrs`, em `link/`, tem `flow.sh`, `flow.mjs` e `flow.go`, que rodam o comando `veloq` e leem o JSON dele: parear, listar atividades recentes, ler uma, exportá-la e reconectar. Eles pedem apenas o direito de leitura. Compile antes o comando a partir de um clone, com `cargo install --debug --path` no crate `veloq-cli`, que gera o binário `veloq`. Um build de release se recusa a compilar até que a página Connect que ele carrega tenha sido construída, então use o build de debug a partir de um clone.

## Rust

O crate do cliente, `veloq-link-client`, também não está publicado. `cargo run -p veloq-link-client --example link_flow`, no workspace Rust de um clone, roda o mesmo fluxo em Rust.

## O botão Script

A página Connect tem um botão Script que mostra essas configurações. Ele fica escondido até o pacote ser publicado, então uma página que você mesmo serve ainda não vai mostrá-lo.
