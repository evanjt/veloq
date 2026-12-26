---
title: コンピューターでのインポートとエクスポート
description: 昔のアクティビティのフォルダーをページにドロップするか、ライブラリ全体を取り出す。作業はスマホが行い、あなたは確認するだけです。
sidebar:
  order: 4
translatedFrom: 862b802f6f46dc1721a68d8ff9ede853f85f5cda
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---
このページからは、ファイルをライブラリに入れることも、ライブラリを取り出すこともできます。保存と書き込みを行うのはスマホです。ページは、選んで見守る場所です。

どちらの作業でも、スマホで Veloq を開いたまま、最前面に出しておいてください。転送は書き込みなので、スマホがロック中やバックグラウンドのあいだは拒否されます。

## インポート

**Library**、続けて **Import** を開くか、ページのどこにでもファイルをドロップします。

{{walk connect-import}}

ページが受け付けるのは、FIT、GPX、TCX のファイルと、それらを入れたフォルダー、そしてスマホが開けるのと同じアーカイブや圧縮ファイル(ZIP、7z、TAR、gzip、bzip2、xz、Zstandard)です。ほかのサービスからのエクスポートも含みます。フォルダーは中のアクティビティファイルを探します。エクスポートがアクティビティの横に置いている CSV と JSON の一覧も一緒に送られるので、各アクティビティはエクスポートが付けた名前のまま残ります。Veloq のライブラリのエクスポートは丸ごと復元されます。スマホの設定と名前が置き換わるため、リンクにはインポートの権限に加えて編集の権限が必要で、復元はコンピューターの下に1件の変更として一覧に出ます。

1. ファイルをドロップします。キューに入るだけで、まだ何も送られません。
2. **Start** を押します。ページが、スマホにすでにあるファイルを確認し、残りだけを送ります。
3. スマホがスキャンして、見つけたものを表示します。新しいアクティビティ、持っているアクティビティに追加される分、すでにあるもの、アクティビティのないファイル、読み取れなかったファイルです。ドロップに同じファイルが2つ入っていても1つと数え、2つ目はコピーとして数えます。「すでにある」とは数えません。
4. プレビューを読んでください。**Import** を押すと保存されます。そのまま離れれば、何も保存されません。
5. 結果には、ファイルごとに、保存済み、重複の可能性があるものの横に保存、アクティビティのないファイル、スマホが理由を示す失敗のどれかが並びます。時計の活動量や睡眠のファイルにはアクティビティが入っていないので、失敗には数えません。**Open the activities added** を押すと、追加されたアクティビティへ移動します。

途中でリンクが切れても、止まったところから再開します。半分まで送ったインポートは、1日たつと破棄されます。

### ページが「インポートできません」と言うとき

インポートの権限なしでリンクしたブラウザーには **{{label connectPage.import.noRightTitle}}** と表示され、ドロップしても何も起きません。

{{walk connect-import-no-right}}

権限は、ブラウザーをリンクするときにスマホで付与します。もう一度リンクして、インポートを許可してください。[linking a computer](../linking-a-computer/) を見てください。

### ここには入らないもの

封印された Veloq のバックアップはライブラリ全体を復元するものなので、ここではなく、スマホの「Backup and restore」で開きます。筋トレのセッションは単独で入ります。保存したワークアウトか、完了したセッションとしてです。

## エクスポート

**Library**、続けて **Export** を開きます。

{{walk connect-export}}

形式を選びます。

| 形式 | 内容 |
|---|---|
| **{{label connectPage.export.encrypted}}** | バックアップと同じ封印されたオブジェクトです。開くにはリカバリーキーが必要です。 |
| **{{label connectPage.export.decrypted}}** | `library.json`、`record.json`、テーブル、そしてアクティビティごとのフォルダー(データ、FIT ファイル、元のファイル入り)。 |
| **{{label connectPage.export.gpx}}** | トラックのあるアクティビティごとに GPX ファイル1つ。 |
| **{{label connectPage.export.fit}}** | データサンプルのあるアクティビティごとに FIT ファイル1つ。 |
| **{{label connectPage.export.table}}** | アクティビティごとに1行の CSV。 |

期間と競技を選ぶか、アクティビティで選択した状態から開くと、その分だけを書き出せます。ページには見積もりのサイズが出ます。**{{label connectPage.export.build}}** を押して、保存先を選んでください。

GPX と FIT のファイルは、スマホで設定したとおり、各トラックの自宅付近の部分を省きます。オープンアーカイブは省きません。トラックはそのまま、自宅の位置も入っているので、そのファイルは人に見せないでください。半径の設定方法は、[backup topic](../../backup-and-privacy/leaving-home-out/) にあります。

### 知っておきたい上限

エクスポートは最大 {{fact import.exportMaxGiB}} GiB です。それより大きいライブラリは、作ったあとで拒否されるので、期間で分けて書き出し、できた分は自分でつなげてください。スマホは、リンクしたデバイスごとに一度に1つだけエクスポートを作り、自分のストレージがほぼいっぱいのときは断ります。

ブラウザーがディスクに直接保存できる場合は、アーカイブはそこへ流し込まれます。そうでない場合は、先にメモリに載せるため、大きなライブラリは収まらないことがあります。
