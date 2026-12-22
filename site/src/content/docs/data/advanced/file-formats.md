---
title: Files Veloq reads and writes
description: The layout of a library export, how Veloq tells one archive from another, what a GPX or FIT export holds, and which backup files a restore accepts.
sidebar:
  order: 2
claims:
  - says: A library export comes in two forms, open files that any unzip tool reads and sealed objects that need the recovery key.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: An archive is told apart by its listing and never by its name, with library.json meaning decrypted and a .sealed entry meaning encrypted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/archive_import.rs#ArchiveForm
  - says: A ride is stored under the key it was packed with, so importing an archive again stores nothing.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/seal/ride_bytes.rs#store_packed_ride
  - says: A decrypted export lists its entries as library.json, record.json, tables, and a folder a ride with streams.bin, a rebuilt FIT file and the kept originals.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#SEALED_RECORD_ENTRY
  - says: The identity and device tables are left out of an export, so the link's private key is never in the file.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LIBRARY_EXPORT_FORMAT
  - says: A single GPX file is GPX 1.1 with latitude and longitude to six places, and the start time only in the metadata.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#generate_gpx
  - says: A single FIT file is the original with only the messages that describe the activity, and the serial number and sensor numbers blanked, unless the home trim cut the track, and then it is rebuilt from what is stored.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#kept_fit_original
  - says: A FIT course made from a route or a section holds a Start and a Finish point.
    proof: modules/veloqrs/rust/veloqrs/src/fit/course.rs
  - says: The bulk forms the engine can write are encrypted, decrypted, a zip of GPX files, a zip of FIT files and one table of activities.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/export.rs#LibraryExportForm
  - says: The app restores .sealed, .zip, .veloq and .veloqdb files, told apart by their first bytes.
    proof: src/features/settings/lib/backup/backupFileKind.ts#SIGNATURES
---

This page is a reference. It lists what each file Veloq makes holds, so you or a script can open one without the app. How the sealed files are encrypted is on [How backups are sealed](../how-backups-are-sealed/).

## A library export

You make one under **{{label backup.title}}**, in **{{label backup.sectionExport}}**, with **{{label backup.exportBackup}}**. It asks for one of two forms:

- **{{label backup.exportEncrypted}}**, the form to keep: the same sealed objects a backup destination holds, in one zip. It opens in Veloq on another phone, or with the recovery key on a computer.
- **{{label backup.exportDecrypted}}**: open files. Anyone who holds the zip can read your training.

Rides are not trimmed by the home setting in either form, and a decrypted export's `library.json` says so when the setting is on. Every ride the library holds is listed, including those that came from Health Connect or Apple Health, unless the export was narrowed by date or sport.

### Decrypted

```text
library.json                       the index: format, schema version, options and the rides
record.json                        names, sections and settings, as a record backup writes them
tables/<name>.jsonl                a table of the whole library, one JSON row a line
tables/<name>.bin                  the binary columns of that table
rides/<key>/streams.bin            the ride's stored streams
rides/<key>/activity.fit           a FIT file rebuilt from them, for a ride that has samples
rides/<key>/original.<ext>         the file as it was imported or downloaded: fit, gpx or tcx
rides/<key>/original-<n>.<ext>     further files held for the same ride, numbered from 1
rides/<key>/tables/<name>.jsonl    swim lengths, strength sets and similar
```

The index is the last entry written, so it lists what the archive holds. A ride with no samples has no FIT file. Tables that are derived, identity or device tables are left out, so the private key of a linked computer is never in the file. Which table goes where is read from the engine's own table declaration and not listed here.

### Encrypted

One zip of stored, not compressed, entries. It holds the sealed record, one sealed file for each month of rides, the sealed list of months, and the wellness and activity files. It has no `library.json`, nothing is readable in it, and it needs the recovery key to be made.

### How Veloq tells them apart

Veloq reads the zip's listing and never its name:

| The listing holds | It is |
|---|---|
| `library.json` | A decrypted library export |
| An entry ending `.sealed` | An encrypted library export |
| Exactly one entry, `record.json` | A record backup |
| A single file starting `VQSEALED` that is not a zip | A sealed record |
| Anything else | Recordings, read by the file import |

A ride is stored under the key it was exported with, so importing the same archive twice stores nothing the second time. A file that holds rows nobody declared writes nothing: only the tables the engine names are read back.

## One activity, route or section

Each page has an export. An activity gives GPX and FIT, a route or section gives GPX and a FIT course. A strength session also gives JSON and CSV.

- **GPX** is GPX 1.1. Latitude and longitude carry six decimal places and elevation is written where it is held. The points carry no time of their own. The start of the ride is in the file's metadata, and the time of the export is in its description.
- **FIT** from an activity is the original file when Veloq holds one that passed its check and the home trim did not cut the track, with the messages that describe you or your watch taken out: user profile, zones and settings. Serial numbers and sensor numbers are blanked. The records, laps, sessions and developer fields stay as written. Otherwise it is rebuilt from the stored rows. The kept original itself, with every message, is in the decrypted and encrypted library exports.
- A **FIT course** from a route or a section holds the line, with a Start and a Finish point.

On an iPhone the file goes to the share sheet. On Android you choose Share or Save to device.

## Backup files a restore accepts

| Extension | What it is | Told by its first bytes |
|---|---|---|
| `.sealed` | A sealed record, the current backup | The letters `VQSEALED` |
| `.zip` | A plain record backup from the previous release, still read | A zip header |
| `.veloq` | The oldest backup, a JSON settings file | A `{` |
| `.veloqdb` | A copy of the database, converted on restore | The SQLite header |

A single file restored on its own brings names, sections and settings. Rides come from the files beside it, so restore from a destination, through **{{label backup.history}}**, to get them back.

## Bulk files over a link

The engine can also write a zip of one GPX file a ride, a zip of one FIT file a ride, and one CSV with a row an activity. The app's export sheet offers the two forms above and none of these. The GPX and FIT zips apply the home trim as a single export does.
