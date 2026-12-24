---
title: Coming from 0.4
description: What changes when you update from 0.4, what works as it did, and where each change is explained.
sidebar:
  order: 5
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

Updating keeps your library on the phone. intervals.icu works as it did. The changes below are the ones to know about.

## What is new

- **More sources.** Garmin, Apple Health or Health Connect, and your own files can sit beside intervals.icu. [Sources](../../sources/) says how each one fills the library. Removing one keeps what it brought.
- **Which source comes first.** The wellness order decides which figure is used when two sources give the same one. [Which figure wins](../../sources/advanced/which-figure-wins/) explains the rule.
- **Form as a share of fitness.** Set **{{label settings.formDisplay}}** to a percent under **{{label settings.display}}**, or leave it on Auto to follow intervals.icu. [Fitness, fatigue and form](../../fitness/fitness-fatigue-and-form/) explains the figures.
- **Backups wait for a recovery key.** Save one once and daily backups carry on. [Recovery key](../../backup-and-privacy/recovery-key/) shows how.

{{walk settings-display}}

## What changed

- Elevation comes only from what the device recorded. Profiles, grades and climbing bests can read differently.
- Pass counts are recounted at the first open, and sections can move when detection next runs.
- Some figures are worked out differently: threshold pace, average speed, top power zone and trailing periods.

## What went

- The GPX or GeoJSON export of every activity.
- Scan for matches on an activity.
