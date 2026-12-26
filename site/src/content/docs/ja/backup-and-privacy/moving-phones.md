---
title: 別のスマホに移る
description: 新しいスマホで、バックアップ先またはファイルからライブラリを取り戻す方法。
sidebar:
  order: 4
translatedFrom: c0571691edff3f46b3a7d968af8dfe51dcf08441
claims:
  - says: On a signed-in library with no activities, a found backup is offered once, and is never applied before it shows which one it is and when it was written.
    proof: src/features/settings/lib/backup/restorePrompt.ts#restorePromptDue
  - says: A sealed record from another library on the phone holds backups until you restore it or replace it, and is never offered on the feed.
    proof: src/features/settings/lib/backup/foreignRecord.ts
  - says: Restoring replaces settings and section names with the backup's.
    proof: src/i18n/locales/en-GB.json#restoreInfo
  - says: A backup can be opened from a file with Import backup.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: The device copy is not listed in Find backups.
    proof: src/i18n/locales/en-GB.json#noBrowsableDestination
  - says: On a new iPhone the device copy comes back from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android nothing on the phone moves to a new one, since Android's own backup is off for Veloq.
    proof: src/plugins/with-android-backup.js#configureManifest
  - says: Each phone keeps its own library, so names and sections changed on one phone do not reach another.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/naming.rs#set_section_name
  - says: Activities arrive on each phone by sync from the services you connect.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_activities_window
  - says: Google Drive backups restore on Android only, so a folder or server is the way back on an iPhone.
    proof: src/i18n/locales/en-GB.json#carrierGoogleDriveDescription
---

新しいスマホに必要なものは 2 つ、サインインとリカバリーキーです。古いスマホを初期化する前に、キーを取り出しておいてください。

## かんたんな方法

新しいスマホでサインインするか、アカウントなしで始めます。Veloq がバックアップを見つけると、フィードにカードが出て、いつ作られたものかが表示されます。「はい」と言うまで、何も適用されません。「いいえ」でも大丈夫で、あとからいつでも **{{label backup.title}}** から復元できます。

バックアップが暗号化されている場合、Veloq はリカバリーキーを尋ねます。スペースはあってもなくても入力できます。

## 手動で復元する

**{{label backup.sectionRestore}}** を開きます。

{{walk backup-restore}}

- **{{label backup.importBackup}}** は、保存しておいたバックアップファイルを開きます。
- **{{label backup.history}}** は、設定済みの各バックアップ先にあるバックアップを一覧にします。先に新しいスマホで同じ場所を設定してから、**{{label backup.restoreFromDestination}}** をタップしてください。

端末内のコピーは、この一覧には出てきません。iPhone では、新しい iPhone への移行時に iPhone 自身のバックアップから自動で戻ります。Android では、スマホ内のものは新しいスマホに引き継がれないため、代わりにフォルダ、サーバー、または Google Drive を追加してください。すでにライブラリがあるスマホで復元するときは、フォルダかサーバーを追加して、そこから取り込みます。

Google Drive は Android だけで使え、バックアップは Veloq だけが開けるフォルダに保存されます。iPhone では復元できません。Android から iPhone に移るかもしれない場合は、Drive に加えてフォルダかサーバーも追加しておいてください。アクティビティは、intervals.icu や Garmin からまた同期されます。

## 戻ってくるもの

復元すると、設定とセクション名がバックアップの内容に置き換わります。アクティビティは、元のサービス(intervals.icu や Garmin)から再同期されて戻り、セクション名はアクティビティが届いた時点で結び付きます。接続中のどのソースにもないアクティビティは、**{{label backup.sectionDestinations}}** でアクティビティデータをオンにしていた場合にだけ、バックアップに含まれます。

ライブラリはスマホごとに別々です。片方のスマホで変更した名前、セクション、ラベル、ペアにしたリフトは、もう片方には届きません。アクティビティは、接続しているサービスを通じて届きます。

## 別のライブラリのバックアップが端末にあるとき

端末にすでに別のライブラリで書かれたバックアップがあると、Veloq はそれを上書きしないように、自分のバックアップの書き込みを止めます。使用中のライブラリのフィードで、そのバックアップが提案されることはありません。設定の **{{label backup.title}}** を開くと、その記録は **{{label backup.foreignRecordTitle}}** という名前で出ています。**{{label backup.foreignRecordRestore}}** はその記録を開き、何かを置き換える前に確認します。**{{label backup.foreignRecordReplace}}** はもう一度確認したうえで、次のバックアップがそれを上書きできるようにします。

## 引き継がれないもの

バックアップに自宅の場所は入りません。復元のあと、Veloq は自宅が除かれたことを知らせ、**{{label backup.setExportHome}}** を案内します。設定し直すまで、エクスポートからは各アクティビティの開始地点と終了地点が除かれます。理由は[自宅を伏せる](../leaving-home-out/)にあります。
