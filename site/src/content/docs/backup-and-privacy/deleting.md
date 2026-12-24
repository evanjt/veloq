---
title: Deleting your data
description: Signing out, deleting the library on this phone, and what each one keeps.
sidebar:
  order: 7
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

There are three acts, and only the last one deletes your library.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Takes one source off the library: intervals.icu, a Garmin key, imported files, or the health store on the phone. Every activity and figure it brought stays in the library and still counts in your sections, records and heatmap. The confirm names what stops, such as planned workouts, uploads and alerts while Veloq is closed. Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.

## {{label settings.signOut}}

Signs you out of the source you signed in through. With no other source connected, your activities, sections and settings stay on the phone, so signing back in to the same account is quick and works with no network.

With another source connected, the sign-out removes the source you signed in through, the way {{label sources.remove}} does. The library stays open on the others, and the confirm names them.

## {{label settings.deleteLibrary}}

Signs you out and deletes the library on this phone. It cannot be undone. Before it does anything, it shows a list in four parts:

- what comes back when you sign in again, such as activities from intervals.icu and the sections found in them;
- what is deleted for good, such as your changes to activities, labels, thresholds and zones, section names and edits, backup set-up, the recovery key for backups, paired sensors, strength sessions and linked browsers;
- what stays on the phone, which is activities you recorded on it;
- backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are. The list names them only when a backup sits in one of those places.

Read the middle part. It is the one that matters. If you want a copy first, the confirm offers a backup first, and then asks you again. If a backup already sits at a folder, a server, Google Drive or iCloud Drive, and you have not typed your recovery key back to check it, the confirm offers **{{label alerts.disconnectAndClearShowKey}}** first instead. Save the key before you delete, because the phone forgets it and a backup kept elsewhere opens only with a copy you saved. To see what a backup holds and where it goes, look at **{{label backup.title}}**.

{{walk settings-backup}}

## What this does not reach

A backup you already put at a folder, a server, Google Drive or iCloud Drive stays where you put it. Signing out of Google Drive leaves the backups there, and Veloq stays listed in your Google account's connections until you remove it there. Removing it, or deleting the hidden app data in Drive's settings, is what deletes the backups. Delete those where they are.

Data we hold is small: the sign-in proxy and the push token for your device. [Delete your Veloq data](/delete-data/) says how to ask for them to go.
