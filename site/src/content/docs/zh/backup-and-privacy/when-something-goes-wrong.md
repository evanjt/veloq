---
title: 出了问题怎么办
description: 备份和恢复的提示是什么意思，以及每一种该怎么办。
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

打开 **{{label backup.title}}**。失败会显示在失败的那个备份位置上，并带着最后一次尝试的日期。

{{walk settings-backup}}

## 备份已暂停

**{{label backup.pausedForKey}}。** 打开[恢复密钥](../recovery-key/)并把它存好。

## 某个备份位置被拒绝

- **服务器拒绝了你的用户名或密码。** 编辑这个备份位置，然后再测试一次连接。
- **服务器找不到备份文件夹。** 服务器地址不对，请检查。
- **服务器没有剩余空间了。** 腾出一些空间，或者选另一个备份位置。
- **Google Drive 需要你重新登录。** 点 Google Drive 旁边的 **{{label backup.carrierGoogleDriveSignIn}}**。
- **Veloq 再也访问不到备份文件夹。** 请重新选择这个文件夹。
- **Veloq 无法在这部手机上写入备份。** 手机满了。请腾出一些存储空间，然后再备份。

## 它会再试

**服务器没有响应**和 **Veloq 无法连接到服务器**都不是你的错，也不需要你做什么。Veloq 稍后会再试。已经写好但没能读回来校验的备份也一样。

短暂的故障不会显示。如果某个备份位置有三天或更久没有响应，“备份与恢复”界面会单独用一行写出它，附上它最后一次响应的日期，失败也会显示在那个备份位置上。最上面一行只写出保存着最新副本的那些位置。等这个位置再次响应，它那一行和失败提示就会消失。后台任务界面里的备份行给出同样的结论：只要还欠着一份副本，它就等着，只有这个界面写出的失败才需要你出手。

## 恢复没有完成

- **That key doesn't open this backup.** 你输入的密钥不是加密这份备份的那个。如果你更换过密钥，这份备份可能是更换之前的。试试旧的那个。
- **This backup belongs to a different account.** 请登录那个账号来恢复它。
- **The backup file is empty or missing.** 文件没有完整传过来。请重新获取它。

中途停止的恢复，不会应用其中的任何内容。它会在下次启动时自动继续，或者你可以 **{{label backup.discardImport}}** 它，你的资料库会保持原样。
