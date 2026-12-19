---
title: When something goes wrong
description: What the backup and restore messages mean, and what to do about each.
sidebar:
  order: 8
claims:
  - says: A failed backup says why on the Backup & restore screen, with the time of the last failed attempt.
    proof: src/features/settings/lib/backup/backupFailure.ts
  - says: A server that did not respond or could not be reached is tried again later.
    proof: src/i18n/locales/en-GB.json#backupFailedServer
  - says: A wrong key does not open a backup, and nothing is changed.
    proof: src/i18n/locales/en-GB.json#recoveryKeyWrong
---

Open **{{label backup.title}}**. A failure shows on the destination that failed, with the day of the last attempt.

{{walk settings-backup}}

## Backups are paused

**{{label backup.pausedForKey}}.** Open [the recovery key](../recovery-key/) and save it.

## A destination is refused

- **The server rejected your username or password.** Edit the destination and test the connection again.
- **The server could not find the backup folder.** The server address is wrong. Check it.
- **The server has no space left.** Free some, or choose another destination.
- **Google Drive needs you to sign in again.** Tap **{{label backup.carrierGoogleDriveSignIn}}** beside Google Drive.
- **Veloq can no longer reach the backup folder.** Choose the folder again.
- **Veloq could not write the backup on this phone.** The phone is full. Free some storage, then back up.

## It will try again

**The server did not respond** and **Veloq could not reach the server** are not your fault, and need nothing from you. Veloq tries again later. The same goes for a backup it wrote but could not read back to check.

## A restore did not take

- **That key doesn't open this backup.** The key you typed is not the one that sealed it. If you changed the key, the backup may be from before. Try the old one.
- **This backup belongs to a different account.** Sign in to that account to restore it.
- **The backup file is empty or missing.** The file did not come across whole. Fetch it again.

Nothing from a restore that stopped is applied. It resumes by itself at the next launch, or you can **{{label backup.discardImport}}** it and your library stays as it is.
