---
title: veloq コマンド
description: veloq のすべてのサブコマンド、共通のフラグ、スクリプト向けの出力、終了コード、ペアリングの保存場所。
sidebar:
  order: 1
translatedFrom: f3053c897d4650db8c7d99219f2525fde770cd3c
claims:
  - says: Pairing again replaces the pairing, so a state file holds one phone.
    proof: modules/veloqrs/rust/veloq-link-client/src/saved.rs
  - says: The pairing is kept in the file named by --state, else VELOQ_STATE, else veloq/pairing.json in the platform's config folder.
    proof: modules/veloqrs/rust/veloq-cli/src/link.rs#state_path
  - says: The command exits with 0 when done or when there is nothing to send, 1 on an error, and 2 when an import was declined or stored nothing.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs
  - says: With --json an error is printed on standard output as an object with the event error and a message.
    proof: modules/veloqrs/rust/veloq-cli/src/main.rs#finish
  - says: With --json each line is one event, and the events are scanned, sending, building, reading, importing, waiting, resumed, preview, declined, imported, watched and exported.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: A waiting event says why, as background, dropped, silent or locked.
    proof: modules/veloqrs/rust/veloq-cli/src/report.rs
  - says: The command reads FIT, GPX and TCX files, loose or inside ZIP, GZ, TAR and TGZ archives, and a folder of them.
    proof: modules/veloqrs/rust/veloq-cli/src/scan.rs
  - says: veloq get refuses a method that writes, and veloq call runs any method.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: veloq pair asks for the import right unless told otherwise, and always adds the read right.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: The export forms are fit, gpx, table and decrypted, and the command has no sealed form.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: Export takes a period with --since and --until and sport families with --sports.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
  - says: With --watch, a file is taken once its size and time have stayed the same for --settle seconds, and the folders are listed again every --rescan seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/watch.rs
  - says: The command names itself to the phone as veloq-link-example.
    proof: modules/veloqrs/rust/veloq-link-client/src/lib.rs
---
`veloq` は、スマホにリンクしたコンピューター向けのコマンドです。Connect ページでできることをターミナルから行うので、スクリプトにも組み込めます。ライブラリはスマホに残り、各コマンドは必要なものをそのつど問い合わせます。

{{diagram import-from-a-folder}}

## リンクする

`veloq pair` は、ターミナルに QR コードを表示します。スマホで **{{label remoteLink.title}}** を開き、{{fact link.pairingSeconds}} 秒以内にスキャンしてください。何かが共有される前に、スマホがそのコンピューターに何を許すかを尋ねます。

{{walk settings-linked-devices}}

`--scope` は、読み取りに加えて求める権限を `read`、`import`、`edit`、`delete` から並べます。指定しなければ `import` を求め、読み取りは常に加わります。

ペアリングはファイルに保存され、1 台のスマホにつき 1 ファイルです。もう一度ペアリングすると置き換わります。`--state` で別のファイルを指定できるので、2 台のスマホには 2 つの状態ファイルが要ります。`veloq agent --pair` は、エージェントのペアリングをこれとは別のファイルに、隣り合わせで保存します。リンクは、{{fact link.idleDays}} 日間接続がないと失効し、接続のたびに更新されます。

## サブコマンド

| コマンド | 内容 |
|---|---|
| `veloq pair` | このコンピューターをスマホにリンクします。 |
| `veloq phones` | このネットワークでリンクを告知しているスマホと、ペアリング済みのスマホを一覧します。`--listen` で待ち受ける秒数を指定します。 |
| `veloq import PATH...` | パスをスキャンし、スマホにないものを送り、スマホのプレビューを表示して確認します。 |
| `veloq export --form FORM DIR` | ライブラリをフォルダーに書き出します。 |
| `veloq get METHOD [JSON]` | スマホに読み取りを 1 つ問い合わせます。書き込みのメソッドは拒否されます。 |
| `veloq call METHOD [JSON]` | 読み取りも書き込みも、どのメソッドでも呼び出します。 |
| `veloq methods` | すべてのメソッドと、必要な権限、その内容を一覧します。 |
| `veloq dash` | [ターミナルダッシュボード](../the-terminal-dashboard/)。 |
| `veloq agent` | 読み取り専用の[エージェント用サーバー](../giving-an-agent-your-library/)。`--pair` で先にエージェントをリンクします。 |
| `veloq connect` | このコンピューターから Connect ページを配信します。 |
| `veloq relay` | [自分用のリレー](../../../connect/advanced/running-your-own-relay/)を動かします。 |

`veloq --help` と `veloq SUBCOMMAND --help` で、すべてのフラグを確認できます。

### すべてのコマンドに共通のフラグ

`--json` は 1 行に 1 つの JSON オブジェクトを出力します。`--phone ADDR:PORT` はリレーより先に試すスマホの直接アドレスを指定します（`VELOQ_LINK_PHONE` でも指定できます）。`--relay` と `--stun` は自分用のリレーや STUN サーバーを指定し、`--direct-only` はリレーを一切使わず、`--state` はペアリングファイルを指定し、`--wait-limit` はスマホが戻るのを待つ秒数を決めます。`--wait-limit` がなければ、コマンドは永遠に待ちます。

## インポート

`veloq import` は、FIT、GPX、TCX ファイルのフォルダー、ファイル、アーカイブを受け付けます。スマホにすでにあるファイルを尋ね、残りだけを送ります。スマホがそれらをスキャンしてプレビューを表示するので、確認してください。`--yes` を付ければ自動で確認します。アクティビティが入るには、スマホを開いてロックを解除しておく必要があります。

`veloq import --watch --yes DIR` は動き続け、現れたり変わったりしたファイルを順にインポートします。プレビューはないので `--yes` が要ります。ファイルは、サイズと時刻が `--settle` 秒（既定は 2 秒）変わらなくなって初めて数えられ、変更通知を出さないドライブのために、フォルダーは `--rescan` 秒ごと（既定は 10 秒）に改めて一覧されます。各ファイルは、送信済み、保留、重複、読み取り不可、拒否、待機のどれかで終わります。

## エクスポート

`veloq export` は `fit`、`gpx`、`table`、`decrypted` を書き出します。それぞれ、Connect ページの FIT ファイル、GPX ファイル、アクティビティ表、オープンアーカイブに対応します。ページと Python にある封印形式はありません。`--since` と `--until` には `YYYY-MM-DD` の日付を渡します。アクティビティが記録された時点の壁時計として読まれ、このコンピューターのタイムゾーンではずらされません。同じ時計での秒数でも構いません。`--sports` には、Ride、Winter、Run、Water、Foot、Strength、Other のスポーツ系統を指定します。

## 出力と終了コード

進行状況は標準エラーに、結果は標準出力に出ます。`--json` を付けると、各行が 1 つのイベントになります。`scanned`、`sending`、`building`、`reading`、`importing`、`waiting`、`resumed`、`preview`、`declined`、`imported`、`watched`、`exported` のどれかです。`waiting` イベントは理由も伝えます。`background`、`dropped`、`silent`、`locked` のどれかです。`locked` は、スマホで Veloq が前面にないときの書き込みで、Veloq を開けば先へ進みます。

| 終了コード | 意味 |
|---|---|
| 0 | 完了、または送るものがなかった |
| 1 | エラー。標準エラーにテキストで、`--json` なら標準出力の `error` イベントで出る |
| 2 | インポートが拒否された、または何も保存されなかった |

スマホ側では、このコマンドのリンクは `veloq-link-example` と表示されます。
