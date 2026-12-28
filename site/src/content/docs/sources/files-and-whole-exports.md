---
title: Files and whole exports
description: Bringing activity files, folders, archives and a whole account export into Veloq, and what is skipped.
sidebar:
  order: 1
claims:
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
  - says: One pick takes files and archives together, and the picker, a file shared into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
  - says: The import screen is reached from Settings, under the group that keeps your data, and says files already in the library are skipped.
    proof: src/features/settings/components/ImportCollection.tsx
  - says: The screen has a guide to getting a whole history, with a row per service, from an account export that holds activities and any wellness days in one file, which arrives as a zip to save on the phone and choose.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: Several zips can be chosen at once.
    proof: src/i18n/locales/en-GB.json#guideZip
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Files are the one source that needs no account. You bring in what you already have, and Veloq reads it into the library on the phone.

## What it reads

**{{label importCollection.chooseFiles}}** takes FIT, GPX and TCX files, each also gzipped, and archives of them, in one pick. **{{label importCollection.chooseFolder}}** takes a whole folder. Files already in the library are skipped, so choosing the same folder again adds only what is new.

{{walk settings-import}}

The screen is under Settings, in the group **{{label settings.groupKeeps}}**, and opens as **{{label importCollection.title}}**. A file shared with Veloq from another app, or opened in it, goes the same way. Files copied off a Garmin watch on a cable go the same way too: see [a Garmin watch on a cable](../garmin-watch-cable/).

## A whole account export

An export from an account service holds your activities, and sometimes your daily wellness, in one file. Ask the service for it, from its privacy or data page. It arrives as an email with a zip: save the zip on the phone, then choose it here. Several zips can be chosen at once. **{{label importCollection.guideTitle}}**, on the same screen, has a row for each service, **{{label importCollection.guideActivitiesTitle}}** and **{{label importCollection.guideDeviceTitle}}**, that says where to ask for it.

Before anything is stored the screen shows what it found: how many activities are new, how many match one you hold and only fill in what it lacks, and any it could not read.

## What it does not do

Files bring activities, and wellness where the export holds it. They bring no calendar, no fitness figures and no alerts, since nothing is feeding the library after the import. How each source ranks when two give the same figure is in [which figure wins](../advanced/which-figure-wins/), and how files are read is in [files Veloq reads and writes](../../data/advanced/file-formats/).
