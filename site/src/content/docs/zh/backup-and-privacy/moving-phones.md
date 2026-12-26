---
title: 换到另一部手机
description: 在新手机上从某个备份位置或文件把你的资料库找回来。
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

在新手机上你需要两样东西：你的登录信息，和恢复密钥。在抹掉旧手机之前，先把密钥拿出来。

## 简单的办法

在新手机上登录，或者不用账号直接开始。如果 Veloq 找到了备份，动态页会出现一张卡片告诉你，并显示它是什么时候写的。你点同意之前，什么都不会应用。如果你点不要，之后随时可以在 **{{label backup.title}}** 里恢复。

如果备份是加密的，Veloq 会请你输入恢复密钥。带不带空格都可以。

## 手动恢复

打开 **{{label backup.sectionRestore}}**。

{{walk backup-restore}}

- **{{label backup.importBackup}}** 会打开你保存的备份文件。
- **{{label backup.history}}** 列出你设置过的每个备份位置上的备份。先在新手机上设置同样的位置，然后点 **{{label backup.restoreFromDestination}}**。

设备上的那份副本不在这个列表里。在 iPhone 上，换新手机时它会通过 iPhone 自己的备份自动回来。在 Android 上，手机上的东西不会搬到新手机，所以请改为添加文件夹、服务器或 Google Drive。要在已经有资料库的手机上恢复，请添加一个文件夹或服务器，再从那里导入。

Google Drive 只在 Android 上提供，它的备份放在只有 Veloq 能打开的文件夹里，没法在 iPhone 上恢复。如果你可能从 Android 换到 iPhone，除了 Drive，也请添加一个文件夹或服务器。你的活动仍然会从 intervals.icu 或 Garmin 重新同步。

## 会回来什么

恢复会用备份里的设置和路段名称替换你现在的。你的活动会随着重新同步，从它们原来的地方回来，也就是 intervals.icu 或 Garmin，等它们到了，你的路段名称就会找到它们。没有任何已连接来源保存的活动，只有在你于 **{{label backup.sectionDestinations}}** 下打开了活动数据时，才会在备份里。

每部手机保管自己的资料库。你在一部手机上更改的名称、路段、标签和配对的举重记录，不会传到另一部。活动会，通过你连接的服务。

## 手机上另一个资料库的备份

如果手机上已经有一份在另一个资料库下写的备份，Veloq 会停止写自己的备份，免得覆盖它。它绝不会在正在使用的资料库的动态页上提供那份备份。打开 **{{label backup.title}}**，这份记录会以 **{{label backup.foreignRecordTitle}}** 为名出现。**{{label backup.foreignRecordRestore}}** 会打开这份记录，并在替换任何东西之前先问你。**{{label backup.foreignRecordReplace}}** 会再问一次，然后让下一次备份覆盖它。

## 它带不走的一样东西

备份从不包含你家的位置。恢复之后，Veloq 会告诉你家的位置被留下了，并提供 **{{label backup.setExportHome}}**。在你重新设置之前，导出会去掉每次活动的起点和终点。原因见[把家的位置去掉](../leaving-home-out/)。
