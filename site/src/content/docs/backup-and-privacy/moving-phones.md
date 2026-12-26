---
title: Moving to another phone
description: Getting your library back on a new phone, from a destination or a file.
sidebar:
  order: 4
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

You need two things on the new phone: your sign-in, and the recovery key. Get the key out before you wipe the old one.

## The easy way

Sign in on the new phone, or start without an account. If Veloq finds a backup, a card on the feed says so and shows when it was written. Nothing is applied until you say yes. If you say no, you can restore any time from **{{label backup.title}}**.

If the backup is sealed, Veloq asks for the recovery key. Type it with or without the spaces.

## Restoring by hand

Open **{{label backup.sectionRestore}}**.

{{walk backup-restore}}

- **{{label backup.importBackup}}** opens a backup file you saved.
- **{{label backup.history}}** lists the backups at each destination you have set up. Set the same place up first on the new phone, then tap **{{label backup.restoreFromDestination}}**.

The device copy is not in that list. On an iPhone it comes back on its own, on a new phone, from the iPhone's own backup. On Android nothing on the phone moves to a new one, so add a folder, a server or Google Drive instead. To restore on a phone that already holds a library, add a folder or a server and import from there.

Google Drive is offered on Android only, and its backups sit in a folder that only Veloq can open. They cannot be restored on an iPhone. If you may move from Android to an iPhone, add a folder or a server as well as Drive. Your activities still sync again from intervals.icu or Garmin.

## What comes back

Restoring replaces your settings and section names with the backup's. Your activities come back from where they came from, intervals.icu or Garmin, as they sync again, and your section names find them once they arrive. Activities that no connected source holds are in the backup only if you turned on activity data under **{{label backup.sectionDestinations}}**.

Each phone keeps its own library. Names, sections, labels and paired lifts you change on one phone do not reach the other. Activities do, through the services you connect.

## A backup from another library on the phone

If the phone already holds a backup written under another library, Veloq stops writing its own backups so it cannot overwrite it. It never offers that backup on the feed of a library in use. Open **{{label backup.title}}** and the record is named as **{{label backup.foreignRecordTitle}}**. **{{label backup.foreignRecordRestore}}** opens that record and asks before it replaces anything. **{{label backup.foreignRecordReplace}}** asks once more, then lets the next backup overwrite it.

## One thing it will not carry

A backup never holds your home location. After a restore, Veloq tells you the home was left out and offers **{{label backup.setExportHome}}**. Until you set it again, exports leave out the start and end of each activity. [Leaving home out](../leaving-home-out/) says why.
