---
title: スマホを紛失したら
description: ライブラリが入ったスマホをなくしたり盗まれたりしたとき、何をどの順番で止めるか。
sidebar:
  order: 9
translatedFrom: 2c85a7474d4ba052aa2a597688cc562942ffee26
claims:
  - says: Nobody can reach into a lost phone from outside, Veloq included.
    proof: site/static/privacy/index.html
  - says: Find My and Find My Device are the platform's own services. Erasing the phone removes Veloq and the library on it.
    proof: site/static/privacy/index.html
  - says: Removing Veloq in intervals.icu settings stops the phone reading your account, and does not delete your activities there.
    proof: site/static/privacy/index.html
  - says: The WebDAV login for automatic backup is kept on the phone, so a new password stops it writing there.
    proof: src/features/settings/lib/autobackup/backends/webdavBackend.ts
  - says: Removing Veloq at Google gives back the Drive access automatic backup uses. Backups already written stay in Drive.
    proof: src/features/settings/lib/autobackup/backends/googleDriveBackend.ts#forgetGoogleDrive
  - says: A Garmin Personal key signs the phone in to Garmin, and is deleted at Garmin.
    proof: src/features/auth/lib/garminSignIn.ts
  - says: A computer linked to the phone stays linked until it is unlinked on that computer.
    proof: web/connect/UnlinkDialog.tsx
  - says: A restore brings back the library from a destination you set up, or from a backup file.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: Changing the recovery key keeps the old key in use until the new one is saved.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A file exported or copied before the change still opens with the old key.
    proof: src/i18n/locales/en-GB.json#recoveryKeyChangeMessage
  - says: A lost recovery key leaves nobody able to open the backups it sealed, Veloq included.
    proof: src/i18n/locales/en-GB.json#recoveryKeyLostFinal
  - says: On a first launch, Start without it begins an empty library, and activities come back from the sources you connect.
    proof: src/i18n/locales/en-GB.json#recoveryKeyStartWithoutNote
---
順番どおりに進めてください。それぞれの手順は、紛失したスマホがまだ届く場所をひとつずつ閉じていきます。スマホ本体が最初なのは、そこに手が届くのがプラットフォームだけだからです。

## 手順

1. **スマホをロックするか、消去します。** iPhoneなら「探す」、Androidなら「デバイスを探す」を使います。スマホを消去すると、Veloqと中のライブラリも消えます。
2. **intervals.icu の設定で Veloq を削除します。** 削除するまで、そのスマホはあなたのアカウントを読めてしまいます。アクティビティは intervals.icu に残り、何も変わりません。
3. **WebDAV サーバーのパスワードを変更します。** WebDAV にバックアップしていなければ飛ばしてください。自動バックアップは、ログイン情報をスマホに保存しています。
4. **Google アカウントから Veloq を削除します。** Google ドライブにバックアップしていなければ飛ばしてください。すでに書き込まれたバックアップは、自分で削除するまでドライブに残ります。
5. **Garmin でキーを削除します。** キーで Garmin にサインインしていなければ飛ばしてください。キーはスマホに保存されています。
6. **古いスマホのリンクを、各コンピューターで解除します。** リンクしていたコンピューターすべてで、[Connect](../../connect/linking-a-computer/) のデバイス一覧を開き、そのスマホのリンクを解除します。
7. **新しいスマホで復元します。** サインインしてから、[Moving to another phone](../moving-phones/) に沿って進めてください。復元は、紛失したスマホがバックアップに書き込めなくなってから行います。
8. **リカバリーキーを紛失したスマホに置いていたなら、新しくします。** 復元のあとに新しいキーを作ります。新しいキーを保存するまで、バックアップは古いキーを使い続けます。書き出したりほかへコピーしたりしたファイルは、古いキーで開きます。

## 取り消せないこと

紛失したスマホに、外から手を伸ばせる人はいません。Veloq も、ここからワイプしたりロックしたり止めたりはできません。上の手順が閉じるのは、スマホが届く先です。スマホがすでに持っているものは消せません。

リカバリーキーが紛失したスマホにしかなかった場合、そのキーで封印されたバックアップは、だれにも開けません。Veloq にもです。

## キーなしで始める

新しいスマホでは、封印されたバックアップが見つかると、Veloq がリカバリーキーを求めます。キーがないときは **I don't have this key** を選び、続けて **Start without it** を選んでください。Veloq は空のライブラリで始まり、何も削除されません。アクティビティは intervals.icu と、接続したほかのソースから戻ってきます。そのバックアップにしかなかった編集内容、セクション名、設定は戻りません。バックアップはそのまま残るので、あとでキーが見つかれば、設定から開けます。
