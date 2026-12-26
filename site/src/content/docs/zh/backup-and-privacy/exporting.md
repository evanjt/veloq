---
title: 导出你的数据
description: 把你的资料库导出成一个文件，加密的或明文的，以及两者各包含什么。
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

导出就是把你的整个资料库打包成一个 .zip，由你现在动手做，用来保存或搬家。

打开 **{{label backup.title}}** 下的 **{{label backup.sectionExport}}**。

{{walk backup-export}}

点 **{{label backup.exportBackup}}** 并选一种形式。不管你有没有保存恢复密钥，这个面板都会打开。在你保存密钥之前，只提供未加密的形式，而且写出文件之前会先请手机的锁确认。保存密钥之后，加密的形式才会出现。

## 加密

**{{label backup.exportEncrypted}}** 是推荐的形式。它可以在另一部手机的 Veloq 里打开，也可以在电脑上用你的恢复密钥打开。捡到这个文件的人读不了它。

## 未加密

**{{label backup.exportDecrypted}}** 是公开的，没有保护。活动是普通的 FIT 文件，记录是可读的 JSON。Veloq 会提醒你，因为这个文件包含你家的位置和未裁剪的轨迹，拿到它的人都能读到你的训练。当别的程序需要读这个文件时再选它，并且请妥善保管。

**{{label backup.exportOpenGuide}}** 这一页在网站上：[在电脑上打开导出文件](/open-export/)。

## 哪个才算备份

导出不是定时任务。它是你某一天做的一份副本。想要一份会自己保持最新的副本，请用[自动备份](../in-five-minutes/)。

## 关于家的位置，有一点要知道

导出是一份完整的副本，不会缩短轨迹。哪些导出会缩短，请看[把家的位置去掉](../leaving-home-out/)。
