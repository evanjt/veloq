---
title: コンピューターでバックアップを開く
description: veloq-unseal コマンドを使い、スマホなしで、リカバリーキーだけで封印したバックアップや暗号化したエクスポートを読む方法。
draft: true
sidebar:
  order: 2
translatedFrom: 53e54d28e1d5098b1f66897a648e3f6cf76411be
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---
封印したバックアップを読むのに、Veloq もスマホも要りません。必要なのは、ファイルとリカバリーキーだけです。`veloq-unseal` は小さなコマンドで、それらを開き、アクティビティを FIT ファイルとして書き出します。FIT は、たいていのトレーニングソフトが読めます。

バックアップ先にあるものを読むので、まずファイルをコンピューターに持ってきてください。WebDAV サーバーの **Veloq** フォルダー、Veloq が書き込んだフォルダー、または **{{label backup.sectionExport}}** で作った暗号化エクスポートです。Google Drive のバックアップは、Veloq だけが開ける隠しフォルダーにあるので、その場合は代わりに暗号化エクスポートを作ってください。各ファイルが何かは、[バックアップの封印のしくみ](../how-backups-are-sealed/)にあります。

## ダウンロードを確認する

各リリースは、添付するすべてのファイルの SHA-256 ダイジェストを `SHA256SUMS` に載せています。ダウンロードしたフォルダーで、手元のファイルを次のように確認します。

```text
sha256sum --ignore-missing -c SHA256SUMS
```

`OK` で終わる行は、リリースがビルドされたときのファイルと一致しています。`FAILED` は、リリースの公開後にファイルが変更されたか壊れたということなので、バックアップを開く前にダウンロードし直してください。

## 実行する

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` はバックアップのフォルダー、暗号化したエクスポートの zip、または封印した 1 つのファイルで、`OUTPUT_DIR` はなければ作られます。リカバリーキーは、`VELOQ_RECOVERY_KEY` 変数、`--key-file` で指定したファイル、またはプロンプトから読み取られます。プロセス一覧やシェルの履歴に残ってしまうコマンドラインからは、決して受け取りません。キーのスペース、ハイフン、大文字小文字は関係ありません。

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

上のキーは仮のもので、何も開きません。

## 出てくるもの

- アクティビティごとに 1 つのファイル。バックアップが持っているままの形で、元ファイルがそれ自身の拡張子（`.fit`、`.gpx`、`.tcx`、`.health.json`）で出ます。元ファイルのないアクティビティには、保存された行から作り直した FIT ファイルが出ます。元ファイルの隣に保管されたさらなるファイルは、`<activity key>-<n>.<extension>` として出ます。
- `record.json`: セクション名、編集、設定。フォルダー内でいちばん新しいレコードから読みます。フォルダーはすべてのレコードを保管しているので、ツールは読んだレコードと、飛ばした古いレコードの数を知らせます。新しいスマホでの復元で残るような、同じリカバリーキーの別の鍵 ID のレコードは、その鍵 ID の名前のフォルダーに書かれます。
- `activity.json`: バックアップに、記録した筋トレのセッションが入っているとき。
- `wellness.json`: バックアップにウェルネスの行が入っているとき。

パックに Veloq 自身の行としてしか入っていないアクティビティには、元ファイルも FIT ファイルもないので、何も書き出されず、コマンドは最後にそれらを一覧します。拒否されたもの、欠けているもの、月の一覧と食い違うものは問題として表示され、コマンドは 1 で終了します。

## 止まるとき

| 表示 | 意味 |
|---|---|
| No sealed record was found | フォルダーにパックはあるが、レコードがない。ラップはレコードが持っているので、パックの隣に必要です |
| The recovery key does not open the sealed record | キーが違うか、別のライブラリのもの。キーを変える前に作ったバックアップには、古いキーが必要です |
| Holds no sealed objects | 入力に封印されたファイルがない |

終了コードは、問題なく終われば 0、問題があれば 1、使い方の誤りまたはキーがなければ 2 です。
