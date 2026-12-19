---
title: Exporting your data
description: Taking your library out as one file, encrypted or open, and what each holds.
sidebar:
  order: 5
claims:
  - says: Export saves everything as a .zip, either encrypted or decrypted.
    proof: src/features/settings/components/ExportFormSheet.tsx
  - says: An encrypted export opens in Veloq on another phone, or on a computer with the recovery key.
    proof: src/i18n/locales/en-GB.json#exportEncryptedDetail
  - says: A decrypted export holds activities as open FIT files and the record as readable JSON, untrimmed, with the home location.
    proof: src/i18n/locales/en-GB.json#decryptedWarning
  - says: Export waits for the recovery key like a backup does.
    proof: src/features/settings/components/backup/BackupExport.tsx#BackupExport
---

An export is your whole library in one .zip, made now, by you, to keep or to move.

Open **{{label backup.sectionExport}}** under **{{label backup.title}}**.

{{walk backup-export}}

Tap **{{label backup.exportBackup}}** and pick a form. If you have not saved your recovery key, the button reads **{{label backup.exportSaveKeyFirst}}** and takes you there.

## Encrypted

**{{label backup.exportEncrypted}}** is the recommended form. It opens in Veloq on another phone, or on a computer with your recovery key. Someone who finds the file cannot read it.

## Decrypted

**{{label backup.exportDecrypted}}** is open and unprotected. Activities are plain FIT files and the record is readable JSON. Veloq warns you, because the file holds your home location and untrimmed tracks, and anyone with it can read your training. Choose it when another program has to read the file, and keep it private.

The page **{{label backup.exportOpenGuide}}** is on the site: [open an export on your computer](/open-export/).

## Which one is a backup

An export is not a schedule. It is a copy you made on one day. For a copy that keeps itself current, use [automatic backup](../in-five-minutes/).

## One thing to know about home

An export is a complete copy. It does not shorten the tracks. [Leaving home out](../leaving-home-out/) says which exports do.
