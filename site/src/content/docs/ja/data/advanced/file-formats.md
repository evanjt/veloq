---
title: Veloq が読み書きするファイル
description: ライブラリのエクスポートの構成、アーカイブの見分け方、GPX と FIT のエクスポートの中身、復元が受け付けるバックアップファイル。
sidebar:
  order: 2
translatedFrom: ba6856ba2214bb69ed896aba5467a3c789cb74c9
claims:
  - says: A library export comes in two forms, open files that any unzip tool reads and sealed objects that need the recovery key.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: An archive is told apart by its listing and never by its name, with library.json meaning decrypted and a .sealed entry meaning encrypted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/archive_import.rs#ArchiveForm
  - says: An activity is stored under the key it was packed with, so importing an archive again stores nothing.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/ride_bytes.rs#store_packed_ride
  - says: A decrypted export lists its entries as library.json, record.json, tables, and a folder for each activity with streams.bin, a rebuilt FIT file and the kept originals.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#SEALED_RECORD_ENTRY
  - says: The identity and device tables are left out of an export, so the link's private key is never in the file.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LIBRARY_EXPORT_FORMAT
  - says: A single GPX file is GPX 1.1 with latitude and longitude to six places, and the start time only in the metadata.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#generate_gpx
  - says: A single FIT file is the original with only the messages that describe the activity, and the serial number and sensor numbers blanked, unless the home trim cut the track, and then it is rebuilt from what is stored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#kept_fit_original_with_source
  - says: The export sheet's FIT line says whether the file is the kept original or one rebuilt from stored rows, and a kept original holds no edits made in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#fit_source_of
  - says: A FIT course made from a route or a section holds a Start and a Finish point.
    proof: modules/veloqrs/rust/veloqrs/src/fit/course.rs
  - says: The bulk forms the engine can write are encrypted, decrypted, a zip of GPX files, a zip of FIT files and one table of activities.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: The app restores .sealed, .zip, .veloq and .veloqdb files, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---
このページはリファレンスです。Veloq が作る各ファイルに何が入っているかを挙げるので、アプリなしでも、自分やスクリプトで開けます。封印したファイルの暗号化については、[バックアップの封印のしくみ](../how-backups-are-sealed/)にあります。

## ライブラリのエクスポート

**{{label backup.title}}** の **{{label backup.sectionExport}}** で、**{{label backup.exportBackup}}** を使って作ります。2 つの形式のどちらかを選びます。

- **{{label backup.exportEncrypted}}**: 保管向けの形式です。バックアップ先に置かれるのと同じ封印済みのオブジェクトを、1 つの zip にまとめたもので、別のスマホの Veloq、またはコンピューターでリカバリーキーを使って開けます。
- **{{label backup.exportDecrypted}}**: 中身がそのまま読めるファイルです。zip を持っている人は誰でも、あなたのトレーニングを読めます。

どちらの形式でも、アクティビティは自宅の設定でトリミングされず、設定がオンのとき、復号したエクスポートの `library.json` がそのことを記します。日付やスポーツで絞り込んでいない限り、ライブラリにあるすべてのアクティビティが載り、Health Connect や Apple ヘルスケア由来のものも含まれます。

### 復号したもの

```text
library.json                       索引: 形式、スキーマのバージョン、オプション、アクティビティ
record.json                        名前、セクション、設定。レコードバックアップが書くのと同じ形
tables/<name>.jsonl                ライブラリ全体の 1 つのテーブル。1 行に JSON の行を 1 つ
tables/<name>.bin                  そのテーブルのバイナリ列
rides/<key>/streams.bin            アクティビティに保存されたストリーム
rides/<key>/activity.fit           サンプルのあるアクティビティについて、そこから作り直した FIT ファイル
rides/<key>/original.<ext>         取り込んだ、またはダウンロードしたままのファイル: fit、gpx、tcx
rides/<key>/original-<n>.<ext>     同じアクティビティについて持っている別のファイル。1 から番号を付ける
rides/<key>/tables/<name>.jsonl    スイムのレングス、筋トレのセットなど
```

索引は最後に書かれるエントリーなので、アーカイブに何が入っているかが並びます。サンプルのないアクティビティには FIT ファイルがありません。派生したテーブル、識別用のテーブル、デバイスのテーブルは含まれないので、リンクしたコンピューターの秘密鍵がファイルに入ることはありません。どのテーブルがどこに入るかは、エンジン自身のテーブル宣言から読み取るので、ここには載せていません。

### 暗号化したもの

圧縮せずに格納した（stored）エントリーだけの 1 つの zip です。封印したレコード、アクティビティの月ごとに 1 つずつの封印ファイル、封印した月の一覧、ウェルネスとアクティビティのファイルが入っています。`library.json` はなく、中に読めるものは何もなく、作るにはリカバリーキーが必要です。

### Veloq はどう見分けるか

Veloq は zip の中身の一覧を読み、名前は見ません。

| 一覧にあるもの | 判定 |
|---|---|
| `library.json` | 復号したライブラリのエクスポート |
| `.sealed` で終わるエントリー | 暗号化したライブラリのエクスポート |
| `record.json` だけの 1 エントリー | レコードバックアップ |
| zip ではなく `VQSEALED` で始まる単一のファイル | 封印したレコード |
| それ以外 | 記録。ファイルのインポートで読み取る |

アクティビティはエクスポートしたときのキーで保存されるので、同じアーカイブを 2 回インポートしても、2 回目は何も保存されません。誰も宣言していない行を持つファイルは、何も書き込みません。読み戻されるのは、エンジンが名前を挙げているテーブルだけです。

## 1 つのアクティビティ、ルート、セクション

各ページにエクスポートがあります。アクティビティは GPX と FIT、ルートやセクションは GPX と FIT コースを出力します。筋トレのセッションは JSON と CSV も出します。

- **GPX** は GPX 1.1 です。緯度と経度は小数点以下 6 桁で、標高は持っている場合に書かれます。各ポイントには個別の時刻がありません。アクティビティの開始はファイルのメタデータに、エクスポートした時刻は説明に入ります。
- アクティビティの **FIT** は、チェックを通った元ファイルがあって、自宅のトリミングでトラックが切られていなければ、その元ファイルです。ただし、あなたや時計を表すメッセージ（ユーザープロフィール、ゾーン、設定）は取り除かれ、シリアル番号とセンサー番号は空欄にされます。レコード、ラップ、セッション、デベロッパーフィールドは、書かれたままです。元ファイルがなければ、保存された行から作り直します。すべてのメッセージを含む、保管された元ファイルそのものは、復号と暗号化のどちらのライブラリエクスポートにも入っています。

保管された元ファイルには、新しい名前や別のスポーツなど、Veloq で行った編集は入りません。エクスポートシートの FIT の行が、共有する前に、どちらのファイルになるかを教えてくれます。
- ルートやセクションの **FIT コース**は、ラインを、スタートとフィニッシュのポイントつきで持っています。

iPhone ではファイルが共有シートに渡されます。Android では、共有か端末に保存かを選びます。

## 復元が受け付けるバックアップファイル

| 拡張子 | 内容 | 先頭バイトでの判別 |
|---|---|---|
| `.sealed` | 封印したレコード。現在のバックアップ | 文字 `VQSEALED` |
| `.zip` | 前のリリースの平文のレコードバックアップ。今も読み取れる | zip ヘッダー |
| `.veloq` | いちばん古いバックアップ。JSON の設定ファイル | `{` |
| `.veloqdb` | データベースのコピー。復元時に変換される | SQLite ヘッダー |

1 つのファイルだけを復元すると、名前、セクション、設定が戻ります。アクティビティは隣にあるファイルから来るので、取り戻すには、元のバックアップ先を **{{label backup.sectionDestinations}}** で設定してから、**{{label backup.history}}** から復元してください。

`.veloqdb` ファイルはデータベースのコピーで、そのアクティビティは復元に含まれません。intervals.icu に接続していれば、そこから再びダウンロードされるので、戻るまでファイルを取っておいてください。intervals.icu がなければ取り込まれず、復元がそう伝えます。

## リンク経由の一括ファイル

エンジンは、アクティビティごとに GPX を 1 つずつ入れた zip、アクティビティごとに FIT を 1 つずつ入れた zip、アクティビティごとに 1 行の CSV 1 つを書き出すこともできます。アプリのエクスポートシートが出すのは上の 2 つの形式で、これらは出しません。GPX と FIT の zip には、単一のエクスポートと同じく自宅のトリミングが適用されます。
