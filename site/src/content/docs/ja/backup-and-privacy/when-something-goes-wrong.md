---
title: うまくいかないとき
description: バックアップと復元のメッセージの意味と、それぞれの対処です。
sidebar:
  order: 8
translatedFrom: 7b6635bd70463dba5a1b765c50c1e8dc372394dc
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
  - says: A destination that has not answered for three days is named on the Backup & restore screen with the day it last answered.
    proof: src/features/settings/components/BackupStatusLine.tsx
---

**{{label backup.title}}** を開きます。失敗は、失敗した保存先に、最後に試した日とともに表示されます。

{{walk settings-backup}}

## バックアップが一時停止中

**{{label backup.pausedForKey}}。** [復旧キー](../recovery-key/)を開いて、保存してください。

## 保存先に断られた

- **サーバーがユーザー名かパスワードを受け付けませんでした。** 保存先を編集して、もう一度接続をテストしてください。
- **サーバーにバックアップのフォルダが見つかりませんでした。** サーバーのアドレスが間違っています。確認してください。
- **サーバーに空き容量がありません。** 空きを作るか、別の保存先を選んでください。
- **Google Drive でもう一度サインインが必要です。** Google Drive の横にある **{{label backup.carrierGoogleDriveSignIn}}** をタップしてください。
- **Veloq がバックアップのフォルダに届かなくなりました。** フォルダを選び直してください。
- **Veloq がこのスマホにバックアップを書き込めませんでした。** スマホがいっぱいです。ストレージを空けてから、バックアップしてください。

## あとでもう一度試します

**サーバーが応答しませんでした** と **Veloq がサーバーに届きませんでした** はあなたのせいではなく、あなたがすることもありません。Veloq があとでもう一度試します。書き込んだバックアップを確認のために読み戻せなかったときも同じです。

短い障害は表示されません。保存先が3日以上応答していない場合は、バックアップと復元の画面に、最後に応答した日とともにその保存先が専用の行で表示され、失敗もその保存先に表示されます。一番上の行には、最新のコピーを持つ場所だけが表示されます。保存先がまた応答すれば、その行と失敗は消えます。バックグラウンドジョブの画面にあるバックアップの行も同じことを伝えます。コピーがまだ必要なあいだは待機し、この画面に出る失敗のときだけ、あなたの操作が必要になります。

## 復元がうまくいかなかった

- **そのキーではこのバックアップを開けません。** 入力したキーが、バックアップを封印したキーではありません。キーを変えたことがあるなら、バックアップはその前のものかもしれません。古いキーを試してください。
- **このバックアップは別のアカウントのものです。** そのアカウントでサインインして、復元してください。
- **バックアップファイルが空か、見つかりません。** ファイルが最後まで届きませんでした。もう一度取得してください。

止まってしまった復元の内容は、何も反映されません。次の起動時に自動で再開します。**{{label backup.discardImport}}** を選べば破棄でき、ライブラリはそのままです。
