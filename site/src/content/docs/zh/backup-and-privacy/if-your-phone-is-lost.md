---
title: 手机丢了怎么办
description: 存着你资料库的手机丢了或被偷了，该关掉什么、按什么顺序关。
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

请按顺序来。每一步都把丢失的手机还够得着的一个地方关上。手机本身排在最前面，因为只有系统平台才够得着它。

## 按顺序

1. **锁定或抹掉手机。** iPhone 用“查找”，Android 用“Find My Device”。抹掉手机会同时删除手机上的 Veloq 和资料库。
2. **在 intervals.icu 的设置里移除 Veloq。** 在你这么做之前，那部手机仍能读取你的账号。你的活动会原样留在 intervals.icu。
3. **更改你 WebDAV 服务器的密码。** 如果你没有备份到 WebDAV 服务器，就跳过这一步。自动备份会把登录信息保存在手机上。
4. **从你的 Google 账号移除 Veloq。** 如果你没有备份到 Google Drive，就跳过这一步。已经写入的备份会留在你的 Drive 里，直到你把它们删掉。
5. **在 Garmin 删除 Garmin 密钥。** 如果你没有用密钥登录 Garmin，就跳过这一步。密钥保存在手机上。
6. **在每台电脑上取消旧手机的连接。** 在每台连接过的电脑上，打开 [Connect](../../connect/linking-a-computer/) 里的设备列表，把这部手机取消连接。
7. **在新手机上恢复。** 登录，然后按[换到另一部手机](../moving-phones/)来做。请等丢失的手机再也写不进你的备份之后再恢复。
8. **如果恢复密钥存在丢失的手机上，就换一个新的。** 恢复之后生成新密钥。在新密钥保存之前，备份继续使用旧密钥。你已经导出或复制到别处的文件，仍然用旧密钥打开。

## 无法撤销的事

没有人能从外面伸进一部丢失的手机，Veloq 也不行。Veloq 没法从这里抹掉它、锁住它或让它停下。上面的步骤关上的是手机能够到的地方，不会清掉手机里已经有的东西。

如果恢复密钥只存在丢失的手机上，就没有人能打开用它加密的备份，Veloq 也不行。

## 没有密钥，重新开始

在新手机上，Veloq 发现加密的备份时会请你输入恢复密钥。如果你没有这个密钥，选 **I don't have this key**，然后选 **Start without it**。Veloq 会从一个空的资料库开始，不会删除任何东西。活动会从 intervals.icu 和你连接的其他来源回来。只存在那份备份里的编辑、路段名称和设置不会回来。备份仍留在原处，所以以后找到密钥，还能在设置里用它打开。
