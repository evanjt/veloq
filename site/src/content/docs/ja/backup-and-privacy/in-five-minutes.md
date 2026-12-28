---
title: 5 分でわかるバックアップとプライバシー
description: アプリの中でバックアップがある場所、最初に求められるリカバリーキー、そしてバックアップの行き先。
sidebar:
  order: 2
translatedFrom: 7d53679b204c099f96cdbd6fec85e62533eaaa12
claims:
  - says: A backup runs each day after sync when Automatic backup is on.
    proof: src/i18n/locales/en-GB.json#autoBackupScope
  - says: Backups wait until the recovery key is saved, and the screen leads with Save recovery key until it is. Exports do not wait.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Backup can go to this device, a folder, a WebDAV or Nextcloud server, and Google Drive; iPhones also offer iCloud Drive.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: On an iPhone the device copy comes back on a new phone from the iPhone's own backup.
    proof: src/i18n/locales/en-GB.json#changesBackupCaption
  - says: On Android the device copy is off until you turn it on, and then it is kept in Documents/Veloq unless you pick another folder.
    proof: src/shared/native/backupFolder.ts#SHARED_BACKUP_FOLDER
  - says: Under Catching up, the screen says why the original files download, a few at a time in the background, and that nothing else waits for them.
    proof: src/features/settings/components/backup/CatchUpSection.tsx
---

設定の中の **{{label backup.title}}** を開きます。

{{walk settings-backup}}

## 最初に求められること

インストールしたてのときは **{{label backup.pausedForKeyAction}}** が表示され、これを済ませるまでバックアップは待機すると書かれています。しつこく急かしているわけではありません。バックアップはすべてリカバリーキーで封印されていて、開けないバックアップはバックアップとは言えないからです。キーを一度保存すれば、待っていたバックアップが走り出します。それまでに作ったエクスポートはあなたが選ぶファイルで、暗号化した形式だけがキーを必要とします。やり方は[リカバリーキー](../recovery-key/)にあります。

## 次に、オンにする

**{{label backup.autoBackup}}** は、同期のあとに毎日バックアップを取ります。セクションの名前、編集内容、設定は必ず含まれます。アクティビティのファイル、ストリーム、ウェルネスは、**{{label backup.sectionDestinations}}** で別々に選びます。

{{walk backup-destinations}}

バックアップが行くのは、あなたが指定した場所だけです。この端末、フォルダー、WebDAV か Nextcloud のサーバー、または Google ドライブです。iPhone では iCloud Drive も選べますが、入るのは名前、セクション、設定だけです。Apple が iCloud にヘルスとフィットネスのデータを置くことを認めていないためです。

覚えておきたいのは、端末内のコピーです。iPhone ではアプリの内部に保存されるので、Veloq をアンインストールすると消えます。新しい iPhone へ持ち越してくれるのは、iPhone 自身のバックアップです。Android ではオンにするまでオフで、オンにすると標準で Documents/Veloq に保存されます。アンインストールしても残りますが、端末をなくしたら一緒に失われます。そして Android では、何も新しい端末には引き継がれません。端末をなくしても残るのは、フォルダー、サーバー、ドライブのどれかなので、1 つ追加しておいてください。ドライブは Android だけで、そのバックアップは iPhone では復元できません。将来プラットフォームを変えるかもしれないなら、フォルダーかサーバーを選んでください。

## 追いつく

バージョン 0.5 から、Veloq はすべてのアクティビティの元のファイルをあなたの端末に保存します。ライブラリのバックアップはあなた自身のものです。ファイルがまだ届いていないあいだは、**{{label backup.catchUpTitle}}** がそのことと進むペースを表示します。ファイルはバックグラウンドで少しずつ届き、ほかの処理がそれを待つことはありません。

## 最初にやっておきたい 2 つのこと

1. リカバリーキーを保存する。
2. 端末以外の行き先を 1 つ追加する。

## おかしいなと思ったら

バックアップが失敗すると、この画面に理由が出ます。それぞれのメッセージの読み方は[うまくいかないとき](../when-something-goes-wrong/)にあります。
