---
title: Python とシェルのスクリプト
description: veloq の Python パッケージ、シェル、JavaScript、Go からスマホにアクセスする方法と、現時点での実行のしかた。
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
スクリプトは Connect ページと同じ方法、つまりスマホに問い合わせることでライブラリにアクセスします。呼び出す Web アドレスも読み込むファイルもないので、スクリプトは `veloq` コマンド、Python パッケージ、Rust クライアントのどれかを通します。

コマンドもパッケージも、まだパッケージインデックスには載っていません。載るまでは、Veloq のソースをクローンしてビルドします。

## Python

パッケージには Python 3.11 以降が必要です。非同期で動きます。

```python
import asyncio
import veloq

async def main():
    async with await veloq.connect() as phone:
        page = await phone.feed.page(limit=5)
        print(page)

asyncio.run(main())
```

`veloq.connect(name, by=..., scope=..., address=..., relay=..., stun=..., direct_only=...)` は、初回にペアリングし、2 回目以降はスマホを返します。`by` は `"qr"` か `"code"`、`scope` は求める権限で、読み取りは常に含まれます。最初の呼び出しでペアリングが行われ、**{{label remoteLink.title}}** でスキャンする QR コードが表示されます。`by="code"` なら、そこに入力する 12 文字のコードが表示されます。メソッドは `phone.feed.page(limit=5)` のように属性として呼ぶか、`phone.call("feed.page", {"limit": 5})` のように名前で呼びます。パッケージには `import_files`、`export_library`、`discover` もあり、表形式の答えは `to_pandas()` で pandas の表にできます。

パッケージはペアリングを、`XDG_CONFIG_HOME` の `veloq-link-python.json` に保存します。未設定なら `~/.config`、`VELOQ_LINK_STATE` でファイルを指定した場合はそのファイルです。このファイルはコマンドのものとは別なので、Python とコマンドはそれぞれ自分のリンクを持ちます。

スマホがそのコンピューターを削除していた場合、`connect` は失敗し、スマホが応答すればその旨を伝えます。応答がなければ、削除されたコンピューターと離席中のスマホは見分けがつかないので、エラーは `connect(pair=True)` も案内します。この呼び出しは改めてペアリングし、コードか QR コードをもう一度表示して、アスリートが承認したら新しいペアリングを古いものの代わりに保存します。`pair=True` がなければ、パッケージが勝手にペアリングし直すことはないので、単に席を外しているだけのスマホには再接続されます。

### クローンからビルドする

```
pip install maturin
cd python/veloq
maturin build --release --out dist
pip install dist/veloq-*.whl
```

### サンプル

`python/veloq/examples` には 5 つのスクリプトがあります。`connect_and_list.py` はペアリングして最新のアクティビティを一覧表示し、`training_summary.py` は今週、今月、直近 3 か月と 6 か月のフィットネスの数値を表示し、`import_folder.py` はフォルダーか zip をインポートし、`export_library.py` は期間を zip でエクスポートし、`flow.py` はペアリング、一覧、1 件の読み取り、エクスポート、再接続を行います。読み取りのスクリプトは読み取り権限だけを求めます。

## シェル、JavaScript、Go

`link/` の下にある `veloqrs` のサンプルフォルダーには `flow.sh`、`flow.mjs`、`flow.go` があります。どれも `veloq` コマンドを実行してその JSON を読み、ペアリング、最近のアクティビティの一覧、1 件の読み取り、エクスポート、再接続を行います。求める権限は読み取りだけです。先にクローンからコマンドをビルドしてください。`veloq-cli` クレートに対して `cargo install --debug --path` を実行すると、バイナリ `veloq` ができます。リリースビルドは、同梱する Connect ページがビルドされるまで失敗するので、クローンからはデバッグビルドを使ってください。

## Rust

クライアントクレート `veloq-link-client` も公開されていません。クローンの Rust ワークスペースで `cargo run -p veloq-link-client --example link_flow` を実行すると、同じ流れを Rust で動かせます。

## スクリプトボタン

Connect ページには、これらの設定を表示するスクリプトボタンがあります。パッケージが公開されるまでは非表示なので、自分で配信しているページにはまだ出ません。
