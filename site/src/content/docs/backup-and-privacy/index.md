---
title: Backup and privacy
description: Keeping your library safe, moving it to another phone, taking it out, and deleting it.
sidebar:
  order: 1
claims:
  - says: Backups, exports and a restore are made on the phone, and a backup is written only to a destination you set up.
    proof: src/features/settings/components/backup/BackupDestinations.tsx
  - says: Nothing leaves the phone as a backup until the recovery key is saved.
    proof: src/features/settings/lib/backup/backupLeadAction.ts#backupLeadAction
  - says: Until the recovery key is saved, an export offers the decrypted file only.
    proof: src/features/settings/components/ExportFormSheet.tsx#ExportFormSheet
---

Your library lives on your phone, so your phone is the only copy unless you make another. This topic is how to make one, how to get it back, how to take it out, and how to delete it.

Nothing here needs an account with us. We do not hold your training. Where a backup goes is a place you choose.

## Start here

- [In five minutes](in-five-minutes/): the Backup & restore screen, and the one thing it asks of you first.
- [The recovery key](recovery-key/): what it is, where to keep it, and what happens without it.
- [Moving to another phone](moving-phones/): getting your library back.
- [If your phone is lost](if-your-phone-is-lost/): what to shut off, and in what order, when the phone is gone.
- [Exporting your data](exporting/): a file you can keep, open on a computer, or hand to someone.
- [Leaving home out](leaving-home-out/): keeping where you live out of a shared track.
- [Deleting your data](deleting/): signing out, and wiping the library.
- [A home server's certificate](home-server-certificate/): trusting the certificate of a WebDAV or Nextcloud server at home.
- [When something goes wrong](when-something-goes-wrong/): the messages a backup can give, and what each means.
