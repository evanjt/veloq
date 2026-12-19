---
title: Moving to another phone
description: Getting your library back on a new phone, from a destination or a file.
sidebar:
  order: 4
claims:
  - says: On a signed-in library with no rides, a found backup is offered once, and is never applied before it shows which one it is and when it was written.
    proof: src/features/settings/lib/backup/restorePrompt.ts#restorePromptDue
  - says: Restoring replaces settings and section names with the backup's.
    proof: src/i18n/locales/en-GB.json#restoreInfo
  - says: A backup can be opened from a file with Import backup.
    proof: src/features/settings/components/backup/BackupRestore.tsx
  - says: The device backup comes back only on a new phone and is not listed in Find backups.
    proof: src/i18n/locales/en-GB.json#noBrowsableDestination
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

The device copy is not in that list. It only comes back on its own, on a new phone. To restore on a phone that already holds a library, add a folder or a server and import from there.

## What comes back

Restoring replaces your settings and section names with the backup's. Your rides come back from where they came from, intervals.icu or Garmin, as they sync again, and your section names find them once they arrive. Rides that no connected source holds are in the backup only if you turned on activity data under **{{label backup.sectionDestinations}}**.

## One thing it will not carry

A backup never holds your home location. After a restore, Veloq tells you the home was left out and offers **{{label backup.setExportHome}}**. Until you set it again, exports leave out the start and end of each ride. [Leaving home out](../leaving-home-out/) says why.
