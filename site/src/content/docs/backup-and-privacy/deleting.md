---
title: Deleting your data
description: Signing out, deleting the library on this phone, and what each one keeps.
sidebar:
  order: 7
claims:
  - says: Sign out keeps the library on the phone and removes only the credentials.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

There are two ways out, and they are not close to each other.

{{gallery library-actions signed-in}}

## {{label settings.signOut}}

Signs you out and keeps the library. Your rides, sections and settings stay on the phone, so signing back in to the same account is quick and works with no network.

## {{label settings.deleteLibrary}}

Signs you out and deletes the library on this phone. It cannot be undone. Before it does anything, it shows a list in three parts:

- what comes back when you sign in again, such as rides from intervals.icu and the sections found in them;
- what is deleted for good, such as your changes to activities, labels, thresholds and zones, section names and edits, backup set-up, the recovery key for backups, paired sensors, strength sessions and linked browsers;
- what stays on the phone, which is activities you recorded on it.

Read the middle part. It is the one that matters. If you want a copy first, the confirm offers a backup first, and then asks you again. If a backup already sits at a folder, a server or Google Drive, and you have not typed your recovery key back to check it, the confirm offers **{{label alerts.disconnectAndClearShowKey}}** first instead. Save the key before you delete, because the phone forgets it and a backup kept elsewhere opens only with a copy you saved. To see what a backup holds and where it goes, look at **{{label backup.title}}**.

{{walk settings-backup}}

## What this does not reach

A backup you already put at a folder, a server or Google Drive stays where you put it. Signing out of Google Drive leaves the backups there, and Veloq stays listed in your Google account's connections until you remove it there. Removing it, or deleting the hidden app data in Drive's settings, is what deletes the backups. Delete those where they are.

Data we hold is small: the sign-in proxy and the push token for your device. [Delete your Veloq data](/delete-data/) says how to ask for them to go.
