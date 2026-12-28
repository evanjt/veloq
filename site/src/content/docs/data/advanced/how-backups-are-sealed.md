---
title: How backups are sealed
description: What a sealed backup file is made of, which keys open it, when a copy is written and how long each destination keeps old ones.
sidebar:
  order: 1
claims:
  - says: Every encrypted file starts with the eight letters VQSEALED, a format version and a header length, then a JSON header, then the encrypted body.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/mod.rs#MAGIC
  - says: The body is encrypted with AES-256-GCM under a random data key, and the whole header is authenticated with it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Aes256Gcm
  - says: The data key is wrapped once under the recovery key, with Argon2id, and once under the platform key, with HKDF-SHA256.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/platform.rs#INFO_LABEL
  - says: A reader refuses a header that asks for more memory, passes or lanes than the format allows.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#MAX_M_KIB
  - says: Changing the recovery key makes a whole new data key and key id, and the old recovery key opens nothing sealed under the new one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#make_backup_key_with
  - says: The recovery key is 16 random bytes written as 26 letters and digits, and spaces, hyphens and letter case do not matter when it is typed.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/backup_key.rs#normalise_recovery_key
  - says: A sealed backup file is one of five kinds, a record, a month of activities, the list of those months, the wellness rows and the recorded strength sessions.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/layout.rs#Kind
  - says: A month of activities, the list of months, the wellness rows and the strength sessions carry no wraps, and name their key by its id.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/pack.rs#pack_name
  - says: Backups are written and sent only once the recovery key is saved.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#SEAL_WITHHELD
  - says: A run is throttled to one a day, and on opening the app a run starts when the last is more than seven days old or a copy is still owed.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#STALE_INTERVAL_MS
  - says: Each record copy is downloaded again and compared by size and SHA-256 before it counts.
    proof: src/features/settings/lib/autobackup/autoBackup.ts#verifyCarrierCopy
  - says: Each month of activities is sent with a check too.
    proof: src/features/settings/lib/autobackup/ridePacks.ts#putVerified
  - says: The record copy written on the phone each run is carried by the iPhone device backup, and Android's own backup is off for the app.
    proof: src/shared/storage/platformRecord.ts#PLATFORM_RECORD_FILE
  - says: What a backup holds is chosen in three scopes, and the defaults differ between Android and iPhone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/scope_choice.rs#default_on
  - says: No backup carries the coordinates of the export home, only that one was set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#EXPORT_HOME
  - says: Google Drive and iCloud Drive prune old copies, WebDAV and folders do not.
    proof: src/features/settings/lib/autobackup/backends/retention.ts#backupsToPrune
  - says: A plain zip an earlier version left on a destination stays there until you delete it in the backup history.
    proof: src/features/settings/lib/backup/deleteBackupEntry.ts#deleteActionFor
  - says: The file kinds the app restores are .sealed, .zip, .veloq and .veloqdb, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

A backup is sealed before it leaves the phone. This page says what that means, so you can judge it, and what Veloq does with the copies.

You turn backups on, pick where they go and keep the recovery key under **{{label backup.title}}**, which you reach from Settings under {{label settings.groupKeeps}}.

{{walk settings-backup}}

## Two keys, one data key

Each backup is encrypted with a random **data key**, made once for your library. The data key is never stored bare. It is stored wrapped, which means encrypted under another key, and a backup can hold two wraps:

| Wrap | Opened by | Made with |
|---|---|---|
| Recovery | The recovery key you typed or pasted | Argon2id, then AES-256-GCM |
| Platform | A random key your phone's own account keeps for you | HKDF-SHA256, then AES-256-GCM |

The platform key lives in the iCloud Keychain on an iPhone, and in Google's Block Store on Android where end-to-end encrypted backup is available. It exists so a restore on a new phone signed in to the same account can need no typing. Veloq tries it silently first and asks for the recovery key when it does not open the file. It cannot be used on a computer, only the recovery key can.

Changing your recovery key makes a whole new data key, so the old recovery key opens nothing sealed from then on. Everything is encrypted again under the new key and sent again to each destination. A file made under the old key still needs the old key.

### The recovery key

It is 16 random bytes, shown as 26 letters and digits (A to Z and 2 to 7) in groups of four with a last group of two. When you type it back, spaces, hyphens and letter case are ignored. It is shown after your phone's own lock confirms it is you, with Face ID, Touch ID, a fingerprint or the phone's PIN, where the phone has a lock set, and **{{label backup.recoveryKeyChange}}** makes a new one.

No backup is written or sent until the key is saved, so a backup is never sealed under a key you could not recover. A phone that had automatic backup on and no saved key shows **{{label backup.pausedForKey}}** until you save it.

| You have | Result |
|---|---|
| The recovery key and a backup | Restores on any phone, or opens on a computer |
| An old phone that still works | Change the recovery key there and back up again |
| No recovery key | Cannot be opened by the recovery wrap. Nobody holds a spare |

Whether a restore without the recovery key opens through the platform key has not been tried on devices for this page, and it is not promised here.

## The file

A sealed file is laid out as:

| Part | Size | Holds |
|---|---|---|
| Magic | 8 bytes | The letters `VQSEALED` |
| Format version | 2 bytes | 1 |
| Header length | 4 bytes | Little-endian, up to 64 KiB |
| Header | as long as it says | JSON: the kind, the key derivation settings, the cipher, the key id, the wraps and the payload's nonce and encoding |
| Body | the rest | The payload, encrypted with AES-256-GCM |

The whole header is authenticated with the body, so changing any field of it makes the file fail before a byte is read. The key derivation asks for {{fact seal.memoryMiB}} MiB of memory, {{fact seal.passes}} passes and {{fact seal.lanes}} lane. A reader refuses a header asking for more than {{fact seal.mostMemoryMiB}} MiB, {{fact seal.mostPasses}} passes or {{fact seal.mostLanes}} lanes, since the header is read before anything in it is checked. [Files Veloq reads and writes](../file-formats/) has the byte-level layout of what the body holds.

### Five kinds of file

| Kind | Holds | Carries the wraps |
|---|---|---|
| Record | Your names, sections and settings | Yes |
| Month of activities | One calendar month of activities | No |
| List of months | Which months a destination holds | No |
| Wellness | Sleep, resting heart rate, HRV and weight rows, and your name, sex and birth date | No |
| Activity | Strength sessions you recorded | No |

Only the record carries the wraps. The other four are encrypted with the same data key, and name it by its id, so a destination holds one copy of the wraps and not one per file. The consequence is that the record has to sit beside the activities: a month of activities alone cannot be opened.

Names follow the same pattern. The record is `veloq-backup-YYYY-MM-DD-HHMMSS.sealed`. The others carry the key id, written in lower case letters and digits: `veloq-pack-<key id>-YYYY-MM.sealed` for a month, `veloq-packs-<key id>.manifest.sealed` for the list, `veloq-wellness-<key id>.sealed` and `veloq-activity-<key id>.sealed`.

## What a backup holds

You choose three scopes under **{{label backup.sectionDestinations}}**, in **{{label backup.sectionWhat}}**:

| Scope | Holds | On Android | On iPhone |
|---|---|---|---|
| {{label backup.scopeMetadata}} | Section names and edits, settings | Always | Always |
| {{label backup.scopeActivity}} | Activity files, streams and the figures worked out from them | On | Off, except where the phone already sent activities |
| {{label backup.scopeWellness}} | Sleep, resting heart rate, HRV, weight | On | Off |

Those are the defaults before you choose. Never in any backup are: credentials and keys, the Garmin choices, the upload grant, how far each health source has been read, the state of What's New and of the support card, the time of the last sync, and the coordinates of your export home. The backup says only that a home was set and its radius, so after a restore you set the home again.

## When a copy is written

- After a sync and when the app goes to the background, at most once every 24 hours.
- On opening the app, when automatic backup is on and the last copy is more than 7 days old, or when a copy is still owed.
- On reconnecting, only to send a copy that is still owed.
- When you turn **{{label backup.autoBackup}}** on, straight away.

There is no night-time schedule: the app has to have been open. Each record copy is then read back from the destination and compared by size and SHA-256 with what was sent, and a copy that differs does not count as a backup and is sent again. A month of activities is sent with a check of its own. A destination that failed is retried by itself.

## Where copies go

Every run also writes the record on the phone itself, replacing the last one. An iPhone's own device backup carries that file, so a phone set up from it finds it. Android's own backup is off for Veloq and carries nothing.

| Destination | Holds | Old copies |
|---|---|---|
| A folder | All chosen scopes, except a folder inside iCloud Drive, which takes names, sections and settings only | Kept |
| Google Drive (Android) | All chosen scopes, in a hidden folder only Veloq can open | Pruned |
| iCloud Drive (iPhone) | Names, sections and settings only | Pruned |
| WebDAV, such as Nextcloud | All chosen scopes, in a folder named Veloq | Kept |

iCloud Drive takes names, sections and settings only. Turning on activity data or wellness on an iPhone stops iCloud backups, after a warning.

A WebDAV address may start `http://` on any host. The app first asks the server whether it answers over `https://` and switches to that address when it does. When it only answers over `http://`, the app warns that the password travels unencrypted. New backups are encrypted before they leave the phone either way.

### What pruning keeps

Google Drive and iCloud Drive are storage you cannot browse in the app, so a backup a day would grow them without end. After each run they keep, and delete the rest:

- the newest {{fact backup.keepNewest}} copies;
- the newest copy of each of the {{fact backup.keepWeeks}} most recent weeks that hold one, weeks starting on Monday;
- the newest copy of each of the {{fact backup.keepMonths}} most recent months that hold one.

It counts weeks and months that hold a copy, not calendar weeks, so a long gap does not cost you the copies either side of it. The copy just written is never deleted, and a run whose own copy is not in the listing deletes nothing. Folders and WebDAV grow until you tidy them.

### Older plain copies

The previous release wrote unencrypted zips. Veloq does not delete them for you, because nothing on the phone proves which zips it wrote. They stay on the destination, readable by anyone with access to that place, until you delete them. Open the backup history, choose a plain copy and delete it. Where the history offers no delete, remove the file in the destination's own app. Plain zips are still read: a restore takes `.sealed`, `.zip`, the old `.veloq` settings file and the old `.veloqdb` database copy.

## Health data

Before a sealed copy that holds Health Connect or Apple Health data goes anywhere, the app asks once for each of the two, and sends nothing until you agree.
