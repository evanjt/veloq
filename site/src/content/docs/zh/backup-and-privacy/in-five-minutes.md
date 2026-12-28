---
title: 五分钟了解备份与隐私
description: 备份在应用里的哪个位置，它最先要的恢复密钥，以及备份会去哪里。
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

在设置里打开 **{{label backup.title}}**。

{{walk settings-backup}}

## 它最先要的东西

全新安装后会看到 **{{label backup.pausedForKeyAction}}**，并告诉你在你照做之前备份会先等着。这不是在唠叨。每一份备份都用恢复密钥加密，打不开的备份等于没有备份。把密钥存好一次，等着的备份就会运行。在此之前你做的导出是你自己选的文件，只有它的加密形式需要密钥。怎么做见[恢复密钥](../recovery-key/)。

## 然后，把它打开

**{{label backup.autoBackup}}** 会在每天同步之后备份。你的路段名称、编辑和设置总是在里面。活动文件、数据流和健康数据是另外的选项，在 **{{label backup.sectionDestinations}}** 下。

{{walk backup-destinations}}

备份只去你指定的地方：这部设备、一个文件夹、一台 WebDAV 或 Nextcloud 服务器，或者 Google Drive。在 iPhone 上还有 iCloud Drive，只放名称、路段和设置，因为 Apple 不允许把健康和健身数据放进 iCloud。

要记住的是设备上的那份副本。在 iPhone 上它保存在应用内部，所以卸载 Veloq 就会把它删掉，把它带到新 iPhone 上的是 iPhone 自己的备份。在 Android 上它默认是关的，打开后默认位置是 Documents/Veloq，卸载后还在，但手机丢了就没了，而且 Android 手机上的东西不会自动搬到新手机。文件夹、服务器或 Drive 才能在手机丢失后留下来，所以请添加一个。Drive 只在 Android 上有，它的备份没法在 iPhone 上恢复，所以如果你可能换平台，请选文件夹或服务器。

## 追赶进度

从 0.5 版起，Veloq 会把每项活动的原始文件保存在你的手机上，所以你的资料库由你自己来备份。文件还没到齐时，**{{label backup.catchUpTitle}}** 会说明这一点，并给出速度。它们在后台一次来几个，其他事情都不用等它们。

## 先做好这两件事

1. 保存恢复密钥。
2. 添加一个不是手机本身的备份位置。

## 看起来不对劲时

备份失败时，这个界面会说明原因。[出了问题怎么办](../when-something-goes-wrong/)会逐条解读每条提示。
