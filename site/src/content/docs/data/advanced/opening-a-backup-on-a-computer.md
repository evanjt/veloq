---
title: Opening a backup on a computer
description: Reading a sealed backup or an encrypted export with the recovery key and no phone, using the veloq-unseal command.
draft: true
sidebar:
  order: 2
claims:
  - says: veloq-unseal takes a backup folder, an encrypted export zip or one sealed file, and a folder to write to.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#USAGE
  - says: The recovery key is read from the VELOQ_RECOVERY_KEY variable, from a key file, or from a prompt, and never from the command line.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#read_key
  - says: It writes one FIT file for each activity, a record.json, an activity.json where there are recorded strength sessions and a wellness.json where the backup holds wellness rows.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#Report
  - says: The record has to sit beside the packs, because the recovery key's wrap is kept in it.
    proof: modules/veloqrs/rust/veloq-unseal/src/carrier.rs#NoRecord
  - says: An activity a pack holds only as the engine's own rows has no FIT file and is named at the end.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#rides_without_fit
  - says: The command exits 0 when nothing went wrong, 1 on a problem and 2 when it was used wrongly or no key was given.
    proof: modules/veloqrs/rust/veloq-unseal/src/main.rs#ExitCode
  - says: Each release lists the SHA-256 digest of every file it attaches in SHA256SUMS.
    proof: .github/workflows/release.yml#SHA256SUMS
---

You do not need Veloq, or a phone, to read a sealed backup. You need the files and the recovery key. `veloq-unseal` is a small command that opens them and writes your activities out as FIT files, which most training software reads.

It reads what a destination holds, so first get the files onto the computer: the **Veloq** folder of a WebDAV server, the folder Veloq wrote to, or an encrypted export you made under **{{label backup.sectionExport}}**. A Google Drive backup lives in a hidden folder only Veloq can open, so for that one, make an encrypted export instead. [How backups are sealed](../how-backups-are-sealed/) says what each file is.

## Checking the download

Each release lists the SHA-256 digest of every file it attaches in `SHA256SUMS`. In the folder you downloaded to, check the files you have with:

```text
sha256sum --ignore-missing -c SHA256SUMS
```

A line that ends `OK` matches the file the release was built with. `FAILED` means the file was changed or damaged after the release was published, so download it again before you open a backup with it.

## Running it

```text
veloq-unseal [--key-file FILE] INPUT OUTPUT_DIR
```

`INPUT` is a backup folder, an encrypted export zip or one sealed file, and `OUTPUT_DIR` is created if it is not there. The recovery key is read from the `VELOQ_RECOVERY_KEY` variable, from the file named by `--key-file`, or from a prompt. It is never taken from the command line, where a process list and a shell history would keep it. Spaces, hyphens and letter case in the key do not matter.

```text
export VELOQ_RECOVERY_KEY='ABCD EFGH IJKL MNOP QRST UVWX YZ'
veloq-unseal ~/Downloads/veloq-export-2026-12-18.sealed.zip ~/veloq-out
```

The key above is a placeholder and opens nothing.

## What comes out

- One file for each activity, as the backup holds it: the original, under its own extension (`.fit`, `.gpx`, `.tcx` or `.health.json`). An activity with no original gets a FIT file rebuilt from the stored rows. A further file kept beside an original comes out as `<activity key>-<n>.<extension>`.
- `record.json`: your section names, edits and settings, read from the newest record in the folder. A folder keeps every record, so the tool names the one it read and how many older ones it passed over. A record under another key id of the same recovery key, as a restore on a new phone leaves, is written in a folder of its own named by that key id.
- `activity.json`, when strength sessions you recorded are in the backup.
- `wellness.json`, when wellness rows are in the backup.

An activity the packs hold only as Veloq's own rows has neither an original nor a FIT file, so nothing of its own is written, and the command lists those at the end. Anything refused, missing, or contradicted by the list of months is printed as a problem, and the command exits with 1.

## When it stops

| It says | It means |
|---|---|
| No sealed record was found | The folder holds packs but not the record. The record carries the key's wrap, so it has to be beside them |
| The recovery key does not open the sealed record | The key is wrong, or it belongs to another library. A backup made before you changed the key needs the old one |
| Holds no sealed objects | The input has no sealed files in it |

The exit codes are 0 for a clean run, 1 for a problem, and 2 for a wrong use or no key.
