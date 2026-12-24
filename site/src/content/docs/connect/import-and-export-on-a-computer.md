---
title: Import and export on a computer
description: Drop a folder of old activities onto the page, or take the whole library out, with the phone doing the work and you confirming it.
sidebar:
  order: 4
claims:
  - says: Importing needs the import right, and a browser linked without it says so and does nothing on a drop.
    proof: src/i18n/locales/en-GB.json#noRightTitle
  - says: The page reads FIT, GPX and TCX files, folders of them, and every archive and compressed file the phone's import opens, and sends an export's CSV and JSON index files with the activities in its folder.
    proof: web/connect/importFiles.ts
  - says: A whole-library export dropped on the page is restored as one, as it is when picked on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#commit
  - says: The phone scans what was sent and shows a preview, and nothing is stored until the athlete confirms.
    proof: src/i18n/locales/en-GB.json#beforeStartBody
  - says: A transfer that breaks resumes where it stopped.
    proof: web/connect/upload.ts
  - says: A half-sent import is dropped after a day, and the phone keeps room free for itself.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#STALE_AFTER
  - says: An archive over the size cap is built and then refused, so a big library is exported in parts.
    proof: modules/veloqrs/rust/veloqrs/src/remote/import.rs#MAX_BYTES
  - says: A sealed Veloq backup is not imported here; it is opened on the phone.
    proof: src/i18n/locales/en-GB.json#sealed
  - says: The open archive is not trimmed near home, and GPX and FIT files are trimmed as set on the phone.
    proof: web/connect/exportArchive.ts
  - says: The phone builds one export at a time for each device.
    proof: modules/veloqrs/rust/veloqrs/src/remote/export.rs
---

The page can put files into your library and take the library out. The phone does the storing and the writing. The page is where you choose and watch.

Keep Veloq open and in front on the phone for the whole of either. A transfer is a write, and the phone refuses writes while it is locked or in the background.

## Import

Open **Library**, then **Import**, or drop files anywhere on the page.

{{walk connect-import}}

The page takes FIT, GPX and TCX files, folders of them, and the same archives and compressed files the phone opens (ZIP, 7z, TAR, gzip, bzip2, xz and Zstandard), including an export from another service. A folder is searched for activity files inside it, and the CSV and JSON lists an export keeps beside its activities go with them, so each activity keeps the name the export gave it. A Veloq library export is restored whole, which replaces settings and names on the phone, so the link needs the edit right as well as the import right and the restore is listed as one change under the computer.

1. Drop the files. They queue, and nothing is sent yet.
2. Press **Start**. The page checks which files the phone already holds and sends only the rest.
3. The phone scans them and shows what it found: new activities, ones that add to an activity you hold, ones already there, files with no activity in them, and files that could not be read. A file the drop holds twice is counted once, and its second copy is counted as a copy, never as already there.
4. Read the preview. Press **Import** to store them, or leave and nothing is stored.
5. The result lists each file as stored, stored beside a possible duplicate, a file with no activity, or failed with the phone's reason. A watch's monitoring and sleep files have no activity in them, so they are never counted as failures. **Open the activities added** takes you to them.

If the link drops partway, it resumes from where it stopped. An import left half sent is dropped after a day.

### When the page says it cannot import

A browser linked without the import right says **{{label connectPage.import.noRightTitle}}**, and a drop does nothing.

{{walk connect-import-no-right}}

Rights are given on the phone when the browser links, so link it again and allow imports. See [linking a computer](../linking-a-computer/).

### What does not go in here

A sealed Veloq backup restores a whole library, so it is opened on the phone in Backup and restore, never here. A strength session comes in on its own, as a saved workout or a finished session.

## Export

Open **Library**, then **Export**.

{{walk connect-export}}

Pick a form:

| Form | What it holds |
|---|---|
| **{{label connectPage.export.encrypted}}** | The same sealed objects as a backup. It needs your recovery key to open. |
| **{{label connectPage.export.decrypted}}** | `library.json`, `record.json`, tables, and a folder for each activity with its data, FIT file and the original. |
| **{{label connectPage.export.gpx}}** | One GPX file for each activity that has a track. |
| **{{label connectPage.export.fit}}** | One FIT file for each activity that has data samples. |
| **{{label connectPage.export.table}}** | One row for each activity, as a CSV. |

Choose a period and sports, or arrive from a selection on Activities to export just those. The page shows the estimated size. Press **{{label connectPage.export.build}}** and choose where to save.

GPX and FIT files leave out the part of each track near home, as set on the phone. The open archive does not: it holds your tracks untrimmed and your home location, so keep that file private. The [backup topic](../../backup-and-privacy/leaving-home-out/) says how to set the radius.

### Limits worth knowing

An export is at most {{fact import.exportMaxGiB}} GiB. A larger library is built and then refused, so export it by period and join the pieces yourself. The phone makes one export at a time for each linked device, and refuses when its own storage is nearly full.

Where the browser can save straight to disk the archive streams there. In others it is held in memory first, which a big library may not fit.
