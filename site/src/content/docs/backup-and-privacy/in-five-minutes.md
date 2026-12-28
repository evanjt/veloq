---
title: Backup and privacy in five minutes
description: Where backup lives in the app, the recovery key it asks for first, and where a backup goes.
sidebar:
  order: 2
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

Open **{{label backup.title}}** in Settings.

{{walk settings-backup}}

## The first thing it asks

A fresh install shows **{{label backup.pausedForKeyAction}}** and tells you backups wait until you do. That is not a nag. Every backup is sealed with a recovery key, and a backup you cannot open is no backup. Save the key once and the waiting backup runs. An export you make before then is a file you choose, and only its encrypted form needs the key. [The recovery key](../recovery-key/) says how.

## Then, switch it on

**{{label backup.autoBackup}}** backs up each day after sync. Your section names, edits and settings are always in it. Activity files, streams and wellness are separate choices under **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

A backup goes only where you point it: this device, a folder, a WebDAV or Nextcloud server, or Google Drive. On an iPhone, iCloud Drive is there too, for names, sections and settings only, since Apple does not allow health and fitness data in iCloud.

The device copy is the one to remember. On an iPhone it is kept inside the app, so uninstalling Veloq deletes it, and the iPhone's own backup is what carries it to a new iPhone. On Android it is off until you turn it on, and then it goes to Documents/Veloq unless you pick another folder. That survives an uninstall but not a lost phone, and nothing on an Android phone moves to a new one. A folder, a server or Drive is what survives losing the phone, so add one. Drive is on Android only and its backups cannot be restored on an iPhone, so choose a folder or a server if you may change platform.

## Catching up

From version 0.5, Veloq keeps the original file of every activity on your phone, so your library is yours to back up. While files are still owed, **{{label backup.catchUpTitle}}** says so and gives the pace. They arrive a few at a time in the background, and nothing else waits for them.

## Two things worth doing first

1. Save the recovery key.
2. Add one destination that is not the phone.

## When it looks wrong

A backup that fails says why on this screen. [When something goes wrong](../when-something-goes-wrong/) reads each message.
