---
title: データのエクスポート
description: ライブラリを暗号化ありまたはなしの1つのファイルとして取り出す方法と、それぞれの中身。
sidebar:
  order: 5
translatedFrom: 0642d804b6543b8aa953c75b430147963448a07c
claims:
  - says: Export saves everything as a .zip, either encrypted or decrypted.
    proof: src/features/settings/components/ExportFormSheet.tsx
  - says: An encrypted export opens in Veloq on another phone, or on a computer with the recovery key.
    proof: src/i18n/locales/en-GB.json#exportEncryptedDetail
  - says: A decrypted export holds activities as open FIT files and the record as readable JSON, untrimmed, with the home location.
    proof: src/i18n/locales/en-GB.json#decryptedWarning
  - says: The export sheet opens whether or not the recovery key is saved. Until the key is saved it offers the decrypted export only, and the encrypted one appears once it is.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
  - says: A decrypted export asks the phone's lock before it is written.
    proof: src/features/settings/lib/backup/backup.ts#exportRecordBackup
---

エクスポートは、ライブラリ全体を1つの .zip にまとめたものです。あなたが今作り、保管したり移したりするために使います。

**{{label backup.title}}** の下にある **{{label backup.sectionExport}}** を開きます。

{{walk backup-export}}

**{{label backup.exportBackup}}** をタップして形式を選びます。復元キーを保存済みかどうかに関わらず、このシートは開きます。保存するまでは復号済みの形式だけが選べて、書き出す前にスマホのロック解除を求められます。キーを保存すると、暗号化された形式も表示されます。

## 暗号化

**{{label backup.exportEncrypted}}** がおすすめの形式です。別のスマホの Veloq、または復元キーを使ったパソコンで開けます。ファイルを拾った人には読めません。

## 復号済み

**{{label backup.exportDecrypted}}** は開かれた、保護のない形式です。アクティビティは普通の FIT ファイル、記録は読める JSON になります。ファイルには自宅の場所と短縮されていないトラックが入っていて、持っている人は誰でもあなたのトレーニングを読めるので、Veloq は警告を出します。別のプログラムにファイルを読ませる必要があるときだけ選び、人目に触れないように保管してください。

**{{label backup.exportOpenGuide}}** のページはサイトにあります: [パソコンでエクスポートを開く](/open-export/)。

## バックアップとして使えるのはどれ？

エクスポートは定期実行ではありません。ある日に作った1回きりのコピーです。自動で最新に保たれるコピーが欲しいなら、[自動バックアップ](../in-five-minutes/)を使ってください。

## 自宅について知っておくこと

エクスポートは完全なコピーで、トラックを短くしません。短くするエクスポートがどれかは、[自宅を伏せる](../leaving-home-out/)にあります。
