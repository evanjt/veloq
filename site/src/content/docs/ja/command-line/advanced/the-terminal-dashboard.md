---
title: ターミナルダッシュボード
description: veloq dash の 12 のタブ、キー操作、スマホへの問い合わせの頻度、スマホが離れているときのために保存する封印コピー。
sidebar:
  order: 2
translatedFrom: e8237818d4648a7280fb9e2697f0dd54a59ee854
claims:
  - says: The dashboard has twelve tabs, opened by the keys 1 to 9, 0, minus and equals.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/tabs/mod.rs#TABS
  - says: The dashboard only reads, and it is in English only.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: A click works, and a right click is Escape.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs
  - says: Colour fading needs 24-bit colour, and NO_COLOR is honoured.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/palette.rs
  - says: The dashboard asks for changes about every 2 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/link.rs
  - says: The dashboard asks for the live session about every 10 seconds.
    proof: modules/veloqrs/rust/veloq-cli/src/dash/app.rs#LIVE_EVERY
  - says: What was opened is kept in a sealed copy beside the pairing file, and drawn while the phone is away.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: The copy's key is worked out from the pairing file next to it, so it guards a copied folder and not a stolen computer.
    proof: modules/veloqrs/rust/veloq-cli/src/copy.rs
  - says: --no-copy keeps no copy and deletes the one kept.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs
---
`veloq dash` は、ターミナルでライブラリを見守ります。スマホへのリンクを 1 本だけ持ち、スマホが答えたものを描画します。読み取るだけで何も変更しないので、求める権限は読み取りだけです。

## タブ

各タブはキーで開き、Tab キーと矢印キーでタブ間を移動します。

| キー | タブ | そのタブ専用のキー |
|---|---|---|
| `1` | サマリー | |
| `2` | アクティビティ | Enter で開く、Space で印を付ける（最大 10 件）、`f` でスポーツ、`s` で並び順、`/` で検索 |
| `3` | フィットネス | `[` と `]` で 42、90、180、365 日を選ぶ |
| `4` | インサイト | |
| `5` | 記録 | `[` と `]` で 42、90、365 日、または全期間を選ぶ |
| `6` | セクション | `v` でセクションとルートを切り替え、`s` で並び順、`/` で検索、Enter で開く |
| `7` | カレンダー | `[` と `]` で 4 週間ずつ移動 |
| `8` | ゾーン | `[` と `]` で 7、28、90、365 日を選ぶ、`s` でスポーツ |
| `9` | カーブ | `[` と `]` で 42、90、365 日を、その前の期間と比較する、`s` でカーブ |
| `0` | 筋トレ | `[` と `]` で 28、90、365 日を選ぶ |
| `-` | 比較 | `a` で軸、上下で系列を選ぶ、`x` で印を消す |
| `=` | ライブラリ | |

どのタブでも、`j` と `k`、Page Up、Page Down、Home、End で移動し、`r` で再読み込み、`c` で再接続、`m` でマウスをターミナルに返し、`q` で終了します。クリックも使え、右クリックは Escape です。`--no-mouse` を付けると最初からマウスをターミナルに任せるので、テキストを選択できます。

## 数値の描き方

数値は、それぞれの種類に合わせて描かれます。続いていくものは塗りつぶした面、合計は棒、セクションの挑戦はエンジンのトレンド帯の上にベストを星付きの点で、カーブと比較は細い線です。フェードには 24 ビットカラーの端末が必要です。`NO_COLOR` を設定すると色を切ります。

## スマホへの問い合わせ

ダッシュボードは、変更をおよそ 2 秒ごと、ライブセッションをおよそ 10 秒ごとにスマホへ問い合わせます。<!-- figure: the poll default in dash/link.rs, a struct field no constant owns, and LIVE_EVERY in dash/app.rs --> 答えるにはスマホを開いておく必要があります。読み取りは、スマホの短い起動で答えられることもあり、それは[リンクのページ](../../../connect/advanced/what-the-link-sends/)で説明しています。

## 保存されるコピー

ダッシュボードが開いたものは、ペアリングファイルの隣の `pairing.json.copy` に封印して保存されます。最大 {{fact dash.copyAnswers}} 件の答えが入り、スマホが離れているあいだ描画に使われます。それを超えると、最も前に読んだ答えから捨てられます。

封印の鍵は、隣にあるペアリングファイルから作られます。ペアリングファイルなしでフォルダーだけをコピーされた場合は守れますが、他の人があなたとしてそのコンピューターを使う場合は守れません。`--no-copy` を付けると何も保存せず、今あるコピーも削除します。
