---
title: リンク API
description: スマホのメソッドの名前と権限、プロトコルのバージョン、1 本の接続の上限、呼び出しが返すエラー、そしてリンクが提供しないもの。
sidebar:
  order: 5
translatedFrom: 29dd3e1fa09587a6532617d669453de0e9e3a1fb
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---
Connect ページ、`veloq` コマンド、Python パッケージがすることはすべて、スマホ上の名前付きメソッドの呼び出しです。このページは、スクリプトを書く人がその呼び出しについて知っておくことをまとめています。Web インターフェースではありません。リクエストを送れるアドレスをスマホは持っていません。

## Web アドレスはありません

HTTP や REST のインターフェースも、あなたのデータを持つサーバーもコンピューター上にはありません。スクリプトは [`veloq` コマンド](../the-veloq-command/)、[Python パッケージ](../scripts-in-python-and-a-shell/)、Rust クライアントのいずれかを通してスマホに届きます。どれも、[リンクが送るもの](../../../connect/advanced/what-the-link-sends/)で説明している暗号化されたリンクを使います。

## メソッド

メソッドには `feed.page` のような名前があり、必要な権限、書き込みをするかどうか、説明が付いています。`veloq methods` はスマホ上のすべてのメソッドを権限付きで一覧表示し、`veloq get METHOD '{"limit":5}'` と `veloq call` は、JSON のパラメーターを付けて 1 つ実行します。

表を持っているのはエンジンです。メソッドの一覧、TypeScript の型、JSON スキーマはそこから生成されるので、エンジンにメソッドを足せば 3 つすべてに現れます。

どの呼び出しにも 4 つの権限のどれかが必要で、アスリートがペアリングのときに与えます。

| 権限 | デバイスにできること |
|---|---|
| read | すべての読み取りとライブラリのエクスポート。デバイスは常にこの権限を持ちます |
| edit | 名前の変更、除外、設定の変更、セクションの編集 |
| import | アクティビティファイルの取り込み |
| delete | セクション、筋トレのワークアウト、ラベルをすべてのアクティビティから削除 |

アクティビティを削除するメソッドはありません。

## プロトコルのバージョン

スマホとクライアントは、最初に送る `link.hello` で、それぞれが話せる最新と最古のバージョンを伝え、双方が持つ最も高いバージョンで通信します。現在のバージョンは {{fact link.protocol}} で、スマホが今も応答する最古のバージョンは {{fact link.oldestProtocol}} です。スマホの最古より古いクライアント、またはクライアントの最古より古いスマホには、更新するよう伝えます。

バージョン 3 以降の返信はバイナリフレームの集まりです。各フレームは 10 バイトのヘッダーの後ろに最大 16 KiB を運び、長い返信は分割の前に gzip で圧縮されます。

## 上限

- 1 本の接続が同時に抱えられる問い合わせは {{fact link.asksOutstanding}} 件です。次の問い合わせには `busy` を返し、実行しません。
- 一覧が 1 ページで返すのは最大 {{fact link.pageRows}} 行です。続きは次のページを求めて読みます。
- エクスポートは一度に最大 1 MiB まで読み取れます。

## エラー

| 返答 | 意味 |
|---|---|
| `not linked` | スマホにこのデバイスのリンクがないか、リンクが終了している |
| `not permitted: this device has no X scope` | 呼び出しに必要な権限がデバイスに与えられていない |
| `phone locked` | 書き込みのとき、スマホで Veloq が前面にない |
| `unknown method: NAME` | その名前のメソッドがスマホにない |
| `busy` | 問い合わせがすでに {{fact link.asksOutstanding}} 件、処理待ちになっている |
| `bad id` | リクエストの id がフレームに載せられない値 |
| `version` | 双方に共通のプロトコルバージョンがない |
