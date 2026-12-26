---
title: リカバリーキー
description: リカバリーキーとは何か、どこに保管するか、なくしたらどうなるか。
sidebar:
  order: 3
translatedFrom: a775a445f211d564d30f2c1528ebb430234bac3c
claims:
  - says: The key is shown only after the device confirms it is you, and a refusal leaves Unlock to try again.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#RecoveryKeyScreen
  - says: The key can be copied, saved to a password manager, or saved as a file, and is marked saved when you tap I've saved it, on your word. Typing two of its groups back is an optional check of your copy.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#markSaved
  - says: Copying the key marks it sensitive on Android, and on iPhone keeps it off other devices and removes it from the clipboard after two minutes.
    proof: src/features/settings/components/RecoveryKeyScreen.tsx#KEY_CLIPBOARD_LIFE_MS
  - says: The key file is written to a folder of its own and deleted at once when you save it to the phone or back out, or the next time Veloq is in front a minute after you shared it, and any copy an older version left is removed at launch.
    proof: src/shared/native/shareFile.ts#shareSecretText
  - says: Saving the key marks it saved on your word, with no check needed, which releases the backups that were waiting for it.
    proof: src/features/settings/lib/backup/backupKey.ts#markRecoverySaved
  - says: Changing the key makes a new key, and backups keep using the old key until the new one is saved. Then everything is encrypted again under the new key, the old key opens nothing made after that, and a file already exported or copied elsewhere still opens with the old key.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: The device's own lock is asked before the key is changed.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: A backup file asks for the key when it is restored.
    proof: src/i18n/locales/en-GB.json#recoveryKeyPromptBody
  - says: Veloq cannot reset or recover the key, because the key is made on the phone and the backup is sealed under it.
    proof: src/features/settings/lib/backup/backupKey.ts#makeSealedKey
  - says: With the phone in hand, Change makes a new key, and the backups are encrypted again under it once you save it.
    proof: src/features/settings/lib/backup/backupKey.ts#changeRecoveryKey
  - says: Losing both the phone and the key leaves nobody able to open the backup, Veloq included.
    proof: src/features/settings/lib/backup/backupKey.ts#sealUnder
  - says: Activities come back from the services they were synced from after a restore.
    proof: src/i18n/locales/en-GB.json#scopeMetadataCaptionFrom
---

バックアップは封印されています。リカバリーキーは、あなたのライブラリを一度も見たことのない端末で、その封印を開けるものです。

**{{label backup.title}}** の下にある **{{label backup.sectionRecoveryKey}}** を開きます。

{{walk backup-recovery-key}}

{{diagram backup-key-opens-backup}}

## キーを表示する

キーは、普段使っている端末のロックで本人確認ができたあとに表示されます。キャンセルしても、**{{label backup.recoveryKeyUnlock}}** からもう一度確認できます。キーは短いグループが連なったもので、スペースの有無にかかわらず入力し直せます。

## キーを保管する

1 年後でも見つけられる方法を選んでください。

- **{{label backup.recoveryKeyCopy}}** は、キーをクリップボードに入れます。どこかに貼り付けるときに使います。Android には機密のテキストだと伝えるので、プレビューには表示されません。iPhone では他のデバイスに共有されず、2 分後に削除されます。Android にはそうしたタイマーがないので、別のものをコピーするまでキーが残ります。
- **{{label backup.recoveryKeySavePasswordManager}}** は、キーをパスワードマネージャーに渡します。
- **{{label backup.recoveryKeySaveFile}}** は、小さなテキストファイルを書き出します。自分宛てに送ることも、印刷することもできます。ファイルを端末に保存するか、途中でやめると、Veloq は自分の持つコピーを削除します。別のアプリ経由で送った場合は、そのアプリが読み込む時間を取るために、Veloq が次に前面に出たとき（1 分以上あと）にコピーが削除されます。古いバージョンはキャッシュにコピーを残していましたが、Veloq は起動時にそれを削除します。

端末とは別の場所に保管してください。なくす端末の中にしかないキーは、リカバリーキーとは呼べません。

パスワードマネージャーの項目とファイルには、キーを作った日付が入ります。別の日に作ったキーは新しい項目として保存されるので、すでにあるものを上書きしません。

## 保存したと Veloq に伝える

キーを見つけられる場所に置いたら、**{{label backup.recoveryKeyIveSaved}}** をタップしてください。Veloq はあなたの言葉を信じて先へ進み、キーを待っていたバックアップが動き出します。証明する必要はありません。

先にコピーが読めるか確かめたいときは、**{{label backup.recoveryKeyCheckCopy}}** をタップします。Veloq がキーの 2 つのグループを尋ねます。間違えると、確認してもう一度試すよう案内されるだけで、何も失われません。そのステップの **{{label backup.recoveryKeySkip}}** をタップすれば、入力せずにキーを保存済みにすることもできます。それでも、キーがなければ新しい端末でバックアップは開けません。コピーは大切に持っていてください。

## なくしたとき

誰も持っていないキーで封印されたバックアップは、開けません。Veloq はキーをリセットも復元もできないので、結果はまだ手元に何が残っているかで決まります。

**この端末がまだ手元にあるなら**、キーは取り替えられます。端末自身のロックで本人確認をしてから、**{{label backup.recoveryKeyChange}}** をタップしてください。新しいキーが作られて表示されます。新しいキーを保存するまで、バックアップは古いキーを使い続けます。だから、それまで古いキーは取っておき、変更をタップしても捨てないでください。新しいキーを保存すると、すべてが新しいキーで暗号化し直されて各行き先へ送り直され、新しいものを確認できた時点で古いバックアップは削除されます。そのあとに作られたものは、古いキーでは開きません。すでにエクスポートしたファイルや、他の場所にコピーしたファイルは古いキーで開けます。それらがなくなるまで、古いキーも残しておいてください。

**この端末とキーの両方をなくしたら**、誰もバックアップを開けません。Veloq でも無理です。これは最終的な結果です。アクティビティの取り込み元だったサービスとファイルから、やり直すことになります。

復元でキーを求められて持っていないときは、**{{label backup.recoveryKeyNoKey}}** に探す場所が書かれています。古い端末がまだあるなら Veloq を開き、パスワードマネージャーや保存したファイルも確認してください。どこにもキーがなければ、そのバックアップは誰にも開けません。Veloq にも開けません。
