---
title: バックアップの封印のしくみ
description: 封印したバックアップファイルの構成、どの鍵で開くか、コピーをいつ書くか、各バックアップ先が古いコピーをどれだけ残すか。
sidebar:
  order: 1
translatedFrom: f3d9b18d895e35a07840c0ffea11ebba847cb92c
claims:
  - says: Every encrypted file starts with the eight letters VQSEALED, a format version and a header length, then a JSON header, then the encrypted body.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/mod.rs#MAGIC
  - says: The body is encrypted with AES-256-GCM under a random data key, and the whole header is authenticated with it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Aes256Gcm
  - says: The data key is wrapped once under the recovery key, with Argon2id, and once under the platform key, with HKDF-SHA256.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/platform.rs#INFO_LABEL
  - says: A reader refuses a header that asks for more memory, passes or lanes than the format allows.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#MAX_M_KIB
  - says: Changing the recovery key makes a whole new data key and key id, and the old recovery key opens nothing sealed under the new one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#make_backup_key_with
  - says: The recovery key is 16 random bytes written as 26 letters and digits, and spaces, hyphens and letter case do not matter when it is typed.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#normalise_recovery_key
  - says: A sealed backup file is one of five kinds, a record, a month of activities, the list of those months, the wellness rows and the recorded strength sessions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Kind
  - says: A month of activities, the list of months, the wellness rows and the strength sessions carry no wraps, and name their key by its id.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/pack.rs#pack_name
  - says: Backups are written and sent only once the recovery key is saved.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#SEAL_WITHHELD
  - says: A run is throttled to one a day, and on opening the app a run starts when the last is more than seven days old or a copy is still owed.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#STALE_INTERVAL_MS
  - says: Each record copy is downloaded again and compared by size and SHA-256 before it counts.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#verifyCarrierCopy
  - says: Each month of activities is sent with a check too.
    proof: src/features/settings/lib/autobackup/ridePacks.ts#putVerified
  - says: The record copy written on the phone each run is carried by the iPhone device backup, and Android's own backup is off for the app.
    proof: src/shared/storage/platformRecord.ts#PLATFORM_RECORD_FILE
  - says: What a backup holds is chosen in three scopes, and the defaults differ between Android and iPhone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/scope_choice.rs#default_on
  - says: No backup carries the coordinates of the export home, only that one was set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#EXPORT_HOME
  - says: Google Drive and iCloud Drive prune old copies, WebDAV and folders do not.
    proof: src/features/settings/lib/autobackup/backends/retention.ts#backupsToPrune
  - says: A plain zip an earlier version left on a destination stays there until you delete it in the backup history.
    proof: src/features/settings/lib/backup/deleteBackupEntry.ts#deleteActionFor
  - says: The file kinds the app restores are .sealed, .zip, .veloq and .veloqdb, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---
バックアップは、スマホを離れる前に封印されます。このページでは、それが何を意味するかを説明するので、自分で判断できます。また、Veloq がコピーをどう扱うかも説明します。

バックアップのオン、保存先の選択、リカバリーキーの保管は、設定の {{label settings.groupKeeps}} から開く **{{label backup.title}}** で行います。

{{walk settings-backup}}

## 2 つの鍵と 1 つのデータ鍵

各バックアップは、ライブラリのために 1 度だけ作る、ランダムな**データ鍵**で暗号化されます。データ鍵がそのまま保存されることはありません。ラップ、つまり別の鍵で暗号化した形で保存され、1 つのバックアップには 2 つのラップが入ることがあります。

| ラップ | 開ける鍵 | 作り方 |
|---|---|---|
| リカバリー | 入力または貼り付けたリカバリーキー | Argon2id のあと AES-256-GCM |
| プラットフォーム | あなたのスマホのアカウントがあなたのために保管するランダムな鍵 | HKDF-SHA256 のあと AES-256-GCM |

プラットフォームの鍵は、iPhone では iCloud キーチェーンに、エンドツーエンドの暗号化バックアップが使える Android では Google の Block Store にあります。同じアカウントでサインインした新しいスマホでの復元に、入力を不要にするためのものです。Veloq はまずこれを黙って試し、ファイルが開かなければリカバリーキーを求めます。コンピューターでは使えず、使えるのはリカバリーキーだけです。

リカバリーキーを変更すると、まったく新しいデータ鍵ができるので、古いリカバリーキーでは、以後に封印されたものは何も開きません。すべてが新しい鍵で暗号化し直され、各バックアップ先に送り直されます。古い鍵で作られたファイルには、今も古い鍵が必要です。

### リカバリーキー

16 のランダムなバイトを、英字 A〜Z と数字 2〜7 の 26 文字で表し、4 文字ずつのグループに分け、最後は 2 文字にします。入力し直すときは、スペース、ハイフン、大文字小文字は無視されます。スマホにロックが設定されていれば、Face ID、Touch ID、指紋、スマホの PIN で本人であることをスマホ自身が確認してから表示されます。**{{label backup.recoveryKeyChange}}** で新しいキーを作れます。

キーが保存されるまで、バックアップは書き込まれず、送られもしないので、取り戻せない鍵で封印されたバックアップができることはありません。自動バックアップがオンで、保存されたキーがないスマホには、保存するまで **{{label backup.pausedForKey}}** と表示されます。

| 持っているもの | 結果 |
|---|---|
| リカバリーキーとバックアップ | どのスマホでも復元でき、コンピューターでも開ける |
| まだ動く古いスマホ | そこでリカバリーキーを変更し、もう一度バックアップする |
| リカバリーキーなし | リカバリーのラップでは開けない。予備を持っている人はいない |

リカバリーキーなしの復元がプラットフォームの鍵で開くかどうかは、このページのために実機では試していないので、ここでは約束しません。

## ファイル

封印したファイルの構成は次のとおりです。

| 部分 | サイズ | 内容 |
|---|---|---|
| マジック | 8 バイト | 文字 `VQSEALED` |
| フォーマットバージョン | 2 バイト | 1 |
| ヘッダー長 | 4 バイト | リトルエンディアン、最大 64 KiB |
| ヘッダー | 記された長さ | JSON: 種類、鍵導出の設定、暗号、鍵 ID、ラップ、ペイロードのナンスとエンコード |
| 本体 | 残り | AES-256-GCM で暗号化したペイロード |

ヘッダー全体が本体とあわせて認証されるので、どのフィールドを変えても、1 バイトも読まれないうちにファイルが失敗します。鍵の導出には、{{fact seal.memoryMiB}} MiB のメモリ、{{fact seal.passes}} 回のパス、{{fact seal.lanes}} レーンが必要です。ヘッダーは中身が検証される前に読まれるので、リーダーは、{{fact seal.mostMemoryMiB}} MiB、{{fact seal.mostPasses}} パス、{{fact seal.mostLanes}} レーンを超える要求をするヘッダーを拒否します。本体の中身のバイト単位の構成は、[Veloq が読み書きするファイル](../file-formats/)にあります。

### 5 種類のファイル

| 種類 | 内容 | ラップを持つか |
|---|---|---|
| レコード | 名前、セクション、設定 | はい |
| アクティビティの月 | 暦の 1 か月分のアクティビティ | いいえ |
| 月の一覧 | バックアップ先にどの月があるか | いいえ |
| ウェルネス | 睡眠、安静時心拍数、HRV、体重の行と、名前、性別、生年月日 | いいえ |
| アクティビティ | 記録した筋トレのセッション | いいえ |

ラップを持つのはレコードだけです。ほかの 4 つは同じデータ鍵で暗号化され、その ID で鍵を指すので、バックアップ先にはファイルごとではなく、ラップのコピーが 1 つだけ置かれます。その結果、レコードはアクティビティの隣に置かれている必要があります。アクティビティの月だけでは開けません。

名前も同じ規則です。レコードは `veloq-backup-YYYY-MM-DD-HHMMSS.sealed` です。ほかは、小文字の英字と数字で書いた鍵 ID を含みます。月は `veloq-pack-<key id>-YYYY-MM.sealed`、一覧は `veloq-packs-<key id>.manifest.sealed`、そして `veloq-wellness-<key id>.sealed` と `veloq-activity-<key id>.sealed` です。

## バックアップに入るもの

**{{label backup.sectionDestinations}}** の **{{label backup.sectionWhat}}** で、3 つの範囲を選びます。

| 範囲 | 内容 | Android | iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | セクション名と編集、設定 | 常に | 常に |
| {{label backup.scopeActivity}} | アクティビティファイル、ストリーム、そこから計算した数値 | オン | オフ。スマホがすでにアクティビティを送っている場合を除く |
| {{label backup.scopeWellness}} | 睡眠、安静時心拍数、HRV、体重 | オン | オフ |

これらは、選ぶ前の初期値です。どのバックアップにも決して入らないものは、認証情報と鍵、Garmin の選択、アップロードの許可、各ヘルスのソースをどこまで読んだか、新機能紹介とサポートカードの状態、最後の同期の時刻、エクスポートの自宅の座標です。バックアップには、自宅が設定されていることと、その半径だけが記録されるので、復元したあとは自宅を設定し直します。

## コピーが書かれるとき

- 同期のあと、またアプリがバックグラウンドに移るとき。ただし 24 時間に 1 回まで。
- アプリを開いたとき。自動バックアップがオンで、最後のコピーが 7 日より古い場合、またはまだ未送信のコピーがある場合。
- 再接続したとき。まだ未送信のコピーを送る場合だけ。
- **{{label backup.autoBackup}}** をオンにしたとき、すぐに。

夜間のスケジュールはなく、アプリが開かれたことが必要です。レコードのコピーは、書いたあとでバックアップ先から読み戻し、送ったものとサイズと SHA-256 で比べます。違うコピーはバックアップとは数えられず、送り直されます。アクティビティの月は、それ専用のチェックをつけて送られます。失敗したバックアップ先は、自動で再試行されます。

## コピーの行き先

実行のたびに、スマホ自体にもレコードを書き、前のものを置き換えます。iPhone のデバイスバックアップはこのファイルを含むので、それから設定したスマホは、このファイルを見つけます。Android 自身のバックアップは、Veloq についてはオフで、何も含みません。

| バックアップ先 | 内容 | 古いコピー |
|---|---|---|
| フォルダー | 選んだすべての範囲。ただし iCloud Drive の中のフォルダーは、名前、セクション、設定だけ | 残る |
| Google Drive（Android） | 選んだすべての範囲。Veloq だけが開ける隠しフォルダーに置く | 整理される |
| iCloud Drive（iPhone） | 名前、セクション、設定だけ | 整理される |
| Nextcloud などの WebDAV | 選んだすべての範囲。Veloq という名前のフォルダーに置く | 残る |

iCloud Drive が受け付けるのは、名前、セクション、設定だけです。iPhone でアクティビティデータやウェルネスをオンにすると、警告のあと、iCloud へのバックアップは止まります。

WebDAV のアドレスは、どのホストでも `http://` で始められます。アプリはまずサーバーが `https://` で応答するかを調べ、応答すればそのアドレスに切り替えます。`http://` でしか応答しない場合は、パスワードが暗号化されずに流れる、とアプリが警告します。新しいバックアップは、どちらの場合も、スマホを離れる前に暗号化されます。

### 整理で残るもの

Google Drive と iCloud Drive はアプリで中身を閲覧できない保管場所なので、毎日バックアップしていると際限なく増えます。実行のたびに、次のものを残し、残りを削除します。

- 最新の {{fact backup.keepNewest}} 個のコピー
- コピーがある直近の {{fact backup.keepWeeks}} 週それぞれの最新のコピー（週は月曜に始まる）
- コピーがある直近の {{fact backup.keepMonths}} か月それぞれの最新のコピー

数えるのは暦の週や月ではなく、コピーがある週と月なので、長い空白があっても、その前後のコピーが失われることはありません。書いたばかりのコピーは決して削除されず、自分のコピーが一覧にない実行は何も削除しません。フォルダーと WebDAV は、自分で片付けるまで増え続けます。

### 古い平文のコピー

前のリリースは、暗号化されていない zip を書いていました。スマホには、どの zip を Veloq が書いたかを証明するものがないので、Veloq はそれらを削除しません。自分で削除するまで、そのバックアップ先に残り、その場所にアクセスできる人なら誰でも読めます。バックアップ履歴を開いて、平文のコピーを選び、削除してください。履歴に削除がない場合は、バックアップ先自身のアプリでファイルを削除します。平文の zip は今も読み取れます。復元は `.sealed`、`.zip`、古い `.veloq` の設定ファイル、古い `.veloqdb` のデータベースのコピーを受け付けます。

## ヘルスデータ

Health Connect や Apple ヘルスケアのデータを含む封印コピーがどこかへ送られる前に、アプリはその 2 つそれぞれについて 1 度だけ確認し、同意するまで何も送りません。
