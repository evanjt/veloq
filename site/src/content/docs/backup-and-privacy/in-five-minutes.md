---
title: Backup and privacy in five minutes
description: Where backup lives in the app, the recovery key it asks for first, and where a backup goes.
sidebar:
  order: 2
claims:
  - says: A backup runs each day after sync when Automatic backup is on.
    proof: src/i18n/locales/en-GB.json#autoBackupScope
  - says: Backups and exports wait until the recovery key is saved, and the screen leads with Save recovery key until it is.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Backup can go to this device, a folder, a WebDAV or Nextcloud server, and Google Drive; iPhones also offer iCloud Drive.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
---

Open **{{label backup.title}}** in Settings.

{{walk settings-backup}}

## The first thing it asks

A fresh install shows **{{label backup.pausedForKeyAction}}** and tells you backups and exports wait until you do. That is not a nag. Every backup and export is sealed with a recovery key, and a backup you cannot open is no backup. Save the key once and the waiting backup runs. [The recovery key](../recovery-key/) says how.

## Then, switch it on

**{{label backup.autoBackup}}** backs up each day after sync. Your section names, edits and settings are always in it. Ride files, streams and wellness are separate choices under **{{label backup.sectionDestinations}}**.

{{walk backup-destinations}}

A backup goes only where you point it: this device, a folder, a WebDAV or Nextcloud server, or Google Drive. On an iPhone, iCloud Drive is there too, for names, sections and settings only, since Apple does not allow health and fitness data in iCloud.

The device copy is the one to remember. It is saved on the phone, so uninstalling Veloq deletes it, and it comes back only on a new phone. A folder, a server or Drive is what survives losing the phone, so add one.

## Two things worth doing first

1. Save the recovery key.
2. Add one destination that is not the phone.

## When it looks wrong

A backup that fails says why on this screen. [When something goes wrong](../when-something-goes-wrong/) reads each message.
