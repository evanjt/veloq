---
title: If your phone is lost
description: What to shut off, and in what order, when a phone with your library on it is lost or stolen.
sidebar:
  order: 9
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

Do these in order. Each step shuts out one place the lost phone can still reach. The phone itself comes first, because only the platform can reach it.

## In order

1. **Lock or erase the phone.** Use Find My on an iPhone, or Find My Device on Android. Erasing the phone removes Veloq and the library on it.
2. **Remove Veloq in intervals.icu settings.** The phone can read your account until you do. Your activities stay in intervals.icu, untouched.
3. **Change the password on your WebDAV server.** Skip this if you did not back up to a WebDAV server. Automatic backup keeps the login on the phone.
4. **Remove Veloq from your Google account.** Skip this if you did not back up to Google Drive. Backups already written stay in your Drive until you delete them.
5. **Delete the Garmin key at Garmin.** Skip this if you did not sign in to Garmin with a key. The key is kept on the phone.
6. **Unlink the old phone on each computer.** Open the devices list in [Connect](../../connect/linking-a-computer/) on every computer that was linked, and unlink the phone there.
7. **Restore on the new phone.** Sign in, then follow [Moving to another phone](../moving-phones/). Restore once the lost phone can no longer write to your backup.
8. **Replace the recovery key if it was kept on the lost phone.** Make a new key after the restore. Backups keep using the old key until the new one is saved. A file you exported or copied elsewhere still opens with the old key.

## What cannot be undone

Nobody can reach into a lost phone from outside. Veloq cannot wipe it, lock it or stop it from here. The steps above shut out what the phone can reach. They do not remove what the phone already holds.

If the recovery key was kept only on the lost phone, nobody can open the backups it sealed. Veloq included.

## Starting without the key

On a new phone, Veloq asks for the recovery key when it finds a sealed backup. If you do not have the key, choose **I don't have this key**, then **Start without it**. Veloq begins with an empty library and nothing is deleted. Activities come back from intervals.icu and the other sources you connect. Edits, section names and settings that only that backup held do not. The backup stays where it is, so a key found later can still open it from Settings.
